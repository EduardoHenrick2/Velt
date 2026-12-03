// server/internal/hub/scope_test.go
//
// T11: deleting a server ends its calls with 4007.
package hub

import (
	"testing"

	"velt/server/internal/models"
)

// closed reports whether c.Send was closed (after draining what was queued).
func closed(c *Client) bool {
	for {
		select {
		case _, open := <-c.Send:
			if !open {
				return true
			}
		default:
			return false
		}
	}
}

func TestCloseScopeEndsOnlyThatServersRooms(t *testing.T) {
	rec := &recorder{}
	h := New(WithRoomObserver(rec.observe))
	a := joinScoped(t, h, "v1", "srv", "a")
	b := joinScoped(t, h, "v1", "srv", "b")
	c := joinScoped(t, h, "v2", "srv", "c")
	keep := joinScoped(t, h, "outra", "srv2", "d")
	anon := join(t, h, "anon", "e")
	rec.take()

	if n := h.CloseScope("srv"); n != 3 {
		t.Fatalf("removed %d clients, want 3", n)
	}
	for _, cl := range []*Client{a, b, c} {
		if !closed(cl) || cl.CloseCode() != models.CloseChannelRemoved {
			t.Fatalf("%s: closed=%t code=%d", cl.ID, closed(cl), cl.CloseCode())
		}
	}
	for _, cl := range []*Client{keep, anon} {
		if closed(cl) || cl.CloseCode() != 0 {
			t.Fatalf("%s should stay connected", cl.ID)
		}
	}
	if rooms, clients := h.Stats(); rooms != 2 || clients != 2 {
		t.Fatalf("rooms=%d clients=%d", rooms, clients)
	}

	got := rec.take()
	if len(got) != 2 {
		t.Fatalf("want one empty report per closed room, got %+v", got)
	}
	for _, s := range got {
		if s.Scope != "srv" || len(s.Members) != 0 || (s.Room != "v1" && s.Room != "v2") {
			t.Fatalf("unexpected report %+v", s)
		}
	}

	// The handler's Leave after the close is a no-op.
	h.Leave(a)
	if got := rec.take(); len(got) != 0 {
		t.Fatalf("leave after close reported: %+v", got)
	}
}

func TestCloseScopeWithEmptyScopeDoesNothing(t *testing.T) {
	h := New()
	c := join(t, h, "anon", "a")
	if n := h.CloseScope(""); n != 0 || closed(c) {
		t.Fatalf("empty scope closed %d clients", n)
	}
}
