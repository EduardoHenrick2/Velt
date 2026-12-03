// server/internal/handler/websocket.go
package handler

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/gorilla/websocket"

	"velt/server/internal/auth"
	"velt/server/internal/hub"
	"velt/server/internal/limit"
	"velt/server/internal/models"
)

// WebSocket serves /ws. Contract: docs/protocol.md ("Connection Handshake").
type WebSocket struct {
	hub      *hub.Hub
	upgrader websocket.Upgrader
	limits   Limits
	tokens   *auth.Tokens  // nil = anonymous mode (no accounts)
	voice    VoiceChannels // nil = rooms are not labeled (no voice_state)
}

// Limits are the abuse limits applied by the handler (protocol.md, "Limites
// operacionais"). The zero value applies none.
type Limits struct {
	// Conns caps open connections, in total and per client IP.
	Conns *limit.Conns
	// JoinRate caps new connection attempts per client IP.
	JoinRate *limit.IPRate
	// TrustProxy reads the client IP from X-Forwarded-For (only behind our proxy).
	TrustProxy bool
	// PasswordFailures counts wrong room passwords per client IP. Only failures
	// spend tokens; with none left, joins carrying a password get 1013.
	PasswordFailures *limit.IPRate

	// Per-connection message rates (messages per second, burst). 0 = unlimited.
	MessageRate  float64
	MessageBurst int
	ChatRate     float64
	ChatBurst    int
}

// Option configures the handler.
type Option func(*WebSocket)

// WithLimits applies abuse limits.
func WithLimits(l Limits) Option {
	return func(s *WebSocket) { s.limits = l }
}

// WithTokens turns on account authentication: every connection must carry a
// valid JWT (query parameter "token" or "Authorization: Bearer"), and the room
// identity comes from the token, not from the URL. Without it the handler keeps
// the anonymous behavior (protocol.md, "Autenticação").
func WithTokens(t *auth.Tokens) Option {
	return func(s *WebSocket) { s.tokens = t }
}

// NewWebSocket creates the handler. allowedOrigins is a list of exact Origin
// values; if empty, any origin is accepted (development only).
func NewWebSocket(h *hub.Hub, allowedOrigins []string, opts ...Option) *WebSocket {
	origins := NewOriginPolicy(allowedOrigins)
	s := &WebSocket{
		hub: h,
		upgrader: websocket.Upgrader{
			ReadBufferSize:  4096,
			WriteBufferSize: 4096,
			CheckOrigin: func(r *http.Request) bool {
				return origins.Allows(r.Header.Get("Origin"))
			},
		},
	}
	for _, opt := range opts {
		opt(s)
	}
	return s
}

