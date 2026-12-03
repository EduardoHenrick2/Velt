// server/internal/handler/password_test.go
package handler

import (
	"bytes"
	"fmt"
	"log"
	"net/http"
	"net/url"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/gorilla/websocket"

	"velt/server/internal/hub"
	"velt/server/internal/limit"
	"velt/server/internal/models"
	"velt/server/internal/roompass"
)

func qp(room, user, password string) string {
	v := url.Values{"room": {room}, "userId": {user}, "nickname": {"n-" + user}}
	if password != "" {
		v.Set("password", password)
	}
	return v.Encode()
}

// newPasswordHub uses a cheap hasher so the tests stay fast under -race.
func newPasswordHub() *hub.Hub {
	return hub.New(hub.WithPasswordHasher(roompass.NewHasher(10, 2)))
}

// waitClients waits until the hub has n clients. Dial returns at the upgrade,
// before the server finishes Join, so a test that needs the room to exist
// (with its password) before the next dial must wait for it.
func waitClients(t *testing.T, h *hub.Hub, n int) {
	t.Helper()
	deadline := time.Now().Add(2 * time.Second)
	for {
		if _, clients := h.Stats(); clients == n {
			return
		}
		if time.Now().After(deadline) {
			_, clients := h.Stats()
			t.Fatalf("want %d clients in the hub, have %d", n, clients)
		}
		time.Sleep(5 * time.Millisecond)
	}
}

func TestProtectedRoomOverWebSocket(t *testing.T) {
	h := newPasswordHub()
	srv := newLimitedServer(t, h, nil, Limits{})
	a, _ := dialStatus(t, srv, qp("r", "a", "s3nha"), nil)
	waitClients(t, h, 1)

	for name, query := range map[string]string{
		"wrong":   qp("r", "x", "errada"),
		"missing": qp("r", "y", ""),
	} {
		c, status := dialStatus(t, srv, query, nil)
		if status != 0 {
			t.Fatalf("%s: upgrade refused with HTTP %d; must upgrade and close with 4004", name, status)
		}
		expectClose(t, c, models.CloseWrongPassword)
	}

	b, _ := dialStatus(t, srv, qp("r", "b", "s3nha"), nil)
	if m := readMsg(t, a); m.Type != models.TypeUserJoined || m.Sender != "b" {
		t.Fatalf("a expected user-joined from b, got %+v", m)
	}
	if m := readMsg(t, b); m.Type != models.TypeUserJoined || m.Sender != "a" {
		t.Fatalf("b expected the state sync about a, got %+v", m)
	}

	// Signaling works normally inside a protected room.
	offer := `{"type":"offer","room":"r","sender":"b","target":"a","payload":{"sdp":"v=0"}}`
	if err := b.WriteMessage(websocket.TextMessage, []byte(offer)); err != nil {
		t.Fatal(err)
	}
	if m := readMsg(t, a); m.Type != models.TypeOffer || m.Sender != "b" {
		t.Fatalf("a expected offer from b, got %+v", m)
	}
}

func TestOpenRoomStillWorksAndRefusesPassword(t *testing.T) {
	h := newPasswordHub()
	srv := newLimitedServer(t, h, nil, Limits{})
	a, _ := dialStatus(t, srv, q("r", "a"), nil) // old client: no password parameter
	waitClients(t, h, 1)
	b, _ := dialStatus(t, srv, q("r", "b"), nil)
	waitClients(t, h, 2)
	if m := readMsg(t, a); m.Sender != "b" {
		t.Fatalf("a expected user-joined from b, got %+v", m)
	}
	readMsg(t, b)

	c, _ := dialStatus(t, srv, qp("r", "c", "qualquer"), nil)
	expectClose(t, c, models.CloseWrongPassword)
}

func TestPasswordTooLongIsInvalidProtocol(t *testing.T) {
	srv := newLimitedServer(t, newPasswordHub(), nil, Limits{})
	ok, _ := dialStatus(t, srv, qp("r1", "a", strings.Repeat("x", models.MaxPasswordLength)), nil)
	if ok == nil {
		t.Fatal("64-byte password must be accepted")
	}
	c, _ := dialStatus(t, srv, qp("r2", "a", strings.Repeat("x", models.MaxPasswordLength+1)), nil)
	expectClose(t, c, models.CloseInvalidProtocol)
}

func TestReconnectToProtectedRoom(t *testing.T) {
	h := newPasswordHub()
	srv := newLimitedServer(t, h, nil, Limits{})
	a1, _ := dialStatus(t, srv, qp("r", "a-1", "s3nha"), nil)
	waitClients(t, h, 1)
	b, _ := dialStatus(t, srv, qp("r", "b", "s3nha"), nil)
	readMsg(t, a1) // user-joined b
	readMsg(t, b)  // sync a-1

	a1.Close() // connection drops; the client reconnects with a new id
	if m := readMsg(t, b); m.Type != models.TypeUserLeft || m.Sender != "a-1" {
		t.Fatalf("b expected user-left a-1, got %+v", m)
	}
	a2, _ := dialStatus(t, srv, qp("r", "a-2", "s3nha"), nil)
	if m := readMsg(t, b); m.Type != models.TypeUserJoined || m.Sender != "a-2" {
		t.Fatalf("b expected user-joined a-2, got %+v", m)
	}
	if m := readMsg(t, a2); m.Sender != "b" {
		t.Fatalf("a-2 expected the state sync about b, got %+v", m)
	}
}

