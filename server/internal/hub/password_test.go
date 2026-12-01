// server/internal/hub/password_test.go
package hub

import (
	"context"
	"errors"
	"fmt"
	"sync"
	"testing"

	"velt/server/internal/models"
	"velt/server/internal/roompass"
)

// newTestHub uses a cheap hasher: the real iteration count would make the
// tests (and -race) slow without testing anything more.
func newTestHub(opts ...Option) *Hub {
	return New(append([]Option{WithPasswordHasher(roompass.NewHasher(10, 4))}, opts...)...)
}

func joinPw(h *Hub, room, id, password string) (*Client, error) {
	c := NewClient(room, id, "nick-"+id)
	return c, h.JoinWithPassword(context.Background(), c, password)
}

func mustJoinPw(t *testing.T, h *Hub, room, id, password string) *Client {
	t.Helper()
	c, err := joinPw(h, room, id, password)
	if err != nil {
		t.Fatalf("join %s: %v", id, err)
	}
	return c
}

func TestProtectedRoomAcceptsOnlyTheSamePassword(t *testing.T) {
	h := newTestHub()
	a := mustJoinPw(t, h, "r", "a", "s3nha")

	for _, wrong := range []string{"errada", "", "S3nha", "s3nha "} {
		if _, err := joinPw(h, "r", "x", wrong); !errors.Is(err, ErrWrongPassword) {
			t.Fatalf("password %q: want ErrWrongPassword, got %v", wrong, err)
		}
	}
	// A refused join changes nothing and announces nothing.
	if rooms, clients := h.Stats(); rooms != 1 || clients != 1 {
		t.Fatalf("refused joins changed the hub: rooms=%d clients=%d", rooms, clients)
	}
	if m := recv(t, a); m != nil {
		t.Fatalf("a must not hear about refused joins, got %+v", m)
	}

	b := mustJoinPw(t, h, "r", "b", "s3nha")
	if m := recv(t, a); m == nil || m.Type != models.TypeUserJoined || m.Sender != "b" {
		t.Fatalf("a should receive user-joined from b, got %+v", m)
	}
	if m := recv(t, b); m == nil || m.Sender != "a" {
		t.Fatalf("b should receive the state sync about a, got %+v", m)
	}
}

func TestOpenRoomRefusesAPassword(t *testing.T) {
	h := newTestHub()
	mustJoinPw(t, h, "r", "a", "")
	mustJoinPw(t, h, "r", "b", "")
	if _, err := joinPw(h, "r", "c", "qualquer"); !errors.Is(err, ErrWrongPassword) {
		t.Fatalf("password on an open room: want ErrWrongPassword, got %v", err)
	}
	// Join (no password) is the same as an empty password.
	join(t, h, "r", "d")
}

func TestPasswordIsCheckedBeforeCapacity(t *testing.T) {
	h := newTestHub()
	for i := 0; i < models.MaxRoomUsers; i++ {
		mustJoinPw(t, h, "r", fmt.Sprintf("u%d", i), "s3nha")
	}
	// Without the password, nothing about the room (not even that it is full) leaks.
	if _, err := joinPw(h, "r", "x", "errada"); !errors.Is(err, ErrWrongPassword) {
		t.Fatalf("full room, wrong password: want ErrWrongPassword, got %v", err)
	}
	if _, err := joinPw(h, "r", "x", "s3nha"); !errors.Is(err, ErrRoomFull) {
		t.Fatalf("full room, right password: want ErrRoomFull, got %v", err)
	}
	if _, err := joinPw(h, "r", "u0", "s3nha"); !errors.Is(err, ErrRoomFull) && !errors.Is(err, ErrDuplicateUser) {
		t.Fatalf("want a capacity error after the password check, got %v", err)
	}
}

func TestDuplicateUserAfterPassword(t *testing.T) {
	h := newTestHub()
	mustJoinPw(t, h, "r", "a", "s3nha")
	if _, err := joinPw(h, "r", "a", "s3nha"); !errors.Is(err, ErrDuplicateUser) {
		t.Fatalf("want ErrDuplicateUser, got %v", err)
	}
	if _, err := joinPw(h, "r", "a", "errada"); !errors.Is(err, ErrWrongPassword) {
		t.Fatalf("wrong password must win over duplicate id, got %v", err)
	}
}

