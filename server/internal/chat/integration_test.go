// server/internal/chat/integration_test.go
//
// End-to-end tests of the text chat against a real PostgreSQL: REST (permission,
// validation, cursor pagination) and /ws/chat (subscription, new_message,
// typing). Skipped unless VELT_TEST_DATABASE_URL is set, for example:
//
//	docker compose up -d postgres
//	$env:VELT_TEST_DATABASE_URL="postgres://velt:velt_dev_password@localhost:5432/velt?sslmode=disable"
//	go test ./internal/chat
//
// Every test creates accounts with random names, so reruns never collide and
// nothing is deleted.
package chat_test

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"
	"gorm.io/gorm"

	"velt/server/internal/api"
	"velt/server/internal/auth"
	"velt/server/internal/chat"
	"velt/server/internal/database"
	"velt/server/internal/limit"
)

func init() { auth.SetBcryptCost(4) }

type env struct {
	srv *httptest.Server
	db  *gorm.DB
	hub *chat.Hub
}

func newEnv(t *testing.T, messageRate *limit.IPRate) *env {
	t.Helper()
	dsn := os.Getenv("VELT_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("VELT_TEST_DATABASE_URL not set")
	}
	ctx := context.Background()
	db, err := database.Open(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	if err := database.Migrate(ctx, db); err != nil {
		t.Fatal(err)
	}
	tokens := auth.NewTokens("0123456789abcdef0123456789abcdef", time.Hour)
	hub := chat.New()

	mux := http.NewServeMux()
	mux.Handle("/api/", api.New(api.Options{DB: db, Tokens: tokens, Chat: hub, MessageRate: messageRate}))
	mux.Handle("/ws/chat", chat.NewWebSocket(chat.WSOptions{
		Hub: hub, Store: chat.NewStore(db), Tokens: tokens,
		FrameRate: 100, FrameBurst: 100, TypingRate: 100, TypingBurst: 100,
	}))
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	return &env{srv: srv, db: db, hub: hub}
}

func suffix() string {
	b := make([]byte, 5)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

func (e *env) do(t *testing.T, method, path, token string, body any) (int, map[string]any) {
	t.Helper()
	var reader io.Reader
	if body != nil {
		raw, _ := json.Marshal(body)
		reader = bytes.NewReader(raw)
	}
	req, _ := http.NewRequest(method, e.srv.URL+path, reader)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	var out map[string]any
	_ = json.NewDecoder(resp.Body).Decode(&out)
	return resp.StatusCode, out
}

type account struct{ token, id, name string }

func (e *env) register(t *testing.T, prefix string) account {
	t.Helper()
	name := prefix + "_" + suffix()
	status, out := e.do(t, "POST", "/api/auth/register", "", map[string]string{
		"username": name, "email": name + "@example.com", "password": "senha-forte-1",
	})
	if status != http.StatusCreated {
		t.Fatalf("register %s: %d %v", name, status, out)
	}
	return account{token: out["token"].(string), id: out["user"].(map[string]any)["id"].(string), name: name}
}

// room is a server owned by owner with one text and one voice channel.
type room struct{ serverID, textID, voiceID string }

func (e *env) newRoom(t *testing.T, owner account) room {
	t.Helper()
	status, out := e.do(t, "POST", "/api/servers", owner.token, map[string]string{"name": "chat-" + suffix()})
	if status != http.StatusCreated {
		t.Fatalf("create server: %d %v", status, out)
	}
	server := out["server"].(map[string]any)
	r := room{serverID: server["id"].(string)}
	for _, c := range server["channels"].([]any) {
		ch := c.(map[string]any)
		if ch["type"] == "text" {
			r.textID = ch["id"].(string)
		} else {
			r.voiceID = ch["id"].(string)
		}
	}
	return r
}

func (e *env) addMember(t *testing.T, r room, member account) {
	t.Helper()
	err := e.db.Exec(`INSERT INTO server_members (server_id, user_id, role) VALUES (?, ?, 'member')`,
		r.serverID, member.id).Error
	if err != nil {
		t.Fatal(err)
	}
}

var createdAtShape = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$`)

func TestPostMessageReturnsTheSavedMessageWithItsAuthor(t *testing.T) {
	e := newEnv(t, nil)
	ana := e.register(t, "ana")
	r := e.newRoom(t, ana)

	status, out := e.do(t, "POST", "/api/channels/"+r.textID+"/messages", ana.token, map[string]string{"content": "  **oi** \n"})
	if status != http.StatusCreated {
		t.Fatalf("status %d %v", status, out)
	}
	m := out["message"].(map[string]any)
	if m["content"] != "**oi**" || m["channelId"] != r.textID || m["userId"] != ana.id {
		t.Fatalf("unexpected message: %v", m)
	}
	if !createdAtShape.MatchString(m["createdAt"].(string)) {
		t.Fatalf("createdAt %q does not have a fixed 6-digit UTC format", m["createdAt"])
	}
	author := m["author"].(map[string]any)
	if author["id"] != ana.id || author["username"] != ana.name {
		t.Fatalf("author: %v", author)
	}
	if _, ok := m["id"].(string); !ok {
		t.Fatalf("no id: %v", m)
	}
}

func TestPostMessagePermissionsAndValidation(t *testing.T) {
	e := newEnv(t, nil)
	ana, stranger := e.register(t, "ana"), e.register(t, "eva")
	r := e.newRoom(t, ana)
	post := func(token, channel string, body any) int {
		status, _ := e.do(t, "POST", "/api/channels/"+channel+"/messages", token, body)
		return status
	}
	ok := map[string]string{"content": "oi"}

	for name, tc := range map[string]struct {
		token, channel string
		body           any
		want           int
	}{
		"no token":             {"", r.textID, ok, http.StatusUnauthorized},
		"not a member":         {stranger.token, r.textID, ok, http.StatusNotFound},
		"unknown channel":      {ana.token, "00000000-0000-4000-8000-000000000000", ok, http.StatusNotFound},
		"malformed channel id": {ana.token, "nope", ok, http.StatusNotFound},
		"voice channel":        {ana.token, r.voiceID, ok, http.StatusCreated}, // call chat (T7)
		"voice, not member":    {stranger.token, r.voiceID, ok, http.StatusNotFound},
		"empty":                {ana.token, r.textID, map[string]string{"content": ""}, http.StatusBadRequest},
		"only whitespace":      {ana.token, r.textID, map[string]string{"content": " \n "}, http.StatusBadRequest},
		"NUL":                  {ana.token, r.textID, map[string]string{"content": "a\x00b"}, http.StatusBadRequest},
		"too long":             {ana.token, r.textID, map[string]string{"content": strings.Repeat("a", chat.MaxContentLength+1)}, http.StatusBadRequest},
		"wrong JSON type":      {ana.token, r.textID, "texto solto", http.StatusBadRequest},
	} {
		got := post(tc.token, tc.channel, tc.body)
		if got != tc.want {
			t.Errorf("%s: status %d, want %d", name, got, tc.want)
		}
	}
	// 2000 emoji (8000 bytes) is within the limit.
	if got := post(ana.token, r.textID, map[string]string{"content": strings.Repeat("😀", chat.MaxContentLength)}); got != http.StatusCreated {
		t.Errorf("2000 emoji: status %d, want 201", got)
	}
	// Upper-case ids work and belong to the same channel.
	if got := post(ana.token, strings.ToUpper(r.textID), ok); got != http.StatusCreated {
		t.Errorf("upper-case channel id: status %d, want 201", got)
	}
}

func TestListMessagesPagesBackwardsWithoutGapsOrRepeats(t *testing.T) {
	e := newEnv(t, nil)
	ana, stranger := e.register(t, "ana"), e.register(t, "eva")
	r := e.newRoom(t, ana)
	path := "/api/channels/" + r.textID + "/messages"

	status, out := e.do(t, "GET", path, ana.token, nil)
	if status != http.StatusOK || len(out["messages"].([]any)) != 0 || out["nextCursor"] != nil {
		t.Fatalf("empty channel: %d %v", status, out)
	}

	const total = 7
	for i := 0; i < total; i++ {
		if status, out := e.do(t, "POST", path, ana.token, map[string]string{"content": fmt.Sprintf("m%d", i)}); status != http.StatusCreated {
			t.Fatalf("post %d: %d %v", i, status, out)
		}
	}

	// Walk from the newest page to the oldest, 3 at a time.
	var seen []string // oldest first, built by prepending pages
	cursor, pages := "", 0
	for {
		url := path + "?limit=3"
		if cursor != "" {
			url += "&before=" + cursor
		}
		status, out := e.do(t, "GET", url, ana.token, nil)
		if status != http.StatusOK {
			t.Fatalf("page %d: %d %v", pages, status, out)
		}
		var page []string
		for _, m := range out["messages"].([]any) {
			page = append(page, m.(map[string]any)["content"].(string))
		}
		seen = append(page, seen...)
		pages++
		next, _ := out["nextCursor"].(string)
		if next == "" {
			break
		}
		if len(page) != 3 {
			t.Fatalf("a page with a next cursor must be full, got %d", len(page))
		}
		cursor = next
		if pages > 10 {
			t.Fatal("pagination does not end")
		}
	}
	if pages != 3 {
		t.Errorf("pages = %d, want 3 (3+3+1)", pages)
	}
	for i, content := range seen {
		if want := fmt.Sprintf("m%d", i); content != want {
			t.Fatalf("history[%d] = %q, want %q (full: %v)", i, content, want, seen)
		}
	}
	if len(seen) != total {
		t.Fatalf("got %d messages, want %d", len(seen), total)
	}

	// A message that arrives between two page loads must not shift the cursor.
	_, first := e.do(t, "GET", path+"?limit=3", ana.token, nil)
	e.do(t, "POST", path, ana.token, map[string]string{"content": "late"})
	_, second := e.do(t, "GET", path+"?limit=3&before="+first["nextCursor"].(string), ana.token, nil)
	for _, m := range second["messages"].([]any) {
		if c := m.(map[string]any)["content"]; c == "late" || c == "m4" || c == "m5" || c == "m6" {
			t.Fatalf("second page repeated or leaked %v", c)
		}
	}

	// Errors.
	for name, tc := range map[string]struct {
		token, query string
		want         int
	}{
		"not a member":    {stranger.token, "", http.StatusNotFound},
		"no token":        {"", "", http.StatusUnauthorized},
		"bad cursor":      {ana.token, "?before=garbage", http.StatusBadRequest},
		"limit zero":      {ana.token, "?limit=0", http.StatusBadRequest},
		"limit text":      {ana.token, "?limit=abc", http.StatusBadRequest},
		"limit too large": {ana.token, "?limit=100000", http.StatusOK}, // clamped, not an error
	} {
		if status, _ := e.do(t, "GET", path+tc.query, tc.token, nil); status != tc.want {
			t.Errorf("%s: status %d, want %d", name, status, tc.want)
		}
	}
	// A voice channel has a chat too: the call's chat panel (T7).
	if status, _ := e.do(t, "GET", "/api/channels/"+r.voiceID+"/messages", ana.token, nil); status != http.StatusOK {
		t.Errorf("voice channel history: status %d, want 200", status)
	}
}

func TestMessagePostingIsRateLimitedPerAccount(t *testing.T) {
	e := newEnv(t, limit.NewIPRate(0.001, 2)) // burst of 2, practically no refill
	ana, bia := e.register(t, "ana"), e.register(t, "bia")
	r := e.newRoom(t, ana)
	e.addMember(t, r, bia)
	path := "/api/channels/" + r.textID + "/messages"

	for i := 0; i < 2; i++ {
		if status, _ := e.do(t, "POST", path, ana.token, map[string]string{"content": "x"}); status != http.StatusCreated {
			t.Fatalf("within the burst: %d", status)
		}
	}
	if status, _ := e.do(t, "POST", path, ana.token, map[string]string{"content": "x"}); status != http.StatusTooManyRequests {
		t.Fatalf("over the burst: %d, want 429", status)
	}
	// The budget belongs to the account, not to the IP: bia is unaffected.
	if status, _ := e.do(t, "POST", path, bia.token, map[string]string{"content": "x"}); status != http.StatusCreated {
		t.Fatalf("another account was throttled: %d", status)
	}
}

// ---- WebSocket ----

// wsConn reads in a goroutine: with gorilla, a read that times out leaves the
// connection unusable, so "wait a bit and see nothing arrives" cannot be done
// with a read deadline on the connection itself.
type wsConn struct {
	t      *testing.T
	conn   *websocket.Conn
	events chan map[string]any
}

func (e *env) dialRaw(t *testing.T, token string) *websocket.Conn {
	t.Helper()
	url := "ws" + strings.TrimPrefix(e.srv.URL, "http") + "/ws/chat?token=" + token
	conn, _, err := websocket.DefaultDialer.Dial(url, nil)
	if err != nil {
		t.Fatalf("dial: %v", err)
	}
	t.Cleanup(func() { conn.Close() })
	return conn
}

func (e *env) dial(t *testing.T, token string) *wsConn {
	t.Helper()
	conn := e.dialRaw(t, token)
	w := &wsConn{t: t, conn: conn, events: make(chan map[string]any, 64)}
	go func() {
		defer close(w.events)
		for {
			_, data, err := conn.ReadMessage()
			if err != nil {
				return
			}
			var ev map[string]any
			if json.Unmarshal(data, &ev) == nil {
				w.events <- ev
			}
		}
	}()
	return w
}

func (w *wsConn) send(v any) {
	w.t.Helper()
	if err := w.conn.WriteJSON(v); err != nil {
		w.t.Fatal(err)
	}
}

func (w *wsConn) next(within time.Duration) (map[string]any, bool) {
	select {
	case ev, ok := <-w.events:
		return ev, ok
	case <-time.After(within):
		return nil, false
	}
}
func (w *wsConn) expect(typ string) map[string]any {
	w.t.Helper()
	ev, ok := w.next(3 * time.Second)
	if !ok {
		w.t.Fatalf("timed out waiting for %q", typ)
	}
	if ev["type"] != typ {
		w.t.Fatalf("got %v, want type %q", ev, typ)
	}
	return ev
}

func (w *wsConn) expectSilence() {
	w.t.Helper()
	if ev, ok := w.next(300 * time.Millisecond); ok {
		w.t.Fatalf("unexpected event: %v", ev)
	}
}

func (w *wsConn) subscribe(channelID string) {
	w.t.Helper()
	w.send(map[string]string{"type": "subscribe", "channelId": channelID})
	w.expect("subscribed")
}

func TestNewMessageReachesEverySubscriberInRealTime(t *testing.T) {
	e := newEnv(t, nil)
	ana, bia, caio := e.register(t, "ana"), e.register(t, "bia"), e.register(t, "caio")
	r := e.newRoom(t, ana)
	e.addMember(t, r, bia)
	e.addMember(t, r, caio)

	wsAna, wsBia, wsCaio := e.dial(t, ana.token), e.dial(t, bia.token), e.dial(t, caio.token)
	wsAna.subscribe(r.textID)
	wsBia.subscribe(strings.ToUpper(r.textID)) // case must not matter
	// caio is a member but follows nothing.

	status, out := e.do(t, "POST", "/api/channels/"+r.textID+"/messages", ana.token, map[string]string{"content": "ao vivo"})
	if status != http.StatusCreated {
		t.Fatalf("post: %d %v", status, out)
	}
	posted := out["message"].(map[string]any)

	for name, ws := range map[string]*wsConn{"sender": wsAna, "other member": wsBia} {
		ev := ws.expect("new_message")
		got := ev["message"].(map[string]any)
		if ev["channelId"] != r.textID || got["id"] != posted["id"] || got["content"] != "ao vivo" {
			t.Fatalf("%s got %v, posted %v", name, ev, posted)
		}
		if got["author"].(map[string]any)["username"] != ana.name {
			t.Fatalf("%s: wrong author %v", name, got["author"])
		}
	}
	wsCaio.expectSilence()
}

func TestSubscribeIsCheckedAgainstMembership(t *testing.T) {
	e := newEnv(t, nil)
	ana, stranger := e.register(t, "ana"), e.register(t, "eva")
	r := e.newRoom(t, ana)
	wsStranger := e.dial(t, stranger.token)

	for name, tc := range map[string]struct{ id, code string }{
		"not a member":    {r.textID, "not_found"},
		"unknown channel": {"00000000-0000-4000-8000-000000000000", "not_found"},
		"malformed":       {"nope", "invalid"},
		"voice channel of a server they are not in": {r.voiceID, "not_found"},
	} {
		wsStranger.send(map[string]string{"type": "subscribe", "channelId": tc.id})
		ev := wsStranger.expect("error")
		if ev["code"] != tc.code {
			t.Errorf("%s: code %v, want %s", name, ev["code"], tc.code)
		}
	}

	// And nothing leaks to them afterwards.
	e.do(t, "POST", "/api/channels/"+r.textID+"/messages", ana.token, map[string]string{"content": "segredo"})
	wsStranger.expectSilence()

	// The voice channel of the stranger's own server has a chat (the call's
	// chat panel, T7): subscribing works.
	own := e.newRoom(t, stranger)
	wsStranger.send(map[string]string{"type": "subscribe", "channelId": own.voiceID})
	if ev := wsStranger.expect("subscribed"); ev["channelId"] != own.voiceID {
		t.Errorf("own voice channel: %v", ev)
	}
}

// T7: the call chat is a voice channel's persisted chat. A message posted there
// is in the history for whoever comes later and reaches live subscribers.
func TestVoiceChannelChatPersistsAndIsLive(t *testing.T) {
	e := newEnv(t, nil)
	ana, bia := e.register(t, "ana"), e.register(t, "bia")
	r := e.newRoom(t, ana)
	e.addMember(t, r, bia)
	wsBia := e.dial(t, bia.token)
	wsBia.send(map[string]string{"type": "subscribe", "channelId": r.voiceID})
	wsBia.expect("subscribed")

	if status, _ := e.do(t, "POST", "/api/channels/"+r.voiceID+"/messages", ana.token, map[string]string{"content": "oi da chamada"}); status != http.StatusCreated {
		t.Fatalf("post: %d", status)
	}
	if ev := wsBia.expect("new_message"); ev["channelId"] != r.voiceID {
		t.Fatalf("live event: %v", ev)
	}

	status, out := e.do(t, "GET", "/api/channels/"+r.voiceID+"/messages", bia.token, nil)
	if status != http.StatusOK {
		t.Fatalf("history: %d", status)
	}
	msgs := out["messages"].([]any)
	if len(msgs) != 1 || msgs[0].(map[string]any)["content"] != "oi da chamada" {
		t.Fatalf("history: %v", msgs)
	}
	// The text channel's history is separate.
	_, out = e.do(t, "GET", "/api/channels/"+r.textID+"/messages", bia.token, nil)
	if n := len(out["messages"].([]any)); n != 0 {
		t.Fatalf("text channel got the call message: %d", n)
	}
}

func TestTypingGoesToOthersOnlyAndOnlyForSubscribedChannels(t *testing.T) {
	e := newEnv(t, nil)
	ana, bia := e.register(t, "ana"), e.register(t, "bia")
	r := e.newRoom(t, ana)
	e.addMember(t, r, bia)
	wsAna, wsBia := e.dial(t, ana.token), e.dial(t, bia.token)
	wsAna.subscribe(r.textID)
	wsBia.subscribe(r.textID)

	wsBia.send(map[string]string{"type": "typing", "channelId": r.textID})
	ev := wsAna.expect("typing")
	if ev["userId"] != bia.id || ev["username"] != bia.name || ev["channelId"] != r.textID {
		t.Fatalf("typing event: %v", ev)
	}
	wsBia.expectSilence() // never echoed to its origin

	// After unsubscribing, typing in that channel is ignored.
	wsBia.send(map[string]string{"type": "unsubscribe", "channelId": r.textID})
	time.Sleep(100 * time.Millisecond)
	wsBia.send(map[string]string{"type": "typing", "channelId": r.textID})
	wsAna.expectSilence()
	// ...and bia no longer receives messages.
	e.do(t, "POST", "/api/channels/"+r.textID+"/messages", ana.token, map[string]string{"content": "x"})
	wsAna.expect("new_message")
	wsBia.expectSilence()
}

func TestWebSocketRejectsBadTokensAndBadFrames(t *testing.T) {
	e := newEnv(t, nil)

	// No token: upgrade, then close with 4005 (same convention as /ws).
	url := "ws" + strings.TrimPrefix(e.srv.URL, "http") + "/ws/chat"
	conn, _, err := websocket.DefaultDialer.Dial(url, nil)
	if err != nil {
		t.Fatal(err)
	}
	_ = conn.SetReadDeadline(time.Now().Add(3 * time.Second))
	_, _, err = conn.ReadMessage()
	if ce, ok := err.(*websocket.CloseError); !ok || ce.Code != 4005 {
		t.Fatalf("no token: err = %v, want close 4005", err)
	}
	conn.Close()

	ana := e.register(t, "ana")
	for name, frame := range map[string][]byte{
		"not JSON":     []byte("hello"),
		"unknown type": []byte(`{"type":"explode"}`),
	} {
		conn := e.dialRaw(t, ana.token)
		if err := conn.WriteMessage(websocket.TextMessage, frame); err != nil {
			t.Fatal(err)
		}
		_ = conn.SetReadDeadline(time.Now().Add(3 * time.Second))
		_, _, err := conn.ReadMessage()
		if ce, ok := err.(*websocket.CloseError); !ok || ce.Code != 4003 {
			t.Errorf("%s: err = %v, want close 4003", name, err)
		}
	}
}

func TestDisconnectedClientsAreForgotten(t *testing.T) {
	e := newEnv(t, nil)
	ana := e.register(t, "ana")
	r := e.newRoom(t, ana)
	ws := e.dial(t, ana.token)
	ws.subscribe(r.textID)
	if _, subs := e.hub.Stats(); subs != 1 {
		t.Fatalf("subscriptions = %d, want 1", subs)
	}
	ws.conn.Close()
	deadline := time.Now().Add(3 * time.Second)
	for {
		if _, subs := e.hub.Stats(); subs == 0 {
			return
		}
		if time.Now().After(deadline) {
			t.Fatal("subscription outlived its connection")
		}
		time.Sleep(20 * time.Millisecond)
	}
}
