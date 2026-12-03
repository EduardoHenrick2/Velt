// server/internal/chat/session_test.go
//
// T33: revoking a login session ends its chat connections (4005), even the
// ones that subscribed to nothing.
package chat

import "testing"

func TestCloseSessionEndsOnlyThatSession(t *testing.T) {
	h := New()
	victim, other := NewClient("a", "ana"), NewClient("b", "bia")
	victim.SessionID, other.SessionID = "fam-x", "fam-y"
	h.Register(victim)
	h.Register(other)
	mustSubscribe(t, h, other, chanA)

	if n := h.CloseSession("fam-x"); n != 1 {
		t.Fatalf("closed %d", n)
	}
	select {
	case <-victim.Done():
	default:
		t.Fatal("victim not closed")
	}
	if !victim.Revoked() || other.Revoked() {
		t.Fatal("wrong client marked revoked")
	}
	select {
	case <-other.Done():
		t.Fatal("another session was closed")
	default:
	}
	h.Remove(victim)
	if h.CloseSession("fam-x") != 0 {
		t.Fatal("removed connections must be forgotten")
	}
	if h.CloseSession("") != 0 {
		t.Fatal("empty sid must match nothing")
	}
}