// ServeHTTP decides the room entry, upgrades the connection and runs the read
// and write loops until the client disconnects.
//
// Temporary refusals (capacity limits, rate limits, a busy or failing join)
// are answered with plain HTTP before the upgrade (429 or 503 + Retry-After).
// A browser sees a failed handshake (close 1006, no onopen), so its backoff
// keeps growing. Closing after the upgrade with 1013/1011 instead made onopen
// fire, which reset the client's backoff and produced a 1 s reconnect loop.
//
// Final refusals (4001-4005) still upgrade and close with the code, because
// that is the only way a browser can read why it was refused.
func (s *WebSocket) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	ip := limit.ClientIP(r, s.limits.TrustProxy)
	if ok, wait := s.limits.JoinRate.AllowAt(ip, time.Now()); !ok {
		limit.TooManyRequests(w, wait, "too many connection attempts")
		return
	}
	if s.limits.Conns != nil {
		if !s.limits.Conns.Acquire(ip) {
			http.Error(w, "server busy", http.StatusServiceUnavailable)
			return
		}
		defer s.limits.Conns.Release(ip)
	}

	// The join below happens before the upgrade, so a request that could never
	// be upgraded must be refused first: it must not show up in a room.
	if !websocket.IsWebSocketUpgrade(r) {
		http.Error(w, "websocket upgrade required", http.StatusBadRequest)
		return
	}
	if !s.upgrader.CheckOrigin(r) {
		http.Error(w, "origin not allowed", http.StatusForbidden)
		return
	}

	// Token first: without a valid one nothing else about the request is trusted.
	var account *auth.Claims
	if s.tokens != nil {
		claims, err := s.authenticate(r)
		if err != nil {
			s.refuse(w, r, models.CloseUnauthorized, "unauthorized")
			return
		}
		account = &claims
	}

	room, userID, nickname, password, ok := parseQuery(r, account)
	if !ok {
		s.refuse(w, r, models.CloseInvalidProtocol, "invalid connection parameters")
		return
	}

	client := hub.NewClient(room, userID, nickname)
	// The id is the account id: a newer connection of the same account takes
	// the seat instead of failing with 4002 (reconnects, second device).
	client.Replace = account != nil
	if account != nil {
		client.SessionID = account.SessionID
	}
	// Voice channel of a server: only its members get in (before the password
	// and before the upgrade, so a refusal reveals nothing and is never seen
	// by the room). The scope labels the room for voice_state.
	accountID := ""
	if account != nil {
		accountID = account.UserID
	}
	scope, err := s.checkRoom(room, accountID)
	switch {
	case errors.Is(err, errNotMember):
		http.Error(w, "sala não encontrada", http.StatusNotFound)
		return
	case err != nil:
		refuseTemporarily(w, busyRetryAfter)
		return
	}
	client.Scope = scope
	// admit applies the password brute-force limit. Its refusal is temporary:
	// a legitimate client retries with backoff and gets in once a token is back.
	err = s.admit(ip, room, userID, password, func(ctx context.Context) error {
		return s.hub.JoinWithPassword(ctx, client, password)
	})
	if err != nil {
		if retryAfter, temporary := entryRetryAfter(err); temporary {
			if !isKnownEntryError(err) {
				log.Printf("join error room=%q user=%q: %v", room, userID, err)
			}
			refuseTemporarily(w, retryAfter)
			return
		}
		code, reason := entryCloseCode(err)
		s.refuse(w, r, code, reason)
		return
	}

	conn, err := s.upgrader.Upgrade(w, r, nil)
	if err != nil {
		// Upgrade already replied with an HTTP error. The client was seated
		// already: take it out, which tells the room it left.
		s.hub.Leave(client)
		return
	}
	log.Printf("join room=%q user=%q protected=%t account=%t", room, userID, password != "", account != nil)

	writerDone := make(chan struct{})
	go func() {
		defer close(writerDone)
		s.writePump(conn, client)
	}()

	s.readPump(conn, client, ip)

	// Leave closes client.Send, which ends writePump; wait so nothing leaks.
	s.hub.Leave(client)
	<-writerDone
	// client.Room is the last room: the read loop that rewrites it has returned.
	log.Printf("leave room=%q user=%q dropped=%d", client.Room, userID, client.Dropped())
}

// errPasswordBudget: the client IP used up its wrong-password budget. Joins that
// carry a password are refused before any check, so the answer says nothing
// about the password.
var errPasswordBudget = errors.New("password attempts blocked")

// admit runs one room entry (a join at connection time or a channel_switch)
// under the brute-force limit. Every attempt with a password takes a token up
// front, so concurrent guesses from one IP cannot all slip through; the token
// is refunded unless the password turns out wrong. With no token left the
// entry is refused with errPasswordBudget before any check. The password is
// never logged, only that it did not match.
func (s *WebSocket) admit(ip, room, userID, password string, enter func(ctx context.Context) error) error {
	reserved := false
	if password != "" {
		if !s.limits.PasswordFailures.Allow(ip, time.Now()) {
			log.Printf("password attempts blocked room=%q user=%q", room, userID)
			return errPasswordBudget
		}
		reserved = true
	}
	// Own context: admit also runs for channel_switch, after the upgrade
	// (hijack), when r.Context() no longer follows the connection.
	ctx, cancel := context.WithTimeout(context.Background(), passwordCheckTimeout)
	err := enter(ctx)
	cancel()
	wrongPassword := errors.Is(err, hub.ErrWrongPassword)
	switch {
	case reserved && !wrongPassword:
		s.limits.PasswordFailures.Refund(ip) // success, or refused for another reason
	case !reserved && wrongPassword:
		s.limits.PasswordFailures.Allow(ip, time.Now()) // missing password on a protected room
	}
	if wrongPassword {
		log.Printf("wrong room password room=%q user=%q", room, userID)
	}
	return err
}

