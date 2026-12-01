// server/internal/hub/hub_test.go
package hub

import (
	"encoding/json"
	"errors"
	"fmt"
	"sync"
	"testing"

	"velt/server/internal/models"
)

func recv(t *testing.T, c *Client) *models.Message {
	t.Helper()
	select {
	case data := <-c.Send:
		var m models.Message
		if err := json.Unmarshal(data, &m); err != nil {
			t.Fatalf("bad json: %v", err)
		}
		return &m
	default:
		return nil
	}
}

func join(t *testing.T, h *Hub, room, id string) *Client {
	t.Helper()
	c := NewClient(room, id, "nick-"+id)
	if err := h.Join(c); err != nil {
		t.Fatalf("join %s: %v", id, err)
	}
	return c
}

func TestJoinAnnouncesToOthersOnly(t *testing.T) {
	h := New()
	a := join(t, h, "r", "a")
	b := join(t, h, "r", "b")

	if m := recv(t, a); m == nil || m.Type != models.TypeUserJoined || m.Sender != "b" {
		t.Fatalf("a should receive user-joined from b, got %+v", m)
	}
	// b only receives the state sync about a, never an announcement of itself.
	if m := recv(t, b); m == nil || m.Type != models.TypeUserJoined || m.Sender != "a" {
		t.Fatalf("b should receive sync user-joined for a, got %+v", m)
	}
	if m := recv(t, b); m != nil {
		t.Fatalf("b must not receive its own user-joined, got %+v", m)
	}
}

func TestRoomLimit(t *testing.T) {
	h := New()
	for i := 0; i < models.MaxRoomUsers; i++ {
		join(t, h, "r", fmt.Sprintf("u%d", i))
	}
	err := h.Join(NewClient("r", "extra", "x"))
	if !errors.Is(err, ErrRoomFull) {
		t.Fatalf("want ErrRoomFull, got %v", err)
	}
	// Another room is unaffected.
	join(t, h, "other", "u0")
}

func TestDuplicateUser(t *testing.T) {
	h := New()
	join(t, h, "r", "a")
	if err := h.Join(NewClient("r", "a", "again")); !errors.Is(err, ErrDuplicateUser) {
		t.Fatalf("want ErrDuplicateUser, got %v", err)
	}
}

func TestMaxRoomsRefusesOnlyNewRooms(t *testing.T) {
	h := New(WithMaxRooms(2))
	a := join(t, h, "r1", "a")
	join(t, h, "r2", "b")

	if err := h.Join(NewClient("r3", "c", "c")); !errors.Is(err, ErrTooManyRooms) {
		t.Fatalf("want ErrTooManyRooms, got %v", err)
	}
	if rooms, _ := h.Stats(); rooms != 2 {
		t.Fatalf("refused join must not create a room, rooms = %d", rooms)
	}
	// Existing rooms still accept people.
	d := join(t, h, "r1", "d")
	// Emptying a room frees a slot.
	h.Leave(a)
	h.Leave(d)
	join(t, h, "r3", "c")
}

func TestDirectedRouting(t *testing.T) {
	h := New()
	a := join(t, h, "r", "a")
	b := join(t, h, "r", "b")
	c := join(t, h, "r", "c")
	for _, cl := range []*Client{a, b, c} {
		for recv(t, cl) != nil {
		}
	}

	msg := &models.Message{Type: models.TypeOffer, Room: "r", Sender: "spoofed", Target: "b",
		Payload: json.RawMessage(`{"sdp":"x"}`)}
	if err := h.Route(a, msg); err != nil {
		t.Fatal(err)
	}
	got := recv(t, b)
	if got == nil || got.Sender != "a" || got.Type != models.TypeOffer {
		t.Fatalf("b should receive offer with sender overwritten to a, got %+v", got)
	}
	if recv(t, c) != nil || recv(t, a) != nil {
		t.Fatal("only the target may receive a directed message")
	}
}

func TestBroadcastExcludesSender(t *testing.T) {
	h := New()
	a := join(t, h, "r", "a")
	b := join(t, h, "r", "b")
	for _, cl := range []*Client{a, b} {
		for recv(t, cl) != nil {
		}
	}
	msg := &models.Message{Type: models.TypeChat, Room: "r", Sender: "a", Payload: json.RawMessage(`{"message":"hi","timestamp":1}`)}
	if err := h.Route(a, msg); err != nil {
		t.Fatal(err)
	}
	if recv(t, b) == nil {
		t.Fatal("b should receive chat")
	}
	if recv(t, a) != nil {
		t.Fatal("sender must not receive its own broadcast")
	}
}

func TestTargetInOtherRoomNotReachable(t *testing.T) {
	h := New()
	a := join(t, h, "r1", "a")
	join(t, h, "r2", "b")
	err := h.Route(a, &models.Message{Type: models.TypeOffer, Target: "b"})
	if !errors.Is(err, ErrTargetNotFound) {
		t.Fatalf("want ErrTargetNotFound, got %v", err)
	}
}

func TestReservedTypesRejected(t *testing.T) {
	h := New()
	a := join(t, h, "r", "a")
	if err := h.Route(a, &models.Message{Type: models.TypeUserLeft}); !errors.Is(err, ErrReservedType) {
		t.Fatalf("want ErrReservedType, got %v", err)
	}
}

func TestLeaveNotifiesClosesAndCleansUp(t *testing.T) {
	h := New()
	a := join(t, h, "r", "a")
	b := join(t, h, "r", "b")
	for recv(t, a) != nil {
	}
	for recv(t, b) != nil { // drop the initial sync
	}

	h.Leave(b)
	h.Leave(b) // idempotent

	if m := recv(t, a); m == nil || m.Type != models.TypeUserLeft || m.Sender != "b" {
		t.Fatalf("a should receive user-left, got %+v", m)
	}
	if _, open := <-b.Send; open {
		t.Fatal("b.Send should be closed")
	}
	h.Leave(a)
	if rooms, clients := h.Stats(); rooms != 0 || clients != 0 {
		t.Fatalf("hub should be empty, got rooms=%d clients=%d", rooms, clients)
	}
}