func TestPasswordGoesAwayWithTheRoom(t *testing.T) {
	h := newTestHub()
	a := mustJoinPw(t, h, "r", "a", "antiga")
	h.Leave(a)
	if rooms, _ := h.Stats(); rooms != 0 {
		t.Fatalf("empty room should be deleted, rooms=%d", rooms)
	}
	mustJoinPw(t, h, "r", "b", "nova")
	if _, err := joinPw(h, "r", "c", "antiga"); !errors.Is(err, ErrWrongPassword) {
		t.Fatalf("old password must not work on the recreated room, got %v", err)
	}
	mustJoinPw(t, h, "r", "c", "nova")
}

func TestRoomsHaveIndependentPasswords(t *testing.T) {
	h := newTestHub()
	mustJoinPw(t, h, "r1", "a", "um")
	mustJoinPw(t, h, "r2", "b", "")
	if _, err := joinPw(h, "r2", "c", "um"); !errors.Is(err, ErrWrongPassword) {
		t.Fatalf("r1's password must not apply to r2, got %v", err)
	}
	mustJoinPw(t, h, "r2", "c", "")
}

func TestReconnectWithSamePasswordAndNewID(t *testing.T) {
	// protocol.md: every reconnection uses a new userId and the same password.
	h := newTestHub()
	a := mustJoinPw(t, h, "r", "a-1", "s3nha")
	b := mustJoinPw(t, h, "r", "b", "s3nha")
	recv(t, a) // user-joined b
	recv(t, b) // sync a

	h.Leave(a) // a's connection drops
	if m := recv(t, b); m == nil || m.Type != models.TypeUserLeft || m.Sender != "a-1" {
		t.Fatalf("b should see a-1 leave, got %+v", m)
	}
	a2 := mustJoinPw(t, h, "r", "a-2", "s3nha")
	if m := recv(t, b); m == nil || m.Type != models.TypeUserJoined || m.Sender != "a-2" {
		t.Fatalf("b should see a-2 join, got %+v", m)
	}
	if m := recv(t, a2); m == nil || m.Sender != "b" {
		t.Fatalf("a-2 should get the sync about b, got %+v", m)
	}

	// The last person reconnecting recreates the room with the same password.
	h.Leave(b)
	h.Leave(a2)
	mustJoinPw(t, h, "r", "a-3", "s3nha")
	if _, err := joinPw(h, "r", "x", "errada"); !errors.Is(err, ErrWrongPassword) {
		t.Fatalf("recreated room must keep requiring the password, got %v", err)
	}
}

func TestBusyHasherRefusesWithoutCreatingTheRoom(t *testing.T) {
	h := newTestHub()
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if err := h.JoinWithPassword(ctx, NewClient("r", "a", "a"), "s3nha"); !errors.Is(err, ErrBusy) {
		t.Fatalf("want ErrBusy, got %v", err)
	}
	if rooms, clients := h.Stats(); rooms != 0 || clients != 0 {
		t.Fatalf("busy join must not change the hub: rooms=%d clients=%d", rooms, clients)
	}
	// Open rooms never hash, so they still work.
	if err := h.JoinWithPassword(ctx, NewClient("r", "a", "a"), ""); err != nil {
		t.Fatalf("open room must not need a hashing slot: %v", err)
	}
}

// The room emptied while a's password was being checked: a's digest matched
// the old room, so a recreates the room with that same digest.
func TestCommitRecreatesRoomWithVerifiedDigest(t *testing.T) {
	h := newTestHub()
	first := mustJoinPw(t, h, "r", "first", "s3nha")
	d, err := h.digestFor(context.Background(), "r", "s3nha")
	if err != nil || d == nil {
		t.Fatalf("digestFor: %v %v", d, err)
	}
	h.Leave(first)

	if err := h.commitJoin(NewClient("r", "a", "a"), d); err != nil {
		t.Fatalf("commit after the room emptied: %v", err)
	}
	if _, err := joinPw(h, "r", "x", "errada"); !errors.Is(err, ErrWrongPassword) {
		t.Fatalf("recreated room must keep the password, got %v", err)
	}
	mustJoinPw(t, h, "r", "b", "s3nha")
}

