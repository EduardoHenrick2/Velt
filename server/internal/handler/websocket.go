// server/internal/handler/websocket.go
package handler

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"strings"
	"time"

	"github.com/gorilla/websocket"

	"velt/server/internal/hub"
	"velt/server/internal/limit"
	"velt/server/internal/models"
)

// WebSocket serves /ws. Contract: .kiro/specs/protocol.md ("Connection Handshake").
type WebSocket struct {
	hub      *hub.Hub
	upgrader websocket.Upgrader
	limits   Limits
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

// ServeHTTP upgrades the connection, joins the room and runs the read and
// write loops until the client disconnects.
//
// Capacity limits are checked before the upgrade and answered with plain HTTP
// (429 or 503): the client sees a failed connection and retries with backoff,
// which is the right behavior for a temporary condition.
func (s *WebSocket) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	ip := limit.ClientIP(r, s.limits.TrustProxy)
	if !s.limits.JoinRate.Allow(ip, time.Now()) {
		http.Error(w, "too many connection attempts", http.StatusTooManyRequests)
		return
	}
	if s.limits.Conns != nil {
		if !s.limits.Conns.Acquire(ip) {
			http.Error(w, "server busy", http.StatusServiceUnavailable)
			return
		}
		defer s.limits.Conns.Release(ip)
	}

	conn, err := s.upgrader.Upgrade(w, r, nil)
	if err != nil {
		return // Upgrade already replied with an HTTP error.
	}

	room, userID, nickname, password, ok := parseQuery(r)
	if !ok {
		closeWith(conn, models.CloseInvalidProtocol, "invalid connection parameters")
		return
	}

	// Brute-force limit. Every attempt with a password takes a token up front,
	// so concurrent guesses from one IP cannot all slip through; the token is
	// refunded unless the password turns out wrong. With no token left the join
	// is refused before any check, so the answer says nothing about the
	// password. 1013 is not fatal: a legitimate client retries with backoff and
	// gets in once a token is back.
	reserved := false
	if password != "" {
		if !s.limits.PasswordFailures.Allow(ip, time.Now()) {
			log.Printf("password attempts blocked room=%q user=%q", room, userID)
			closeWith(conn, websocket.CloseTryAgainLater, "server busy")
			return
		}
		reserved = true
	}

	client := hub.NewClient(room, userID, nickname)
	// Own context: after the upgrade (hijack) r.Context() no longer follows the connection.
	ctx, cancel := context.WithTimeout(context.Background(), passwordCheckTimeout)
	err = s.hub.JoinWithPassword(ctx, client, password)
	cancel()
	wrongPassword := errors.Is(err, hub.ErrWrongPassword)
	switch {
	case reserved && !wrongPassword:
		s.limits.PasswordFailures.Refund(ip) // success, or refused for another reason
	case !reserved && wrongPassword:
		s.limits.PasswordFailures.Allow(ip, time.Now()) // missing password on a protected room
	}
	if err != nil {
		switch {
		case wrongPassword:
			// Never log the password, only that it did not match.
			log.Printf("wrong room password room=%q user=%q", room, userID)
			closeWith(conn, models.CloseWrongPassword, "wrong password")
		case errors.Is(err, hub.ErrRoomFull):
			closeWith(conn, models.CloseRoomFull, "room full")
		case errors.Is(err, hub.ErrDuplicateUser):
			closeWith(conn, models.CloseDuplicateUser, "duplicate user")
		case errors.Is(err, hub.ErrTooManyRooms), errors.Is(err, hub.ErrBusy):
			// Standard "try again later": the client is not told to give up.
			closeWith(conn, websocket.CloseTryAgainLater, "server busy")
		default:
			closeWith(conn, websocket.CloseInternalServerErr, "internal error")
		}
		return
	}
	log.Printf("join room=%q user=%q protected=%t", room, userID, password != "")

	writerDone := make(chan struct{})
	go func() {
		defer close(writerDone)
		s.writePump(conn, client)
	}()

	s.readPump(conn, client)

	// Leave closes client.Send, which ends writePump; wait so nothing leaks.
	s.hub.Leave(client)
	<-writerDone
	log.Printf("leave room=%q user=%q dropped=%d", room, userID, client.Dropped())
}

// passwordCheckTimeout bounds the wait for a password-hashing slot. Past it the
// join gets 1013 and the client retries with backoff.
const passwordCheckTimeout = 5 * time.Second

// parseQuery reads the connection parameters. The password is optional ("" =
// open room) and is used as is, without trimming: it must match exactly.
func parseQuery(r *http.Request) (room, userID, nickname, password string, ok bool) {
	q := r.URL.Query()
	room = strings.TrimSpace(q.Get("room"))
	userID = strings.TrimSpace(q.Get("userId"))
	nickname = strings.TrimSpace(q.Get("nickname"))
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
func (s *WebSocket) readPump(conn *websocket.Conn, c *hub.Client) {
	conn.SetReadLimit(models.MaxMessageSize)
	_ = conn.SetReadDeadline(time.Now().Add(models.PongWait))
	conn.SetPongHandler(func(string) error {
		return conn.SetReadDeadline(time.Now().Add(models.PongWait))
	})

	// Over the limit, messages are dropped (like a full send buffer), not
	// answered: the limits are far above what a real call needs.
	messages := limit.NewBucket(s.limits.MessageRate, s.limits.MessageBurst)
	chats := limit.NewBucket(s.limits.ChatRate, s.limits.ChatBurst)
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
				_ = conn.WriteMessage(websocket.CloseMessage,
					websocket.FormatCloseMessage(websocket.CloseNormalClosure, ""))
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
