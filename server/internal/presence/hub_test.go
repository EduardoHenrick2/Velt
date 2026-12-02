// server/internal/presence/hub_test.go
package presence

import (
	"encoding/json"
	"sort"
	"testing"
)

func recv(t *testing.T, c *Client) *Event {
	t.Helper()
	select {
	case data, open := <-c.Send:
		if !open {
			return nil
		}
		var e Event
		if err := json.Unmarshal(data, &e); err != nil {
			t.Fatalf("bad json: %v", err)
		}
		return &e
	default:
		return nil
	}
}

func connect(h *Hub, userID string, servers map[string]string) *Client {
	c := NewClient(userID, "name-"+userID, nil)
	h.Register(c)
	for id, role := range servers {
		h.Subscribe(c, id, role)
	}
	return c
}

func TestOthersSeeWhoComesAndGoes(t *testing.T) {
	h := New()
	a := connect(h, "a", map[string]string{"s1": "owner"})
	recv(t, a) // its own online event

	b := connect(h, "b", map[string]string{"s1": "member"})
	e := recv(t, a)
	if e == nil || e.Type != EventType || e.UserID != "b" || e.Username != "name-b" || e.Role != "member" ||
		e.Status != StatusOnline || e.ServerID != "s1" {
		t.Fatalf("a should see b online, got %+v", e)
	}

	h.Unregister(b)
	if e := recv(t, a); e == nil || e.UserID != "b" || e.Status != StatusOffline {
		t.Fatalf("a should see b offline, got %+v", e)
	}
	if ids := h.OnlineUserIDs("s1"); len(ids) != 1 || ids[0] != "a" {
		t.Fatalf("online = %v, want [a]", ids)
	}
}

func TestSeveralTabsCountAsOnePresence(t *testing.T) {
	h := New()
	a := connect(h, "a", map[string]string{"s1": "owner"})
	recv(t, a)
	tab1 := connect(h, "b", map[string]string{"s1": "member"})
	recv(t, a) // online
	tab2 := connect(h, "b", map[string]string{"s1": "member"})
	if e := recv(t, a); e != nil {
		t.Fatalf("a second tab must not announce again, got %+v", e)
	}

	h.Unregister(tab1)
	if e := recv(t, a); e != nil {
		t.Fatalf("one tab left: still online, got %+v", e)
	}
	h.Unregister(tab2)
	if e := recv(t, a); e == nil || e.Status != StatusOffline {
		t.Fatalf("last tab closed: want offline, got %+v", e)
	}
}

func TestEventsStayInsideTheServer(t *testing.T) {
	h := New()
	a := connect(h, "a", map[string]string{"s1": "owner"})
	other := connect(h, "x", map[string]string{"s2": "owner"})
	recv(t, a)
	recv(t, other)
	connect(h, "b", map[string]string{"s1": "member"})
	if e := recv(t, other); e != nil {
		t.Fatalf("a member of another server got %+v", e)
	}
	if e := recv(t, a); e == nil || e.UserID != "b" {
		t.Fatalf("a should see b, got %+v", e)
	}
}

func TestSharedServersOnlyAreAnnounced(t *testing.T) {
	h := New()
	a := connect(h, "a", map[string]string{"s1": "owner", "s2": "owner"})
	recv(t, a)
	recv(t, a)
	connect(h, "b", map[string]string{"s1": "member", "s2": "admin"})
	got := map[string]string{}
	for e := recv(t, a); e != nil; e = recv(t, a) {
		got[e.ServerID] = e.Role // role is the one b has in that server
	}
	if len(got) != 2 || got["s1"] != "member" || got["s2"] != "admin" {
		t.Fatalf("events = %v", got)
	}
}

func TestJoiningThroughAnInviteAnnouncesTheNewMember(t *testing.T) {
	h := New()
	owner := connect(h, "owner", map[string]string{"s1": "owner"})
	recv(t, owner)
	tab1 := connect(h, "guest", nil)
	tab2 := connect(h, "guest", nil)

	h.AddMembership("guest", "s1", "member")
	e := recv(t, owner)
	if e == nil || e.UserID != "guest" || e.Status != StatusOnline || e.Role != "member" {
		t.Fatalf("owner should see the guest online, got %+v", e)
	}
	if e := recv(t, owner); e != nil {
		t.Fatalf("two tabs announced twice: %+v", e)
	}
	// Both tabs now follow the server.
	h.Unregister(tab1)
	if e := recv(t, owner); e != nil {
		t.Fatalf("one tab left, got %+v", e)
	}
	h.Unregister(tab2)
	if e := recv(t, owner); e == nil || e.Status != StatusOffline {
		t.Fatalf("want offline, got %+v", e)
	}
	// The guest's tabs also receive events of the server they joined.
	h2 := New()
	guest := connect(h2, "guest", nil)
	h2.AddMembership("guest", "s1", "member")
	recv(t, guest)
	connect(h2, "other", map[string]string{"s1": "member"})
	if e := recv(t, guest); e == nil || e.UserID != "other" {
		t.Fatalf("guest should follow s1, got %+v", e)
	}
}

func TestSubscribeAndUnregisterAreIdempotent(t *testing.T) {
	h := New()
	a := connect(h, "a", map[string]string{"s1": "owner"})
	h.Subscribe(a, "s1", "owner") // again: no second count
	h.Unregister(a)
	h.Unregister(a)
	h.Subscribe(a, "s2", "owner") // closed connection: ignored
	if ids := h.OnlineUserIDs("s1"); len(ids) != 0 {
		t.Fatalf("online = %v, want none", ids)
	}
	if users, conns := h.Stats(); users != 0 || conns != 0 {
		t.Fatalf("stats = %d/%d, want 0/0", users, conns)
	}
}

func TestFullBufferDropsInsteadOfBlocking(t *testing.T) {
	h := New()
	slow := connect(h, "slow", map[string]string{"s1": "owner"})
	for i := 0; i < cap(slow.Send)+10; i++ {
		id := "u" + string(rune('A'+i%26)) + string(rune('a'+i/26))
		c := connect(h, id, map[string]string{"s1": "member"})
		h.Unregister(c)
	}
	if len(slow.Send) != cap(slow.Send) {
		t.Fatalf("buffer = %d, want full (%d)", len(slow.Send), cap(slow.Send))
	}
	ids := h.OnlineUserIDs("s1")
	sort.Strings(ids)
	if len(ids) != 1 || ids[0] != "slow" {
		t.Fatalf("online = %v", ids)
	}
}