// The room was recreated by someone else with another password between the
// check and the commit: the stale digest must not let a in.
func TestCommitRefusesStaleDigest(t *testing.T) {
	h := newTestHub()
	first := mustJoinPw(t, h, "r", "first", "antiga")
	d, err := h.digestFor(context.Background(), "r", "antiga")
	if err != nil {
		t.Fatal(err)
	}
	h.Leave(first)
	mustJoinPw(t, h, "r", "intruso", "nova")

	if err := h.commitJoin(NewClient("r", "a", "a"), d); !errors.Is(err, errRoomChanged) {
		t.Fatalf("want errRoomChanged, got %v", err)
	}
	// Through the public API the retry reads the new room and refuses.
	if _, err := joinPw(h, "r", "a", "antiga"); !errors.Is(err, ErrWrongPassword) {
		t.Fatalf("want ErrWrongPassword after the room changed, got %v", err)
	}
}

// Same for an open room recreated as protected (and vice versa).
func TestCommitRefusesOpenRoomTurnedProtected(t *testing.T) {
	h := newTestHub()
	first := mustJoinPw(t, h, "r", "first", "")
	h.Leave(first)
	mustJoinPw(t, h, "r", "owner", "s3nha")
	if err := h.commitJoin(NewClient("r", "a", "a"), nil); !errors.Is(err, errRoomChanged) {
		t.Fatalf("nil digest on a protected room: want errRoomChanged, got %v", err)
	}
}

// Run with -race. Concurrent joins with right and wrong passwords: exactly the
// right ones get in, and every pair of members learns about each other once.
func TestConcurrentPasswordJoins(t *testing.T) {
	h := newTestHub()
	owner := mustJoinPw(t, h, "r", "owner", "s3nha")

	type result struct {
		c   *Client
		err error
		ok  bool // used the right password
	}
	results := make(chan result, 10)
	var wg sync.WaitGroup
	for i := 0; i < 10; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			right := i%2 == 0 // 5 right (room fits owner + 5), 5 wrong
			pw := "errada"
			if right {
				pw = "s3nha"
			}
			c, err := joinPw(h, "r", fmt.Sprintf("u%d", i), pw)
			results <- result{c, err, right}
		}(i)
	}
	wg.Wait()
	close(results)

	joined := 0
	for r := range results {
		switch {
		case r.ok && r.err != nil:
			t.Errorf("right password refused: %v", r.err)
		case !r.ok && !errors.Is(r.err, ErrWrongPassword):
			t.Errorf("wrong password: want ErrWrongPassword, got %v", r.err)
		case r.ok:
			joined++
		}
	}
	if joined != 5 {
		t.Fatalf("want 5 joins, got %d", joined)
	}
	if _, clients := h.Stats(); clients != 6 {
		t.Fatalf("want 6 clients, got %d", clients)
	}
	// The owner heard exactly the 5 successful joins.
	heard := 0
	for recv(t, owner) != nil {
		heard++
	}
	if heard != 5 {
		t.Fatalf("owner should receive 5 user-joined, got %d", heard)
	}
}

// Run with -race. Two groups race to create the same room with different
// passwords: one group wins, the other is refused, never a mix.
func TestConcurrentCreationHasOneWinner(t *testing.T) {
	for round := 0; round < 20; round++ {
		h := newTestHub()
		type result struct {
			pw  string
			err error
		}
		results := make(chan result, 6)
		var wg sync.WaitGroup
		for i := 0; i < 6; i++ {
			wg.Add(1)
			go func(i int) {
				defer wg.Done()
				pw := "a"
				if i%2 == 1 {
					pw = "b"
				}
				_, err := joinPw(h, "r", fmt.Sprintf("u%d", i), pw)
				results <- result{pw, err}
			}(i)
		}
		wg.Wait()
		close(results)

		winners := map[string]int{}
		for r := range results {
			switch {
			case r.err == nil:
				winners[r.pw]++
			case errors.Is(r.err, ErrWrongPassword), errors.Is(r.err, ErrBusy):
			default:
				t.Fatalf("round %d: unexpected error %v", round, r.err)
			}
		}
		if len(winners) != 1 {
			t.Fatalf("round %d: members with different passwords got in: %v", round, winners)
		}
		for _, n := range winners {
			if _, clients := h.Stats(); clients != n {
				t.Fatalf("round %d: stats=%d, winners=%d", round, clients, n)
			}
		}
	}
}
