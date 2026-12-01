// server/internal/handler/websocket_test.go
package handler

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"

	"velt/server/internal/hub"
	"velt/server/internal/models"
)

func newServer(t *testing.T) (*httptest.Server, *hub.Hub) {
	t.Helper()
	h := hub.New()
	mux := http.NewServeMux()
	mux.Handle("/ws", NewWebSocket(h, nil))
	mux.HandleFunc("/health", Health(h))
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	return srv, h
}

func dial(t *testing.T, srv *httptest.Server, query string) *websocket.Conn {
	t.Helper()
	u := "ws" + strings.TrimPrefix(srv.URL, "http") + "/ws?" + query
	c, _, err := websocket.DefaultDialer.Dial(u, nil)
	if err != nil {
		t.Fatalf("dial %s: %v", query, err)
	}
	t.Cleanup(func() { c.Close() })
	return c
}

func q(room, user string) string {
	v := url.Values{"room": {room}, "userId": {user}, "nickname": {"n-" + user}}
	return v.Encode()
}

func readMsg(t *testing.T, c *websocket.Conn) models.Message {
	t.Helper()
	_ = c.SetReadDeadline(time.Now().Add(2 * time.Second))
	var m models.Message
	if err := c.ReadJSON(&m); err != nil {
		t.Fatalf("read: %v", err)
	}
	return m
}

func expectClose(t *testing.T, c *websocket.Conn, code int) {
	t.Helper()
	_ = c.SetReadDeadline(time.Now().Add(2 * time.Second))
	_, _, err := c.ReadMessage()
	ce, ok := err.(*websocket.CloseError)
	if !ok || ce.Code != code {
		t.Fatalf("want close code %d, got %v", code, err)
	}
}

func TestSignalingFlow(t *testing.T) {
	srv, _ := newServer(t)
	a := dial(t, srv, q("r", "a"))
	b := dial(t, srv, q("r", "b"))

	if m := readMsg(t, a); m.Type != models.TypeUserJoined || m.Sender != "b" {
		t.Fatalf("a expected user-joined from b, got %+v", m)
	}
	// State sync: b learns about a (id and nickname) before anything else.
	m := readMsg(t, b)
	var joined models.UserJoinedPayload
	if err := json.Unmarshal(m.Payload, &joined); err != nil ||
		m.Type != models.TypeUserJoined || joined.UserID != "a" || joined.Nickname != "n-a" {
		t.Fatalf("b expected sync user-joined for a, got %+v (%v)", m, err)
	}

	offer := `{"type":"offer","room":"r","sender":"a","target":"b","payload":{"sdp":"v=0"}}`
	if err := a.WriteMessage(websocket.TextMessage, []byte(offer)); err != nil {
		t.Fatal(err)
	}
	m = readMsg(t, b)
	if m.Type != models.TypeOffer || m.Sender != "a" || m.Target != "b" {
		t.Fatalf("b expected offer from a, got %+v", m)
	}
	var p models.SDPPayload
	if err := json.Unmarshal(m.Payload, &p); err != nil || p.SDP != "v=0" {
		t.Fatalf("payload not preserved: %s (%v)", m.Payload, err)
	}

	b.Close()
	if m := readMsg(t, a); m.Type != models.TypeUserLeft || m.Sender != "b" {
		t.Fatalf("a expected user-left from b, got %+v", m)
	}
}

func TestRoomFullClosesWith4001(t *testing.T) {
	srv, _ := newServer(t)
	for i := 0; i < models.MaxRoomUsers; i++ {
		dial(t, srv, q("r", string(rune('a'+i))))
	}
	expectClose(t, dial(t, srv, q("r", "extra")), models.CloseRoomFull)
}

func TestDuplicateUserClosesWith4002(t *testing.T) {
	srv, _ := newServer(t)
	dial(t, srv, q("r", "a"))
	expectClose(t, dial(t, srv, q("r", "a")), models.CloseDuplicateUser)
}

func TestMissingParamsCloseWith4003(t *testing.T) {
	srv, _ := newServer(t)
	expectClose(t, dial(t, srv, "room=r&userId=a"), models.CloseInvalidProtocol)
}

func TestInvalidMessageClosesWith4003(t *testing.T) {
	srv, _ := newServer(t)
	a := dial(t, srv, q("r", "a"))
	bad := `{"type":"offer","room":"r","sender":"a"}` // offer without target
	if err := a.WriteMessage(websocket.TextMessage, []byte(bad)); err != nil {
		t.Fatal(err)
	}
	expectClose(t, a, models.CloseInvalidProtocol)
}

func TestUnknownTargetKeepsConnection(t *testing.T) {
	srv, _ := newServer(t)
	a := dial(t, srv, q("r", "a"))
	b := dial(t, srv, q("r", "b"))
	readMsg(t, a) // user-joined
	readMsg(t, b) // state sync (a announced to b)

	ghost := `{"type":"offer","room":"r","sender":"a","target":"ghost"}`
	if err := a.WriteMessage(websocket.TextMessage, []byte(ghost)); err != nil {
		t.Fatal(err)
	}
	chat := `{"type":"chat","room":"r","sender":"a","payload":{"message":"hi","timestamp":1}}`
	if err := a.WriteMessage(websocket.TextMessage, []byte(chat)); err != nil {
		t.Fatal(err)
	}
	if m := readMsg(t, b); m.Type != models.TypeChat {
		t.Fatalf("connection should survive unknown target, got %+v", m)
	}
}

func TestHealth(t *testing.T) {
	srv, _ := newServer(t)
	dial(t, srv, q("r", "a"))
	time.Sleep(50 * time.Millisecond)

	resp, err := http.Get(srv.URL + "/health")
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	var body struct {
		Status  string `json:"status"`
		Rooms   int    `json:"rooms"`
		Clients int    `json:"clients"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&body); err != nil {
		t.Fatal(err)
	}
	if resp.StatusCode != 200 || body.Status != "ok" || body.Rooms != 1 || body.Clients != 1 {
		t.Fatalf("unexpected health: %d %+v", resp.StatusCode, body)
	}
}