// entryCloseCode maps a refused room entry to the WebSocket close code of
// protocol.md ("Error Codes"). 1013 is the standard "try again later": the
// client is not told to give up.
func entryCloseCode(err error) (int, string) {
	switch {
	case errors.Is(err, hub.ErrWrongPassword), errors.Is(err, errNotMember):
		// Same code and reason on purpose: a refused switch to another
		// server's channel must not reveal that the channel exists.
		return models.CloseWrongPassword, "wrong password"
	case errors.Is(err, hub.ErrRoomFull):
		return models.CloseRoomFull, "room full"
	case errors.Is(err, hub.ErrDuplicateUser):
		return models.CloseDuplicateUser, "duplicate user"
	case errors.Is(err, hub.ErrTooManyRooms), errors.Is(err, hub.ErrBusy), errors.Is(err, errPasswordBudget),
		errors.Is(err, errAccessUnavailable):
		return websocket.CloseTryAgainLater, "server busy"
	default:
		return websocket.CloseInternalServerErr, "internal error"
	}
}

// Retry-After hints for temporary refusals. Browsers cannot read the header
// from a WebSocket handshake; it is there for native clients and proxies.
const (
	busyRetryAfter = 5 * time.Second
	// The password budget gives one token back per PasswordFailureInterval.
	passwordRetryAfter = models.PasswordFailureInterval
)

// entryRetryAfter tells whether a refused entry is temporary (the same request
// may succeed later) and how long the client should wait. Temporary refusals
// are answered before the upgrade (see ServeHTTP); final ones get a close code.
func entryRetryAfter(err error) (time.Duration, bool) {
	switch {
	case errors.Is(err, hub.ErrWrongPassword), errors.Is(err, hub.ErrRoomFull), errors.Is(err, hub.ErrDuplicateUser),
		errors.Is(err, errNotMember):
		return 0, false
	case errors.Is(err, errPasswordBudget):
		return passwordRetryAfter, true
	default: // ErrTooManyRooms, ErrBusy, or an unexpected failure
		return busyRetryAfter, true
	}
}

// isKnownEntryError reports whether err is one of the documented refusals
// (anything else is logged as an internal error).
func isKnownEntryError(err error) bool {
	for _, known := range []error{
		hub.ErrWrongPassword, hub.ErrRoomFull, hub.ErrDuplicateUser,
		hub.ErrTooManyRooms, hub.ErrBusy, errPasswordBudget,
		errNotMember, errAccessUnavailable,
	} {
		if errors.Is(err, known) {
			return true
		}
	}
	return false
}

// refuseTemporarily answers a temporary refusal with HTTP 503 and Retry-After,
// without upgrading (protocol.md, "Limites operacionais").
func refuseTemporarily(w http.ResponseWriter, retryAfter time.Duration) {
	w.Header().Set("Retry-After", strconv.Itoa(int(retryAfter/time.Second)))
	http.Error(w, "servidor ocupado, tente novamente em instantes", http.StatusServiceUnavailable)
}

// refuse upgrades only to close with a final code the client can read
// (protocol.md, "Error Codes"). A failed upgrade has already been answered.
func (s *WebSocket) refuse(w http.ResponseWriter, r *http.Request, code int, reason string) {
	conn, err := s.upgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	closeWith(conn, code, reason)
}

// passwordCheckTimeout bounds the wait for a password-hashing slot. Past it the
// join gets 1013 and the client retries with backoff.
const passwordCheckTimeout = 5 * time.Second

// authenticate verifies the account token from the query string or, for clients
// that can set headers, from "Authorization: Bearer".
func (s *WebSocket) authenticate(r *http.Request) (auth.Claims, error) {
	raw := r.URL.Query().Get("token")
	if raw == "" {
		raw, _ = auth.FromRequestHeader(r.Header.Get("Authorization"))
	}
	return s.tokens.Parse(raw)
}

