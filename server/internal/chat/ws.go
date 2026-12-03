// server/internal/chat/ws.go
package chat

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"strings"
	"time"

	"github.com/gorilla/websocket"

	"velt/server/internal/auth"
	"velt/server/internal/handler"
	"velt/server/internal/limit"
	"velt/server/internal/models"
)

const (
	// maxFrameSize bounds a client frame: the biggest one is a subscribe with a
	// 36-character id, so this is generous.
	maxFrameSize = 4 << 10
	// accessTimeout bounds the membership query behind a subscribe.
	accessTimeout = 5 * time.Second
	// maxEchoedIDLength bounds how much of a rejected channelId is echoed back.
	maxEchoedIDLength = 64
)

// WSOptions configures NewWebSocket.
type WSOptions struct {
	Hub    *Hub
	Store  *Store
	Tokens *auth.Tokens
	// AllowedOrigins are the exact Origin values allowed to connect (same list
	// as /ws). Empty accepts any origin (development only).
	AllowedOrigins []string
	// Conns caps open chat connections, in total and per client IP. nil = unlimited.
	Conns *limit.Conns
	// ConnRate caps new connections per client IP. nil = unlimited.
	ConnRate   *limit.IPRate
	TrustProxy bool
	// Per-connection rate of client frames (frames per second, burst) and of
	// typing events. 0 = unlimited.
	FrameRate    float64
	FrameBurst   int
	TypingRate   float64
	TypingBurst  int
	PingInterval time.Duration // 0 = models.PingPeriod
}

type wsHandler struct {
	WSOptions
	upgrader websocket.Upgrader
}

// NewWebSocket returns the handler for /ws/chat.
func NewWebSocket(o WSOptions) http.Handler {
	origins := handler.NewOriginPolicy(o.AllowedOrigins)
	if o.PingInterval <= 0 {
		o.PingInterval = models.PingPeriod
	}
	return &wsHandler{
		WSOptions: o,
		upgrader: websocket.Upgrader{
			ReadBufferSize:  1024,
			WriteBufferSize: 4096,
			CheckOrigin:     func(r *http.Request) bool { return origins.Allows(r.Header.Get("Origin")) },
		},
	}
}

func (h *wsHandler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	ip := limit.ClientIP(r, h.TrustProxy)
	if ok, wait := h.ConnRate.AllowAt(ip, time.Now()); !ok {
		limit.TooManyRequests(w, wait, "too many connection attempts")
		return
	}
	if h.Conns != nil {
		if !h.Conns.Acquire(ip) {
			http.Error(w, "server busy", http.StatusServiceUnavailable)
			return
		}
		defer h.Conns.Release(ip)
	}

	conn, err := h.upgrader.Upgrade(w, r, nil)
	if err != nil {
		return // Upgrade already replied with an HTTP error.
	}

	claims, err := h.authenticate(r)
	if err != nil {
		closeWith(conn, models.CloseUnauthorized, "unauthorized")
		return
	}

	client := NewClient(claims.UserID, claims.Username)
	client.SessionID = claims.SessionID
	h.Hub.Register(client)
	writerDone := make(chan struct{})
	go func() {
		defer close(writerDone)
		h.writePump(conn, client)
	}()

	h.readPump(conn, client)

	// Order matters: stop receiving events, then release the writer.
	h.Hub.Remove(client)
	client.Close()
	<-writerDone
}

// authenticate reads the token from the query string or, for clients that can
// set headers, from "Authorization: Bearer".
func (h *wsHandler) authenticate(r *http.Request) (auth.Claims, error) {
	raw := r.URL.Query().Get("token")
	if raw == "" {
		raw, _ = auth.FromRequestHeader(r.Header.Get("Authorization"))
	}
	return h.Tokens.Parse(raw)
}

func closeWith(conn *websocket.Conn, code int, reason string) {
	_ = conn.WriteControl(
		websocket.CloseMessage,
		websocket.FormatCloseMessage(code, reason),
		time.Now().Add(models.WriteWait),
	)
	_ = conn.Close()
}

// inbound is any client frame; the fields each type uses are documented in protocol.md.
type inbound struct {
	Type      string `json:"type"`
	ChannelID string `json:"channelId"`
}

