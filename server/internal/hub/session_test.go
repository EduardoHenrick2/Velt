// server/internal/hub/session_test.go
//
// T33: revoking a login session closes its signaling connections with 4005.
package hub

import (
	"testing"

	"velt/server/internal/models"
)

func TestCloseSessionRemovesOnlyThatSession(t *testing.T) {
	rec := &recorder{}
	h := New(WithRoomObserver(rec.observe))
	join := func(room, id, sid string) *Client {
		c := NewClient(room, id, "n-"+id)
		c.Scope, c.SessionID = "srv", sid
		if err := h.Join(c); err != nil {
			t.Fatal(err)
		}
		return c
	}
	victimA := join("v1", "acct-a", "fam-x")
	other := join("v1", "acct-b", "fam-y")
	victimB := join("v2", "acct-a2", "fam-x")
	drain(other)
	rec.take()

	if n := h.CloseSession("fam-x"); n != 2 {
		t.Fatalf("closed %d, want 2", n)
	}
	for _, c := range []*Client{victimA, victimB} {
		if !closed(c) || c.CloseCode() != models.CloseUnauthorized {
			t.Fatalf("%s: closed=%t code=%d", c.ID, closed(c), c.CloseCode())
		}
	}
	if m := recv(t, other); m == nil || m.Type != models.TypeUserLeft || m.Sender != "acct-a" {
		t.Fatalf("the room must hear user-left, got %+v", m)
	}
	if closed(other) {
		t.Fatal("another session was closed")
	}
	if got := rec.take(); len(got) != 2 {
		t.Fatalf("want one report per changed room, got %+v", got)
	}
	if h.CloseSession("") != 0 {
		t.Fatal("empty sid must match nothing (old tokens are not revocable)")
	}
}