// parseQuery reads the connection parameters. The password is optional ("" =
// open room) and is used as is, without trimming: it must match exactly.
//
// With an account, userId and nickname come from the verified token and the
// URL values are ignored, so nobody can speak as someone else.
func parseQuery(r *http.Request, account *auth.Claims) (room, userID, nickname, password string, ok bool) {
	q := r.URL.Query()
	room = strings.TrimSpace(q.Get("room"))
	if account != nil {
		userID, nickname = account.UserID, account.Username
	} else {
		userID = strings.TrimSpace(q.Get("userId"))
		nickname = strings.TrimSpace(q.Get("nickname"))
	}
	for _, v := range []string{room, userID, nickname} {
		if v == "" || len(v) > models.MaxIDLength {
			return "", "", "", "", false
		}
	}
	password = q.Get("password")
	if len(password) > models.MaxPasswordLength {
		return "", "", "", "", false
	}
	return room, userID, nickname, password, true
}

func closeWith(conn *websocket.Conn, code int, reason string) {
	_ = conn.WriteControl(
		websocket.CloseMessage,
		websocket.FormatCloseMessage(code, reason),
		time.Now().Add(models.WriteWait),
	)
	_ = conn.Close()
}

// readPump reads JSON frames and hands them to the hub. It returns when the
// connection fails or the client violates the protocol.
func (s *WebSocket) readPump(conn *websocket.Conn, c *hub.Client, ip string) {
	conn.SetReadLimit(models.MaxMessageSize)
	_ = conn.SetReadDeadline(time.Now().Add(models.PongWait))
	conn.SetPongHandler(func(string) error {
		return conn.SetReadDeadline(time.Now().Add(models.PongWait))
	})

	// Over the limit, messages are dropped (like a full send buffer), not
	// answered: the limits are far above what a real call needs.
	messages := limit.NewBucket(s.limits.MessageRate, s.limits.MessageBurst)
	chats := limit.NewBucket(s.limits.ChatRate, s.limits.ChatBurst)
	switches := limit.NewBucket(models.SwitchRate, models.SwitchBurst)
	var rateDropped uint64
	dropForRate := func(kind string) {
		rateDropped++
		if rateDropped == 1 || rateDropped%100 == 0 {
			log.Printf("rate limit room=%q user=%q kind=%s dropped=%d", c.Room, c.ID, kind, rateDropped)
		}
	}

	for {
		msgType, data, err := conn.ReadMessage()
		if err != nil {
			if websocket.IsUnexpectedCloseError(err,
				websocket.CloseNormalClosure, websocket.CloseGoingAway, websocket.CloseNoStatusReceived) {
				log.Printf("read room=%q user=%q: %v", c.Room, c.ID, err)
			}
			return
		}
		// Any traffic proves liveness, not only pongs.
		_ = conn.SetReadDeadline(time.Now().Add(models.PongWait))

		if msgType != websocket.TextMessage {
			_ = conn.WriteControl(websocket.CloseMessage,
				websocket.FormatCloseMessage(models.CloseInvalidProtocol, "text frames only"),
				time.Now().Add(models.WriteWait))
			return
		}

		now := time.Now()
		if !messages.Allow(now) {
			dropForRate("message")
			continue
		}

		msg, err := models.ParseMessage(data)
		if err != nil {
			log.Printf("protocol error room=%q user=%q: %v", c.Room, c.ID, err)
			_ = conn.WriteControl(websocket.CloseMessage,
				websocket.FormatCloseMessage(models.CloseInvalidProtocol, "invalid message"),
				time.Now().Add(models.WriteWait))
			return
		}

		if msg.Type == models.TypeChannelSwitch {
			if !switches.Allow(now) {
				log.Printf("switch rate limit room=%q user=%q", c.Room, c.ID)
				s.closeFrom(conn, websocket.CloseTryAgainLater, "too many room switches")
				return
			}
			if err := s.switchRoom(c, ip, msg); err != nil {
				code, reason := entryCloseCode(err)
				if code == websocket.CloseInternalServerErr {
					log.Printf("switch error room=%q user=%q: %v", c.Room, c.ID, err)
				}
				s.closeFrom(conn, code, reason)
				return
			}
			continue
		}
		if msg.Type == models.TypeChat && !chats.Allow(now) {
			dropForRate("chat")
			continue
		}

		if err := s.hub.Route(c, msg); err != nil {
			if errors.Is(err, hub.ErrTargetNotFound) || errors.Is(err, hub.ErrReservedType) {
				log.Printf("route room=%q user=%q type=%s: %v", c.Room, c.ID, msg.Type, err)
				continue
			}
			log.Printf("route error room=%q user=%q: %v", c.Room, c.ID, err)
		}
	}
}

