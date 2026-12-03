// server/internal/handler/limits_test.go
package handler

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"

	"velt/server/internal/hub"
	"velt/server/internal/limit"
	"velt/server/internal/models"
	"velt/server/internal/turn"
)

func newLimitedServer(t *testing.T, h *hub.Hub, origins []string, l Limits) *httptest.Server {
	t.Helper()
	mux := http.NewServeMux()
	mux.Handle("/ws", NewWebSocket(h, origins, WithLimits(l)))
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	return srv
}

// dialStatus tries to connect and returns the HTTP status of a refused upgrade
// (0 when the upgrade succeeded).
func dialStatus(t *testing.T, srv *httptest.Server, query string, header http.Header) (*websocket.Conn, int) {
	t.Helper()
	u := "ws" + strings.TrimPrefix(srv.URL, "http") + "/ws?" + query
	c, resp, err := websocket.DefaultDialer.Dial(u, header)
	if err != nil {
		if resp == nil {
			t.Fatalf("dial %s: %v", query, err)
		}
		return nil, resp.StatusCode
	}
	t.Cleanup(func() { c.Close() })
	return c, 0
}

func TestConnectionLimitAnswers503(t *testing.T) {
	srv := newLimitedServer(t, hub.New(), nil, Limits{Conns: limit.NewConns(0, 1)})
	if _, status := dialStatus(t, srv, q("r", "a"), nil); status != 0 {
		t.Fatalf("first connection refused with %d", status)
	}
	if _, status := dialStatus(t, srv, q("r", "b"), nil); status != http.StatusServiceUnavailable {
		t.Fatalf("second connection from the same IP: want 503, got %d", status)
	}
}

func TestConnectionSlotIsReleased(t *testing.T) {
	conns := limit.NewConns(0, 1)
	srv := newLimitedServer(t, hub.New(), nil, Limits{Conns: conns})
	a, _ := dialStatus(t, srv, q("r", "a"), nil)
	a.Close()
	deadline := time.Now().Add(2 * time.Second)
	for conns.Open() != 0 {
		if time.Now().After(deadline) {
			t.Fatal("slot not released after the client left")
		}
		time.Sleep(10 * time.Millisecond)
	}
	if _, status := dialStatus(t, srv, q("r", "b"), nil); status != 0 {
		t.Fatalf("slot should be free again, got %d", status)
	}
}

func TestJoinRateAnswers429(t *testing.T) {
	srv := newLimitedServer(t, hub.New(), nil, Limits{JoinRate: limit.NewIPRate(0.001, 1)})
	dialStatus(t, srv, q("r", "a"), nil)
	if _, status := dialStatus(t, srv, q("r", "b"), nil); status != http.StatusTooManyRequests {
		t.Fatalf("want 429, got %d", status)
	}
}

// A temporary refusal is answered before the upgrade (protocol.md, "Limites
// operacionais"): a browser then never sees onopen and keeps its backoff.
func TestTooManyRoomsAnswers503BeforeUpgrade(t *testing.T) {
	h := hub.New(hub.WithMaxRooms(1))
	srv := newLimitedServer(t, h, nil, Limits{})
	dialStatus(t, srv, q("r1", "a"), nil)
	if _, status := dialStatus(t, srv, q("r2", "b"), nil); status != http.StatusServiceUnavailable {
		t.Fatalf("want 503 before the upgrade, got %d", status)
	}
	if rooms, clients := h.Stats(); rooms != 1 || clients != 1 {
		t.Fatalf("refused join changed the hub: rooms=%d clients=%d", rooms, clients)
	}
}

func TestOriginAllowList(t *testing.T) {
	srv := newLimitedServer(t, hub.New(), []string{"https://velt.example.com", "tauri://localhost"}, Limits{})
	ok := http.Header{"Origin": {"tauri://localhost"}}
	if _, status := dialStatus(t, srv, q("r", "a"), ok); status != 0 {
		t.Fatalf("Tauri origin refused with %d", status)
	}
	bad := http.Header{"Origin": {"https://evil.example.com"}}
	if _, status := dialStatus(t, srv, q("r", "b"), bad); status != http.StatusForbidden {
		t.Fatalf("unknown origin: want 403, got %d", status)
	}
}

func TestChatRateDropsExcess(t *testing.T) {
	srv := newLimitedServer(t, hub.New(), nil, Limits{ChatRate: 0.001, ChatBurst: 1})
	a, _ := dialStatus(t, srv, q("r", "a"), nil)
	b, _ := dialStatus(t, srv, q("r", "b"), nil)
	readMsg(t, a) // user-joined (b)
	readMsg(t, b) // state sync (a)

	chat := `{"type":"chat","room":"r","sender":"a","payload":{"message":"%s","timestamp":1}}`
	for _, text := range []string{"first", "second"} {
		if err := a.WriteMessage(websocket.TextMessage, []byte(strings.Replace(chat, "%s", text, 1))); err != nil {
			t.Fatal(err)
		}
	}
	m := readMsg(t, b)
	var p models.ChatPayload
	if err := json.Unmarshal(m.Payload, &p); err != nil || p.Message != "first" {
		t.Fatalf("want first chat, got %+v (%v)", m, err)
	}
	// The second chat was dropped; the connection stays open and other
	// messages still flow.
	offer := `{"type":"offer","room":"r","sender":"a","target":"b","payload":{"sdp":"v=0"}}`
	if err := a.WriteMessage(websocket.TextMessage, []byte(offer)); err != nil {
		t.Fatal(err)
	}
	if m := readMsg(t, b); m.Type != models.TypeOffer {
		t.Fatalf("second chat should be dropped, got %+v", m)
	}
}

func TestICEServersEndpoint(t *testing.T) {
	cfg := turn.Config{
		STUNURLs: []string{"stun:stun.example.com:3478"},
		TURNURLs: []string{"turn:turn.example.com:3478"},
		Secret:   "0123456789abcdef",
		TTL:      time.Hour,
	}
	h := ICEServers(cfg, NewOriginPolicy([]string{"http://tauri.localhost"}), nil, false)

	req := httptest.NewRequest(http.MethodGet, "/ice-servers", nil)
	req.Header.Set("Origin", "http://tauri.localhost")
	rec := httptest.NewRecorder()
	h(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d", rec.Code)
	}
	if got := rec.Header().Get("Access-Control-Allow-Origin"); got != "http://tauri.localhost" {
		t.Fatalf("CORS header = %q", got)
	}
	if got := rec.Header().Get("Cache-Control"); got != "no-store" {
		t.Fatalf("Cache-Control = %q", got)
	}
	var body turn.Response
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if body.TTL != 3600 || len(body.ICEServers) != 2 || body.ICEServers[1].Credential == "" {
		t.Fatalf("unexpected body: %+v", body)
	}

	req = httptest.NewRequest(http.MethodGet, "/ice-servers", nil)
	req.Header.Set("Origin", "https://evil.example.com")
	rec = httptest.NewRecorder()
	h(rec, req)
	if rec.Code != http.StatusForbidden || rec.Header().Get("Access-Control-Allow-Origin") != "" {
		t.Fatalf("foreign origin: want 403 without CORS, got %d", rec.Code)
	}

	req = httptest.NewRequest(http.MethodPost, "/ice-servers", nil)
	rec = httptest.NewRecorder()
	h(rec, req)
	if rec.Code != http.StatusMethodNotAllowed {
		t.Fatalf("POST: want 405, got %d", rec.Code)
	}
}