func TestStaleLeaveDoesNotEvictNewClient(t *testing.T) {
	h := New()
	old := join(t, h, "r", "a")
	h.Leave(old)
	fresh := join(t, h, "r", "a")
	h.Leave(old)
	if _, clients := h.Stats(); clients != 1 {
		t.Fatalf("fresh client must remain, clients=%d", clients)
	}
	_ = fresh
}

func TestFullBufferDropsInsteadOfBlocking(t *testing.T) {
	h := New()
	a := join(t, h, "r", "a")
	b := join(t, h, "r", "b")
	for recv(t, a) != nil {
	}
	for recv(t, b) != nil { // drop the initial sync so the buffer starts empty
	}

	total := models.SendBufferSize + 50
	for i := 0; i < total; i++ { // b never drains
		if err := h.Route(a, &models.Message{Type: models.TypeChat, Target: "b"}); err != nil {
			t.Fatal(err)
		}
	}
	if got := b.Dropped(); got != 50 {
		t.Fatalf("want 50 dropped, got %d", got)
	}
}

func TestConcurrentJoinLeaveRoute(t *testing.T) {
	h := New()
	var wg sync.WaitGroup
	for i := 0; i < 50; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			c := NewClient("r", fmt.Sprintf("u%d", i), "n")
			if h.Join(c) != nil {
				return
			}
			for j := 0; j < 100; j++ {
				_ = h.Route(c, &models.Message{Type: models.TypeChat})
				select {
				case <-c.Send:
				default:
				}
			}
			h.Leave(c)
		}(i)
	}
	wg.Wait()
	if rooms, clients := h.Stats(); rooms != 0 || clients != 0 {
		t.Fatalf("hub should be empty, got rooms=%d clients=%d", rooms, clients)
	}
}

func TestJoinSyncsExistingMembersToNewClientOnly(t *testing.T) {
	h := New()
	a := join(t, h, "r", "a")
	b := join(t, h, "r", "b")
	// Drain a's announcement of b so only the new join is observed.
	for recv(t, a) != nil {
	}
	for recv(t, b) != nil {
	}

	c := join(t, h, "r", "c")

	got := map[string]string{}
	for m := recv(t, c); m != nil; m = recv(t, c) {
		if m.Type != models.TypeUserJoined {
			t.Fatalf("c: unexpected message type %s", m.Type)
		}
		var p models.UserJoinedPayload
		if err := json.Unmarshal(m.Payload, &p); err != nil {
			t.Fatalf("bad payload: %v", err)
		}
		if m.Sender != p.UserID {
			t.Fatalf("sender %q must match payload userId %q", m.Sender, p.UserID)
		}
		got[p.UserID] = p.Nickname
	}
	if len(got) != 2 || got["a"] != "nick-a" || got["b"] != "nick-b" {
		t.Fatalf("c should receive a and b with nicknames, got %v", got)
	}

	// Existing members still get exactly one user-joined for c, and no sync.
	for _, cl := range []*Client{a, b} {
		m := recv(t, cl)
		if m == nil || m.Type != models.TypeUserJoined || m.Sender != "c" {
			t.Fatalf("%s should receive user-joined from c, got %+v", cl.ID, m)
		}
		if extra := recv(t, cl); extra != nil {
			t.Fatalf("%s got an extra message: %+v", cl.ID, extra)
		}
	}
}

func TestJoinFirstUserGetsNoSync(t *testing.T) {
	h := New()
	a := join(t, h, "r", "a")
	if m := recv(t, a); m != nil {
		t.Fatalf("first user must not receive anything, got %+v", m)
	}
}

func TestFailedJoinSendsNothing(t *testing.T) {
	h := New()
	a := join(t, h, "r", "a")
	dup := NewClient("r", "a", "again")
	if err := h.Join(dup); !errors.Is(err, ErrDuplicateUser) {
		t.Fatalf("want ErrDuplicateUser, got %v", err)
	}
	if m := recv(t, dup); m != nil {
		t.Fatalf("rejected client must not get a sync, got %+v", m)
	}
	if m := recv(t, a); m != nil {
		t.Fatalf("existing client must not be notified, got %+v", m)
	}
}

// Concurrent joins: every pair must learn about each other exactly once,
// either through the sync or through the broadcast, never both and never neither.
func TestConcurrentJoinsSeeEachOtherExactlyOnce(t *testing.T) {
	const n = models.MaxRoomUsers
	for round := 0; round < 200; round++ {
		h := New()
		clients := make([]*Client, n)
		var wg sync.WaitGroup
		for i := 0; i < n; i++ {
			clients[i] = NewClient("r", fmt.Sprintf("u%d", i), "n")
			wg.Add(1)
			go func(c *Client) {
				defer wg.Done()
				if err := h.Join(c); err != nil {
					t.Errorf("join %s: %v", c.ID, err)
				}
			}(clients[i])
		}
		wg.Wait()

		for _, c := range clients {
			seen := map[string]int{}
			for m := recv(t, c); m != nil; m = recv(t, c) {
				seen[m.Sender]++
			}
			if len(seen) != n-1 {
				t.Fatalf("round %d: %s saw %d peers, want %d", round, c.ID, len(seen), n-1)
			}
			for id, count := range seen {
				if count != 1 {
					t.Fatalf("round %d: %s saw %s %d times", round, c.ID, id, count)
				}
			}
		}
	}
}