// switchRoom handles a channel_switch request: it moves the connection to the
// requested room (protocol.md, "Troca de canal") under the same password
// brute-force limit as a join. A refusal leaves the client where it was; the
// caller then closes the connection with the code for that refusal.
func (s *WebSocket) switchRoom(c *hub.Client, ip string, msg *models.Message) error {
	var req models.ChannelSwitchRequest
	if err := json.Unmarshal(msg.Payload, &req); err != nil {
		return err // cannot happen: Validate normalized the payload
	}
	from := c.Room
	scope := ""
	if req.To != from {
		// Same membership check as a join; a refusal closes with 4004 (not a
		// member) or 1013 (check unavailable), see entryCloseCode.
		var err error
		if scope, err = s.checkRoom(req.To, s.accountID(c)); err != nil {
			return err
		}
	}
	err := s.admit(ip, req.To, c.ID, req.Password, func(ctx context.Context) error {
		return s.hub.SwitchRoomScoped(ctx, c, req.To, scope, req.Password)
	})
	if err != nil {
		return err
	}
	log.Printf("switch user=%q from=%q to=%q protected=%t", c.ID, from, c.Room, req.Password != "")
	return nil
}

// closeFrom asks the peer to close from the read loop. Only a control frame is
// written (safe next to writePump); the ServeHTTP epilogue then removes the
// client, which ends writePump and closes the socket.
func (s *WebSocket) closeFrom(conn *websocket.Conn, code int, reason string) {
	_ = conn.WriteControl(websocket.CloseMessage,
		websocket.FormatCloseMessage(code, reason), time.Now().Add(models.WriteWait))
}

// writePump drains client.Send into the socket and sends periodic pings.
func (s *WebSocket) writePump(conn *websocket.Conn, c *hub.Client) {
	ticker := time.NewTicker(models.PingPeriod)
	defer func() {
		ticker.Stop()
		_ = conn.Close()
	}()

	for {
		select {
		case data, open := <-c.Send:
			_ = conn.SetWriteDeadline(time.Now().Add(models.WriteWait))
			if !open {
				// A replaced session (4006) or a removed room (4007) says so;
				// everyone else closes normally.
				code, reason := websocket.CloseNormalClosure, ""
				switch c.CloseCode() {
				case models.CloseSessionReplaced:
					code, reason = models.CloseSessionReplaced, "session replaced"
				case models.CloseChannelRemoved:
					code, reason = models.CloseChannelRemoved, "channel removed"
				case models.CloseUnauthorized:
					code, reason = models.CloseUnauthorized, "session revoked"
				}
				_ = conn.WriteMessage(websocket.CloseMessage,
					websocket.FormatCloseMessage(code, reason))
				return
			}
			if err := conn.WriteMessage(websocket.TextMessage, data); err != nil {
				s.hub.Leave(c) // client is gone; idempotent
				return
			}
		case <-ticker.C:
			_ = conn.SetWriteDeadline(time.Now().Add(models.WriteWait))
			if err := conn.WriteMessage(websocket.PingMessage, nil); err != nil {
				s.hub.Leave(c)
				return
			}
		}
	}
}

// Health serves /health with hub statistics.
func Health(h *hub.Hub) http.HandlerFunc {
	type response struct {
		Status  string `json:"status"`
		Rooms   int    `json:"rooms"`
		Clients int    `json:"clients"`
	}
	return func(w http.ResponseWriter, _ *http.Request) {
		rooms, clients := h.Stats()
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusOK)
		_ = json.NewEncoder(w).Encode(response{Status: "ok", Rooms: rooms, Clients: clients})
	}
}
