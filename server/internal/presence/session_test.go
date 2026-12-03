// server/internal/presence/session_test.go
//
// T33: revoking a login session closes its presence connections with 4005.
package presence

import (
	"testing"

	"velt/server/internal/models"
)

func TestCloseSessionClosesOnlyThatSession(t *testing.T) {
	h := New()
	victim := NewClient("a", "ana", nil)
	victim.SessionID = "fam-x"
	h.Register(victim)
	h.Subscribe(victim, "s1", "owner")
	sameAccountOtherSession := NewClient("a", "ana", nil)
	sameAccountOtherSession.SessionID = "fam-y"
	h.Register(sameAccountOtherSession)
	h.Subscribe(sameAccountOtherSession, "s1", "owner")

	if n := h.CloseSession("fam-x"); n != 1 {
		t.Fatalf("closed %d", n)
	}
	for range victim.Send {
	}
	if victim.CloseCode() != models.CloseUnauthorized {
		t.Fatalf("code %d", victim.CloseCode())
	}
	if ids := h.OnlineUserIDs("s1"); len(ids) != 1 {
		t.Fatalf("the account still has another session online: %v", ids)
	}
	if h.CloseSession("") != 0 {
		t.Fatal("empty sid must match nothing")
	}
}
