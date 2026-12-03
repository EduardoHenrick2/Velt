// server/internal/api/session_unit_test.go
//
// T33 security paths of /api/auth/refresh and /logout that need no database:
// reuse revokes and closes sockets, every refusal looks the same, logout
// never reveals whether a token existed.
package api

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"velt/server/internal/auth"
	"velt/server/internal/session"
)

// spyCloser records the sessions it was asked to close.
type spyCloser struct{ closed []string }

func (s *spyCloser) CloseSession(sid string) int {
	s.closed = append(s.closed, sid)
	return 1
}

func newSessionAPI() (*API, *session.Manager, *spyCloser) {
	m := session.NewManager(session.NewMemRepo())
	spy := &spyCloser{}
	return &API{sessions: m, sessionClosers: []SessionCloser{spy, spy}}, m, spy
}

func postJSON(t *testing.T, h http.HandlerFunc, body any) *httptest.ResponseRecorder {
	t.Helper()
	raw, _ := json.Marshal(body)
	rec := httptest.NewRecorder()
	h(rec, httptest.NewRequest(http.MethodPost, "/api/auth/x", bytes.NewReader(raw)))
	return rec
}

func errorOf(rec *httptest.ResponseRecorder) string {
	var out map[string]string
	_ = json.Unmarshal(rec.Body.Bytes(), &out)
	return out["error"]
}

func TestRefreshReuseRevokesAndClosesSockets(t *testing.T) {
	a, m, spy := newSessionAPI()
	first, _ := m.Start(context.Background(), "acct")
	if _, err := m.Rotate(context.Background(), first.Token); err != nil { // the legitimate renewal
		t.Fatal(err)
	}
	rec := postJSON(t, a.refresh, map[string]string{"refreshToken": first.Token}) // replay
	if rec.Code != http.StatusUnauthorized || errorOf(rec) != sessionExpiredMessage {
		t.Fatalf("replay: %d %s", rec.Code, rec.Body)
	}
	if len(spy.closed) != 2 || spy.closed[0] != first.FamilyID {
		t.Fatalf("sockets of the session must be closed on every hub: %v", spy.closed)
	}
}

func TestEveryRefusedRefreshLooksTheSame(t *testing.T) {
	a, m, spy := newSessionAPI()
	revoked, _ := m.Start(context.Background(), "acct")
	_, _, _ = m.Revoke(context.Background(), revoked.Token)
	access, _, _ := auth.NewTokens("0123456789abcdef0123456789abcdef", time.Minute).IssueSession("acct", "ana", "fam")

	for name, token := range map[string]string{
		"unknown":              "nao-existe",
		"revoked":              revoked.Token,
		"empty":                "",
		"access token as such": access,
		"oversized":            string(make([]byte, session.MaxTokenLength+1)),
	} {
		rec := postJSON(t, a.refresh, map[string]string{"refreshToken": token})
		if rec.Code != http.StatusUnauthorized || errorOf(rec) != sessionExpiredMessage {
			t.Errorf("%s: %d %q", name, rec.Code, errorOf(rec))
		}
	}
	if len(spy.closed) != 0 {
		t.Fatalf("plain refusals must not close anything: %v", spy.closed)
	}
}

func TestLogoutRevokesAndNeverRevealsTheToken(t *testing.T) {
	a, m, spy := newSessionAPI()
	g, _ := m.Start(context.Background(), "acct")

	if rec := postJSON(t, a.logout, map[string]string{"refreshToken": g.Token}); rec.Code != http.StatusNoContent {
		t.Fatalf("logout: %d", rec.Code)
	}
	if len(spy.closed) != 2 || spy.closed[0] != g.FamilyID {
		t.Fatalf("logout must close the session's sockets: %v", spy.closed)
	}
	if _, err := m.Rotate(context.Background(), g.Token); err == nil {
		t.Fatal("refresh token still valid after logout")
	}

	spy.closed = nil
	if rec := postJSON(t, a.logout, map[string]string{"refreshToken": "nao-existe"}); rec.Code != http.StatusNoContent {
		t.Fatalf("unknown token: %d (must be 204 too)", rec.Code)
	}
	if len(spy.closed) != 0 {
		t.Fatal("unknown token closed something")
	}
	rec := httptest.NewRecorder()
	a.logout(rec, httptest.NewRequest(http.MethodPost, "/api/auth/logout", bytes.NewReader([]byte("{nope"))))
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("malformed body: %d", rec.Code)
	}
}

// T33: rotating the refresh token at 45m keeps the same session family and
// never closes active call sockets.
func TestSilentRefreshAt45MinutesKeepsActiveCallOpen(t *testing.T) {
	now := time.Date(2026, 12, 1, 12, 0, 0, 0, time.UTC)
	m := session.NewManager(session.NewMemRepo()).WithClock(func() time.Time { return now })
	spy := &spyCloser{}
	a := &API{sessions: m, sessionClosers: []SessionCloser{spy}}

	initial, err := m.Start(context.Background(), "acct")
	if err != nil {
		t.Fatal(err)
	}
	now = now.Add(45 * time.Minute)
	rotated, err := a.sessions.Rotate(context.Background(), initial.Token)
	if err != nil {
		t.Fatalf("rotate at 45m: %v", err)
	}
	if rotated.FamilyID != initial.FamilyID {
		t.Fatalf("family changed on silent refresh: %q != %q", rotated.FamilyID, initial.FamilyID)
	}
	if rotated.Token == initial.Token {
		t.Fatal("refresh token was not rotated")
	}
	if len(spy.closed) != 0 {
		t.Fatalf("silent refresh must not close active call sockets: %v", spy.closed)
	}
}