func (h *wsHandler) readPump(conn *websocket.Conn, c *Client) {
	conn.SetReadLimit(maxFrameSize)
	_ = conn.SetReadDeadline(time.Now().Add(models.PongWait))
	conn.SetPongHandler(func(string) error {
		return conn.SetReadDeadline(time.Now().Add(models.PongWait))
	})

	frames := limit.NewBucket(h.FrameRate, h.FrameBurst)
	typing := limit.NewBucket(h.TypingRate, h.TypingBurst)

	for {
		msgType, data, err := conn.ReadMessage()
		if err != nil {
			if websocket.IsUnexpectedCloseError(err,
				websocket.CloseNormalClosure, websocket.CloseGoingAway, websocket.CloseNoStatusReceived) {
				log.Printf("chat: read user=%q: %v", c.UserID, err)
			}
			return
		}
		_ = conn.SetReadDeadline(time.Now().Add(models.PongWait))

		if msgType != websocket.TextMessage {
			protocolClose(conn, "text frames only")
			return
		}
		// Over the limit, frames are dropped like on /ws.
		if !frames.Allow(time.Now()) {
			continue
		}

		var in inbound
		if err := json.Unmarshal(data, &in); err != nil {
			protocolClose(conn, "invalid message")
			return
		}
		switch in.Type {
		case "subscribe":
			h.subscribe(c, in.ChannelID)
		case "unsubscribe":
			if id, ok := NormalizeID(in.ChannelID); ok {
				h.Hub.Unsubscribe(c, id)
			}
		case "typing":
			if !typing.Allow(time.Now()) {
				continue
			}
			h.typing(c, in.ChannelID)
		default:
			protocolClose(conn, "unknown type")
			return
		}
	}
}

func protocolClose(conn *websocket.Conn, reason string) {
	_ = conn.WriteControl(websocket.CloseMessage,
		websocket.FormatCloseMessage(models.CloseInvalidProtocol, reason),
		time.Now().Add(models.WriteWait))
}

func (h *wsHandler) subscribe(c *Client, rawID string) {
	id, ok := NormalizeID(rawID)
	if !ok {
		c.Enqueue(encode(errorEvent{
			Type: eventError, ChannelID: truncate(rawID, maxEchoedIDLength),
			Code: codeInvalid, Message: "id de canal inválido",
		}))
		return
	}

	ctx, cancel := context.WithTimeout(context.Background(), accessTimeout)
	defer cancel()
	switch err := h.Store.CheckAccess(ctx, c.UserID, id); {
	case errors.Is(err, ErrNotFound):
		c.Enqueue(encode(errorEvent{Type: eventError, ChannelID: id, Code: codeNotFound, Message: "canal não encontrado"}))
		return
	case errors.Is(err, ErrNotText):
		c.Enqueue(encode(errorEvent{Type: eventError, ChannelID: id, Code: codeInvalid, Message: "este canal não tem chat"}))
		return
	case err != nil:
		log.Printf("chat: check access user=%q channel=%q: %v", c.UserID, id, err)
		c.Enqueue(encode(errorEvent{Type: eventError, ChannelID: id, Code: codeUnavailable, Message: "tente de novo"}))
		return
	}

	if err := h.Hub.Subscribe(c, id); err != nil {
		c.Enqueue(encode(errorEvent{Type: eventError, ChannelID: id, Code: codeLimit, Message: "canais demais nesta conexão"}))
		return
	}
	c.Enqueue(encode(subscribedEvent{Type: eventSubscribed, ChannelID: id}))
}

func (h *wsHandler) typing(c *Client, rawID string) {
	id, ok := NormalizeID(rawID)
	if !ok || !h.Hub.IsSubscribed(c, id) {
		return
	}
	data := encode(typingEvent{Type: eventTyping, ChannelID: id, UserID: c.UserID, Username: c.Username})
	if data != nil {
		h.Hub.PublishExcept(id, c, data)
	}
}

func truncate(s string, max int) string {
	s = strings.ToValidUTF8(s, "")
	if len(s) <= max {
		return s
	}
	return strings.ToValidUTF8(s[:max], "")
}

// writePump drains the client's queue into the socket and sends pings. It ends
// when the client is closed, which also closes the connection and so ends readPump.
func (h *wsHandler) writePump(conn *websocket.Conn, c *Client) {
	ticker := time.NewTicker(h.PingInterval)
	defer func() {
		ticker.Stop()
		_ = conn.Close()
	}()

	for {
		select {
		case data := <-c.Send():
			_ = conn.SetWriteDeadline(time.Now().Add(models.WriteWait))
			if err := conn.WriteMessage(websocket.TextMessage, data); err != nil {
				return
			}
		case <-ticker.C:
			_ = conn.SetWriteDeadline(time.Now().Add(models.WriteWait))
			if err := conn.WriteMessage(websocket.PingMessage, nil); err != nil {
				return
			}
		case <-c.Done():
			_ = conn.SetWriteDeadline(time.Now().Add(models.WriteWait))
			code, reason := websocket.CloseNormalClosure, ""
			switch {
			case c.Revoked():
				code, reason = models.CloseUnauthorized, "session revoked"
			case c.Overflowed():
				// 1013 is not fatal: the client reconnects and resyncs from REST.
				code, reason = websocket.CloseTryAgainLater, "slow consumer"
			}
			_ = conn.WriteMessage(websocket.CloseMessage, websocket.FormatCloseMessage(code, reason))
			return
		}
	}
}
