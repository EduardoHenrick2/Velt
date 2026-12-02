// server/internal/handler/presence_test.go
package handler

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"

	"velt/server/internal/auth"
	"velt/server/internal/models"
	"velt/server/internal/presence"
)

type fakeStore struct {
	profiles map[string]presence.Profile
	roles    map[string]map[string]string
}

func (f fakeStore) Profile(_ context.Context, id string) (presence.Profile, bool, error) {
	p, ok := f.profiles[id]
	return p, ok, nil
}

func (f fakeStore) Roles(_ context.Context, id string) (map[string]string, error) {
	return f.roles[id], nil
}

func newPresenceServer(t *testing.T) (*httptest.Server, *auth.Tokens, *presence.Hub) {
	t.Helper()
	tokens := auth.NewTokens(authTestSecret, time.Hour)
	hub := presence.New()
	store := fakeStore{
		profiles: map[string]presence.Profile{"acct-a": {Username: "ana"}, "acct-b": {Username: "beto"}},
		roles: map[string]map[string]string{
			"acct-a": {"s1": "owner"},
			"acct-b": {"s1": "member"},
		},
	}
	mux := http.NewServeMux()
	mux.Handle("/ws/presence", NewPresence(PresenceOptions{Hub: hub, Store: store, Tokens: tokens}))
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	return srv, tokens, hub
}

func dialPresence(t *testing.T, srv *httptest.Server, token string) *websocket.Conn {
	t.Helper()
	u := "ws" + strings.TrimPrefix(srv.URL, "http") + "/ws/presence?token=" + token
	c, _, err := websocket.DefaultDialer.Dial(u, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { c.Close() })
	return c
}

func readEvent(t *testing.T, c *websocket.Conn) presence.Event {
	t.Helper()
	_ = c.SetReadDeadline(time.Now().Add(2 * time.Second))
	var e presence.Event
	if err := c.ReadJSON(&e); err != nil {
		t.Fatalf("read: %v", err)
	}
	return e
}

func TestPresenceRequiresAValidToken(t *testing.T) {
	srv, tokens, _ := newPresenceServer(t)
	expectClose(t, dialPresence(t, srv, ""), models.CloseUnauthorized)
	expectClose(t, dialPresence(t, srv, "garbage"), models.CloseUnauthorized)
	// A valid token for an account that no longer exists.
	expectClose(t, dialPresence(t, srv, mustIssue(t, tokens, "acct-gone", "x")), models.CloseUnauthorized)
}

func TestPresenceAnnouncesArrivalsAndDepartures(t *testing.T) {
	srv, tokens, hub := newPresenceServer(t)
	a := dialPresence(t, srv, mustIssue(t, tokens, "acct-a", "ana"))
	if e := readEvent(t, a); e.UserID != "acct-a" || e.Status != "online" {
		t.Fatalf("own event: %+v", e)
	}

	b := dialPresence(t, srv, mustIssue(t, tokens, "acct-b", "beto"))
	e := readEvent(t, a)
	if e.Type != "member_update" || e.ServerID != "s1" || e.UserID != "acct-b" || e.Username != "beto" ||
		e.Role != "member" || e.Status != "online" {
		t.Fatalf("a should see b online: %+v", e)
	}

	b.Close()
	if e := readEvent(t, a); e.UserID != "acct-b" || e.Status != "offline" {
		t.Fatalf("a should see b offline: %+v", e)
	}

	// A new membership made while connected reaches the open connection.
	hub.AddMembership("acct-a", "s2", "owner")
	if ids := hub.OnlineUserIDs("s2"); len(ids) != 1 || ids[0] != "acct-a" {
		t.Fatalf("s2 online = %v", ids)
	}
}
