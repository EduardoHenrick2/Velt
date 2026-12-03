// server/internal/handler/entry_test.go
//
// T8: temporary refusals are answered before the upgrade (HTTP 503 +
// Retry-After) so a browser never sees onopen and its backoff keeps growing.
// Final refusals keep the upgrade + close code (protocol.md, "Error Codes").
package handler

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"

	"velt/server/internal/hub"
	"velt/server/internal/limit"
	"velt/server/internal/models"
	"velt/server/internal/presence"
)

// dialResponse dials /ws and returns the HTTP response of a refused upgrade
// (nil conn) or the open connection (nil response).
func dialResponse(t *testing.T, srv *httptest.Server, path, query string) (*websocket.Conn, *http.Response) {
	t.Helper()
	u := "ws" + strings.TrimPrefix(srv.URL, "http") + path + "?" + query
	c, resp, err := websocket.DefaultDialer.Dial(u, nil)
	if err != nil {
		if resp == nil {
			t.Fatalf("dial %s: %v", query, err)
		}
		return nil, resp
	}
	t.Cleanup(func() { c.Close() })
	return c, nil
}

func TestEntryRetryAfter(t *testing.T) {
	cases := []struct {
		err       error
		temporary bool
		after     time.Duration
	}{
		{hub.ErrWrongPassword, false, 0},
		{hub.ErrRoomFull, false, 0},
		{hub.ErrDuplicateUser, false, 0},
		{hub.ErrTooManyRooms, true, busyRetryAfter},
		{hub.ErrBusy, true, busyRetryAfter},
		{errPasswordBudget, true, models.PasswordFailureInterval},
		{fmt.Errorf("wrapped: %w", hub.ErrBusy), true, busyRetryAfter},
		{errors.New("unexpected"), true, busyRetryAfter},
	}
	for _, tc := range cases {
		after, temporary := entryRetryAfter(tc.err)
		if temporary != tc.temporary || after != tc.after {
			t.Errorf("%v: got (%v, %t), want (%v, %t)", tc.err, after, temporary, tc.after, tc.temporary)
		}
	}
}

func TestTemporaryRefusalCarriesRetryAfter(t *testing.T) {
	srv := newLimitedServer(t, hub.New(hub.WithMaxRooms(1)), nil, Limits{})
	dialStatus(t, srv, q("r1", "a"), nil)
	c, resp := dialResponse(t, srv, "/ws", q("r2", "b"))
	if c != nil {
		t.Fatal("join over the room limit was upgraded")
	}
	if resp.StatusCode != http.StatusServiceUnavailable || resp.Header.Get("Retry-After") != "5" {
		t.Fatalf("want 503 with Retry-After 5, got %d %q", resp.StatusCode, resp.Header.Get("Retry-After"))
	}
}

func TestPasswordBudgetRetryAfterFollowsTheRefill(t *testing.T) {
	h := newPasswordHub()
	srv := newLimitedServer(t, h, nil, Limits{PasswordFailures: limit.NewIPRate(0.001, 1)})
	dialStatus(t, srv, qp("r", "owner", "s3nha"), nil)
	waitClients(t, h, 1)
	c, _ := dialStatus(t, srv, qp("r", "x", "errada"), nil)
	expectClose(t, c, models.CloseWrongPassword)

	_, resp := dialResponse(t, srv, "/ws", qp("r", "y", "s3nha"))
	if resp == nil || resp.StatusCode != http.StatusServiceUnavailable {
		t.Fatalf("want 503 while blocked, got %+v", resp)
	}
	if got := resp.Header.Get("Retry-After"); got != "30" {
		t.Fatalf("Retry-After = %q, want 30", got)
	}
}

