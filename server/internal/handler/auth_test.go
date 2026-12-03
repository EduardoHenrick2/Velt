// server/internal/handler/auth_test.go
package handler

import (
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"

	"velt/server/internal/auth"
	"velt/server/internal/hub"
	"velt/server/internal/models"
)

const authTestSecret = "0123456789abcdef0123456789abcdef"

func newAuthServer(t *testing.T) (*httptest.Server, *auth.Tokens) {
	t.Helper()
	tokens := auth.NewTokens(authTestSecret, time.Hour)
	mux := http.NewServeMux()
	mux.Handle("/ws", NewWebSocket(hub.New(), nil, WithTokens(tokens)))
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	return srv, tokens
}

func authQuery(room, token string, extra url.Values) string {
	v := url.Values{"room": {room}}
	if token != "" {
		v.Set("token", token)
	}
	for k, vals := range extra {
		v[k] = vals
	}
	return v.Encode()
}

func TestTokenIsRequiredWhenAccountsAreOn(t *testing.T) {
	srv, tokens := newAuthServer(t)
	expectClose(t, dial(t, srv, authQuery("r", "", url.Values{"userId": {"a"}, "nickname": {"a"}})), models.CloseUnauthorized)
	expectClose(t, dial(t, srv, authQuery("r", "garbage", nil)), models.CloseUnauthorized)

	expired := auth.NewTokens(authTestSecret, -time.Hour)
	old, _ := expired.Issue("acct-1", "ana")
	expectClose(t, dial(t, srv, authQuery("r", old, nil)), models.CloseUnauthorized)

	// A valid token is accepted.
	good, _ := tokens.Issue("acct-1", "ana")
	dial(t, srv, authQuery("r", good, nil))
}

func TestIdentityComesFromTheToken(t *testing.T) {
	srv, tokens := newAuthServer(t)
	a := dial(t, srv, authQuery("r", mustIssue(t, tokens, "acct-a", "ana"), nil))
	// userId and nickname in the URL are ignored: the token decides.
	b := dial(t, srv, authQuery("r", mustIssue(t, tokens, "acct-b", "beto"),
		url.Values{"userId": {"spoofed"}, "nickname": {"someone-else"}}))

	m := readMsg(t, a)
	if m.Type != models.TypeUserJoined || m.Sender != "acct-b" {
		t.Fatalf("a expected user-joined from acct-b, got %+v", m)
	}
	if !strings.Contains(string(m.Payload), `"nickname":"beto"`) || !strings.Contains(string(m.Payload), `"userId":"acct-b"`) {
		t.Fatalf("payload does not carry the account identity: %s", m.Payload)
	}
	// A chat sent by b is stamped with the account id, whatever b wrote.
	if err := b.WriteMessage(websocket.TextMessage,
		[]byte(`{"type":"chat","room":"r","sender":"acct-a","payload":{"message":"oi","timestamp":1}}`)); err != nil {
		t.Fatal(err)
	}
	if m := readMsg(t, a); m.Type != models.TypeChat || m.Sender != "acct-b" {
		t.Fatalf("a expected chat from acct-b, got %+v", m)
	}
}

func TestTokenInAuthorizationHeader(t *testing.T) {
	srv, tokens := newAuthServer(t)
	u := "ws" + strings.TrimPrefix(srv.URL, "http") + "/ws?room=r"
	header := http.Header{"Authorization": {"Bearer " + mustIssue(t, tokens, "acct-h", "hana")}}
	c, _, err := websocket.DefaultDialer.Dial(u, header)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { c.Close() })
	other := dial(t, srv, authQuery("r", mustIssue(t, tokens, "acct-i", "ivo"), nil))
	_ = other
	if m := readMsg(t, c); m.Sender != "acct-i" {
		t.Fatalf("header client expected user-joined from acct-i, got %+v", m)
	}
}

func TestSameAccountReplacesTheOldConnection(t *testing.T) {
	srv, tokens := newAuthServer(t)
	token := mustIssue(t, tokens, "acct-1", "ana")
	peer := dial(t, srv, authQuery("r", mustIssue(t, tokens, "acct-2", "beto"), nil))
	first := dial(t, srv, authQuery("r", token, nil))
	if m := readMsg(t, peer); m.Type != models.TypeUserJoined || m.Sender != "acct-1" {
		t.Fatalf("peer expected user-joined, got %+v", m)
	}

	// A reconnect while the server still holds the old connection: no 4002.
	second := dial(t, srv, authQuery("r", token, nil))

	// first still has the sync message queued; the close comes after it.
	expectCloseAfterMessages(t, first, models.CloseSessionReplaced)
	if m := readMsg(t, peer); m.Type != models.TypeUserLeft || m.Sender != "acct-1" {
		t.Fatalf("peer expected user-left, got %+v", m)
	}
	if m := readMsg(t, peer); m.Type != models.TypeUserJoined || m.Sender != "acct-1" {
		t.Fatalf("peer expected user-joined, got %+v", m)
	}
	// The new connection works and received the sync about the peer.
	if m := readMsg(t, second); m.Type != models.TypeUserJoined || m.Sender != "acct-2" {
		t.Fatalf("second expected sync for acct-2, got %+v", m)
	}
}

// expectCloseAfterMessages reads past any queued messages and wants the close code.
func expectCloseAfterMessages(t *testing.T, c *websocket.Conn, code int) {
	t.Helper()
	_ = c.SetReadDeadline(time.Now().Add(2 * time.Second))
	for {
		_, _, err := c.ReadMessage()
		if err == nil {
			continue
		}
		if ce, ok := err.(*websocket.CloseError); !ok || ce.Code != code {
			t.Fatalf("want close code %d, got %v", code, err)
		}
		return
	}
}

func mustIssue(t *testing.T, tokens *auth.Tokens, id, username string) string {
	t.Helper()
	raw, err := tokens.Issue(id, username)
	if err != nil {
		t.Fatal(err)
	}
	return raw
}
