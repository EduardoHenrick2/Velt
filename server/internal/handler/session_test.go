// server/internal/handler/session_test.go
//
// T33 on /ws: a 1-minute access token. The open call survives the expiry (the
// token is checked only at the handshake), a reconnect with the expired token
// is refused with 4005 and one with the renewed token gets in. Revoking the
// session closes the open connection with 4005.
package handler

import (
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	"velt/server/internal/auth"
	"velt/server/internal/hub"
	"velt/server/internal/models"
)

// testClock is a settable clock shared by the Tokens and the test.
type testClock struct {
	mu  sync.Mutex
	now time.Time
}

func (c *testClock) Now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.now
}

func (c *testClock) Add(d time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.now = c.now.Add(d)
}

func newOneMinuteServer(t *testing.T) (*httptest.Server, *hub.Hub, *auth.Tokens, *testClock) {
	t.Helper()
	clk := &testClock{now: time.Now()}
	tokens := auth.NewTokens(authTestSecret, time.Minute).WithClock(clk.Now)
	h := hub.New()
	mux := http.NewServeMux()
	mux.Handle("/ws", NewWebSocket(h, nil, WithTokens(tokens)))
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	return srv, h, tokens, clk
}

func issue(t *testing.T, tokens *auth.Tokens, id, sid string) string {
	t.Helper()
	raw, _, err := tokens.IssueSession(id, "n-"+id, sid)
	if err != nil {
		t.Fatal(err)
	}
	return raw
}

func TestOpenCallSurvivesAccessTokenExpiry(t *testing.T) {
	srv, _, tokens, clk := newOneMinuteServer(t)
	a := dial(t, srv, authQuery("sala", issue(t, tokens, "acct-a", "fam-a"), nil))
	b := dial(t, srv, authQuery("sala", issue(t, tokens, "acct-b", "fam-b"), nil))
	readMsg(t, a) // user-joined(b)
	readMsg(t, b) // sync(a)

	clk.Add(61 * time.Second) // both tokens are now expired

	// The open connections keep routing.
	if err := a.WriteJSON(map[string]any{
		"type": "chat", "room": "sala", "sender": "acct-a",
		"payload": map[string]any{"message": "ainda aqui", "timestamp": 1},
	}); err != nil {
		t.Fatal(err)
	}
	if m := readMsg(t, b); m.Type != models.TypeChat || m.Sender != "acct-a" {
		t.Fatalf("after expiry the call must keep working, got %+v", m)
	}

	// A reconnect with the expired token is refused; with a renewed one it gets in.
	expired := issue(t, tokens, "acct-c", "fam-c")
	clk.Add(61 * time.Second)
	expectClose(t, dial(t, srv, authQuery("sala", expired, nil)), models.CloseUnauthorized)
	renewed := issue(t, tokens, "acct-c", "fam-c")
	c := dial(t, srv, authQuery("sala", renewed, nil))
	if m := readMsg(t, c); m.Type != models.TypeUserJoined {
		t.Fatalf("renewed token: %+v", m)
	}
}

func TestRevokedSessionClosesTheOpenCall(t *testing.T) {
	srv, h, tokens, _ := newOneMinuteServer(t)
	a := dial(t, srv, authQuery("sala", issue(t, tokens, "acct-a", "fam-a"), nil))
	b := dial(t, srv, authQuery("sala", issue(t, tokens, "acct-b", "fam-b"), nil))
	readMsg(t, a)
	readMsg(t, b)

	if n := h.CloseSession("fam-a"); n != 1 {
		t.Fatalf("closed %d", n)
	}
	expectCloseEventually(t, a, models.CloseUnauthorized)
	if m := readMsg(t, b); m.Type != models.TypeUserLeft || m.Sender != "acct-a" {
		t.Fatalf("b must see a leave, got %+v", m)
	}
}