// A refused entry must not be seen by the room: no user-joined, no seat.
func TestTemporaryRefusalIsNotAnnounced(t *testing.T) {
	h := newPasswordHub()
	srv := newLimitedServer(t, h, nil, Limits{PasswordFailures: limit.NewIPRate(0.001, 1)})
	owner, _ := dialStatus(t, srv, qp("r", "owner", "s3nha"), nil)
	waitClients(t, h, 1)
	c, _ := dialStatus(t, srv, qp("r", "x", "errada"), nil) // spends the only token
	expectClose(t, c, models.CloseWrongPassword)

	if _, status := dialStatus(t, srv, qp("r", "y", "s3nha"), nil); status != http.StatusServiceUnavailable {
		t.Fatalf("want 503, got %d", status)
	}
	_ = owner.SetReadDeadline(time.Now().Add(200 * time.Millisecond))
	if _, data, err := owner.ReadMessage(); err == nil {
		t.Fatalf("owner received %s for a refused join", data)
	}
	if _, clients := h.Stats(); clients != 1 {
		t.Fatalf("clients = %d, want 1", clients)
	}
}

// The join happens before the upgrade, so requests that can never be upgraded
// are refused before they reach the hub.
func TestNonUpgradeRequestsNeverJoin(t *testing.T) {
	h := hub.New()
	srv := newLimitedServer(t, h, []string{"https://velt.example.com"}, Limits{})

	resp, err := http.Get(srv.URL + "/ws?" + q("r", "plain"))
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusBadRequest {
		t.Fatalf("plain GET: want 400, got %d", resp.StatusCode)
	}

	bad := http.Header{"Origin": {"https://evil.example.com"}}
	if _, status := dialStatus(t, srv, q("r", "evil"), bad); status != http.StatusForbidden {
		t.Fatalf("bad origin: want 403, got %d", status)
	}
	if rooms, clients := h.Stats(); rooms != 0 || clients != 0 {
		t.Fatalf("refused requests joined: rooms=%d clients=%d", rooms, clients)
	}
}

// Final refusals still upgrade and close with the code the client can read.
func TestFinalRefusalsKeepCloseCodes(t *testing.T) {
	h := hub.New()
	srv := newLimitedServer(t, h, nil, Limits{})
	for i := 0; i < models.MaxRoomUsers; i++ {
		dialStatus(t, srv, q("full", fmt.Sprintf("u%d", i)), nil)
	}
	c, status := dialStatus(t, srv, q("full", "late"), nil)
	if status != 0 {
		t.Fatalf("room full must upgrade to send 4001, got HTTP %d", status)
	}
	expectClose(t, c, models.CloseRoomFull)
}

// failingStore makes the presence database reads fail.
type failingStore struct{ profileOK bool }

func (f failingStore) Profile(context.Context, string) (presence.Profile, bool, error) {
	if f.profileOK {
		return presence.Profile{Username: "ana"}, true, nil
	}
	return presence.Profile{}, false, errors.New("db down")
}

func (f failingStore) Roles(context.Context, string) (map[string]string, error) {
	return nil, errors.New("db down")
}

func TestPresenceStoreFailureAnswers503BeforeUpgrade(t *testing.T) {
	for _, profileOK := range []bool{false, true} {
		t.Run(fmt.Sprintf("profileOK=%t", profileOK), func(t *testing.T) {
			_, tokens, _ := newPresenceServer(t)
			ph := presence.New()
			mux := http.NewServeMux()
			mux.Handle("/ws/presence", NewPresence(PresenceOptions{Hub: ph, Store: failingStore{profileOK}, Tokens: tokens}))
			srv := httptest.NewServer(mux)
			t.Cleanup(srv.Close)

			c, resp := dialResponse(t, srv, "/ws/presence", "token="+mustIssue(t, tokens, "acct-a", "ana"))
			if c != nil {
				t.Fatal("presence was upgraded although the database failed")
			}
			if resp.StatusCode != http.StatusServiceUnavailable || resp.Header.Get("Retry-After") == "" {
				t.Fatalf("want 503 with Retry-After, got %d %q", resp.StatusCode, resp.Header.Get("Retry-After"))
			}
			if users, conns := ph.Stats(); users != 0 || conns != 0 {
				t.Fatalf("failed connection left state: users=%d conns=%d", users, conns)
			}
		})
	}
}