func TestPasswordBruteForceIsThrottled(t *testing.T) {
	failures := limit.NewIPRate(0.001, 2) // 2 wrong guesses, then practically none
	h := newPasswordHub()
	srv := newLimitedServer(t, h, nil, Limits{PasswordFailures: failures})
	dialStatus(t, srv, qp("r", "owner", "s3nha"), nil)
	waitClients(t, h, 1)

	for i := 0; i < 2; i++ {
		c, _ := dialStatus(t, srv, qp("r", "x", "errada"), nil)
		expectClose(t, c, models.CloseWrongPassword)
	}
	// Blocked now: even the right password gets 503 before the upgrade (not
	// 4004), so the answer reveals nothing, and a real client simply retries
	// later with a growing backoff.
	for _, pw := range []string{"errada", "s3nha"} {
		if _, status := dialStatus(t, srv, qp("r", "y", pw), nil); status != http.StatusServiceUnavailable {
			t.Fatalf("password %q while blocked: want 503, got %d", pw, status)
		}
	}
	// Joins without a password are not affected.
	if c, _ := dialStatus(t, srv, q("aberta", "z"), nil); c == nil {
		t.Fatal("open room join should still work")
	}
}

// Concurrent guesses from one IP: the token is taken before the check, so no
// more than the burst can be checked, however many arrive at once.
func TestConcurrentWrongPasswordsAreBounded(t *testing.T) {
	failures := limit.NewIPRate(0.001, 2)
	h := newPasswordHub()
	srv := newLimitedServer(t, h, nil, Limits{PasswordFailures: failures})
	dialStatus(t, srv, qp("r", "owner", "s3nha"), nil)
	waitClients(t, h, 1)

	const attempts = 6
	codes := make(chan int, attempts)
	var wg sync.WaitGroup
	for i := 0; i < attempts; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			u := "ws" + strings.TrimPrefix(srv.URL, "http") + "/ws?" + qp("r", fmt.Sprintf("x%d", i), "errada")
			c, resp, err := websocket.DefaultDialer.Dial(u, nil)
			if err != nil {
				if resp != nil {
					codes <- resp.StatusCode // blocked: 503 before the upgrade
					return
				}
				codes <- -1
				return
			}
			defer c.Close()
			_ = c.SetReadDeadline(time.Now().Add(2 * time.Second))
			_, _, err = c.ReadMessage()
			if ce, ok := err.(*websocket.CloseError); ok {
				codes <- ce.Code
				return
			}
			codes <- 0
		}(i)
	}
	wg.Wait()
	close(codes)

	got := map[int]int{}
	for code := range codes {
		got[code]++
	}
	if got[models.CloseWrongPassword] != 2 || got[http.StatusServiceUnavailable] != attempts-2 {
		t.Fatalf("want 2 checked (4004) and %d blocked (503), got %v", attempts-2, got)
	}
}

func TestRightPasswordDoesNotSpendFailures(t *testing.T) {
	failures := limit.NewIPRate(0.001, 1)
	h := newPasswordHub()
	srv := newLimitedServer(t, h, nil, Limits{PasswordFailures: failures})
	dialStatus(t, srv, qp("r", "owner", "s3nha"), nil)
	waitClients(t, h, 1)
	for _, id := range []string{"a", "b", "c", "d"} {
		c, _ := dialStatus(t, srv, qp("r", id, "s3nha"), nil)
		readMsg(t, c) // at least the sync about the owner: the join succeeded
	}
}

// syncBuffer lets the test read the log while handler goroutines write to it.
type syncBuffer struct {
	mu  sync.Mutex
	buf bytes.Buffer
}

func (s *syncBuffer) Write(p []byte) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.buf.Write(p)
}

func (s *syncBuffer) String() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.buf.String()
}

func TestPasswordNeverLogged(t *testing.T) {
	out := &syncBuffer{}
	log.SetOutput(out)
	t.Cleanup(func() { log.SetOutput(os.Stderr) })

	h := newPasswordHub()
	srv := newLimitedServer(t, h, nil, Limits{})
	a, _ := dialStatus(t, srv, qp("r", "a", "segredo-unico-1"), nil)
	waitClients(t, h, 1)
	// The handler logs the failure before sending the close frame, so once
	// the client sees 4004 the line is already written.
	c, _ := dialStatus(t, srv, qp("r", "x", "segredo-unico-2"), nil)
	expectClose(t, c, models.CloseWrongPassword)
	_ = a

	// The join line is written just after Join, so give it a moment.
	deadline := time.Now().Add(2 * time.Second)
	for !strings.Contains(out.String(), "protected=true") && time.Now().Before(deadline) {
		time.Sleep(5 * time.Millisecond)
	}

	logged := out.String()
	if strings.Contains(logged, "segredo-unico") {
		t.Fatalf("password leaked into the logs:\n%s", logged)
	}
	if !strings.Contains(logged, "wrong room password") || !strings.Contains(logged, "protected=true") {
		t.Fatalf("join and failure should be logged (without the password), got:\n%s", logged)
	}
}
