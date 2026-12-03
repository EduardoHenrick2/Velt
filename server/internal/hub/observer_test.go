// server/internal/hub/observer_test.go
//
// T10: the hub reports the full participant list of labeled (scoped) rooms on
// every change, which presence turns into voice_state.
package hub

import (
	"context"
	"reflect"
	"sync"
	"testing"
)

// recorder collects RoomState reports. The hub calls it under its lock, but a
// mutex keeps the race detector happy when tests read it.
type recorder struct {
	mu     sync.Mutex
	states []RoomState
}

func (r *recorder) observe(s RoomState) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.states = append(r.states, s)
}

func (r *recorder) take() []RoomState {
	r.mu.Lock()
	defer r.mu.Unlock()
	out := r.states
	r.states = nil
	return out
}

func ids(s RoomState) []string {
	out := []string{}
	for _, m := range s.Members {
		out = append(out, m.ID)
	}
	return out
}

func joinScoped(t *testing.T, h *Hub, room, scope, id string) *Client {
	t.Helper()
	c := NewClient(room, id, "nick-"+id)
	c.Scope = scope
	if err := h.Join(c); err != nil {
		t.Fatalf("join %s: %v", id, err)
	}
	return c
}

func expectStates(t *testing.T, got []RoomState, want ...RoomState) {
	t.Helper()
	if len(got) != len(want) {
		t.Fatalf("want %d reports, got %d: %+v", len(want), len(got), got)
	}
	for i := range want {
		if got[i].Room != want[i].Room || got[i].Scope != want[i].Scope ||
			!reflect.DeepEqual(ids(got[i]), ids(want[i])) {
			t.Fatalf("report %d: want %s/%s %v, got %s/%s %v", i,
				want[i].Scope, want[i].Room, ids(want[i]), got[i].Scope, got[i].Room, ids(got[i]))
		}
	}
}

func state(room, scope string, members ...string) RoomState {
	s := RoomState{Room: room, Scope: scope}
	for _, id := range members {
		s.Members = append(s.Members, Member{ID: id})
	}
	return s
}

func TestObserverHearsJoinsAndLeavesWithFullLists(t *testing.T) {
	rec := &recorder{}
	h := New(WithRoomObserver(rec.observe))
	b := joinScoped(t, h, "voz", "srv", "b")
	a := joinScoped(t, h, "voz", "srv", "a")
	expectStates(t, rec.take(), state("voz", "srv", "b"), state("voz", "srv", "a", "b"))

	h.Leave(b)
	h.Leave(b) // idempotent: no second report
	expectStates(t, rec.take(), state("voz", "srv", "a"))

	h.Leave(a)
	got := rec.take()
	expectStates(t, got, state("voz", "srv"))
	if got[0].Members == nil {
		t.Fatal("an emptied room must report an empty, non-nil list")
	}
}

func TestObserverReportsNicknames(t *testing.T) {
	rec := &recorder{}
	h := New(WithRoomObserver(rec.observe))
	joinScoped(t, h, "voz", "srv", "a")
	got := rec.take()
	if len(got) != 1 || got[0].Members[0].Nickname != "nick-a" {
		t.Fatalf("got %+v", got)
	}
}

func TestUnscopedRoomsAreNotReported(t *testing.T) {
	rec := &recorder{}
	h := New(WithRoomObserver(rec.observe))
	c := join(t, h, "anon", "a") // no Scope: anonymous mode or not a voice channel
	h.Leave(c)
	if got := rec.take(); len(got) != 0 {
		t.Fatalf("unscoped room reported: %+v", got)
	}
}

func TestLateScopeLabelsAnExistingRoom(t *testing.T) {
	rec := &recorder{}
	h := New(WithRoomObserver(rec.observe))
	join(t, h, "voz", "a") // created while the lookup failed
	joinScoped(t, h, "voz", "srv", "b")
	expectStates(t, rec.take(), state("voz", "srv", "a", "b"))
}

func TestRefusedJoinIsNotReported(t *testing.T) {
	rec := &recorder{}
	h := New(WithRoomObserver(rec.observe))
	joinScoped(t, h, "voz", "srv", "a")
	rec.take()
	dup := NewClient("voz", "a", "x")
	dup.Scope = "srv"
	if err := h.Join(dup); err == nil {
		t.Fatal("duplicate join should fail")
	}
	if got := rec.take(); len(got) != 0 {
		t.Fatalf("refused join reported: %+v", got)
	}
}

func TestSwitchReportsBothRooms(t *testing.T) {
	rec := &recorder{}
	h := New(WithRoomObserver(rec.observe))
	a := joinScoped(t, h, "v1", "srv", "a")
	b := joinScoped(t, h, "v1", "srv", "b")
	rec.take()

	if err := h.SwitchRoomScoped(context.Background(), a, "v2", "srv", ""); err != nil {
		t.Fatal(err)
	}
	expectStates(t, rec.take(), state("v1", "srv", "b"), state("v2", "srv", "a"))

	// Last one out: the old room reports empty.
	if err := h.SwitchRoomScoped(context.Background(), b, "v2", "srv", ""); err != nil {
		t.Fatal(err)
	}
	expectStates(t, rec.take(), state("v1", "srv"), state("v2", "srv", "a", "b"))

	// Switching to the current room changes nothing.
	if err := h.SwitchRoomScoped(context.Background(), b, "v2", "srv", ""); err != nil {
		t.Fatal(err)
	}
	if got := rec.take(); len(got) != 0 {
		t.Fatalf("no-op switch reported: %+v", got)
	}
}

func TestReplaceReportsTheSameList(t *testing.T) {
	rec := &recorder{}
	h := New(WithRoomObserver(rec.observe))
	old := NewClient("voz", "acct", "ana")
	old.Scope, old.Replace = "srv", true
	if err := h.Join(old); err != nil {
		t.Fatal(err)
	}
	rec.take()
	fresh := NewClient("voz", "acct", "ana")
	fresh.Scope, fresh.Replace = "srv", true
	if err := h.Join(fresh); err != nil {
		t.Fatal(err)
	}
	expectStates(t, rec.take(), state("voz", "srv", "acct"))
	// The stale connection leaving later must not empty the room.
	h.Leave(old)
	if got := rec.take(); len(got) != 0 {
		t.Fatalf("stale leave reported: %+v", got)
	}
}
