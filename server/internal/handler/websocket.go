// server/internal/handler/websocket.go
package handler

import (
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"strings"
	"time"

	"github.com/gorilla/websocket"

	"velt/server/internal/hub"
	"velt/server/internal/models"
)

// WebSocket serves /ws. Contract: .kiro/specs/protocol.md ("Connection Handshake").
type WebSocket struct {
	hub      *hub.Hub
	upgrader websocket.Upgrader
}

// NewWebSocket creates the handler. allowedOrigins is a list of exact Origin
// values; if empty, any origin is accepted (the server has no cookies or auth).
func NewWebSocket(h *hub.Hub, allowedOrigins []string) *WebSocket {
	allowed := make(map[string]struct{}, len(allowedOrigins))
	for _, o := range allowedOrigins {
		allowed[o] = struct{}{}
	}
	return &WebSocket{
		hub: h,
		upgrader: websocket.Upgrader{
			ReadBufferSize:  4096,
			WriteBufferSize: 4096,
			CheckOrigin: func(r *http.Request) bool {
				if len(allowed) == 0 {
					return true
				}
				_, ok := allowed[r.Header.Get("Origin")]
				return ok
			},
		},
	}
}

// ServeHTTP upgrades the connection, joins the room and runs the read and
// write loops until the client disconnects.
func (s *WebSocket) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	conn, err := s.upgrader.Upgrade(w, r, nil)
	if err != nil {
		return // Upgrade already replied with an HTTP error.
	}

	room, userID, nickname, ok := parseQuery(r)
	if !ok {
		closeWith(conn, models.CloseInvalidProtocol, "invalid connection parameters")
		return
	}

	client := hub.NewClient(room, userID, nickname)
	if err := s.hub.Join(client); err != nil {
		switch {
		case errors.Is(err, hub.ErrRoomFull):
			closeWith(conn, models.CloseRoomFull, "room full")
		case errors.Is(err, hub.ErrDuplicateUser):
			closeWith(conn, models.CloseDuplicateUser, "duplicate user")
		default:
			closeWith(conn, websocket.CloseInternalServerErr, "internal error")
		}
		return
	}
	log.Printf("join room=%s user=%s", room, userID)

	writerDone := make(chan struct{})
	go func() {
		defer close(writerDone)
		s.writePump(conn, client)
	}()

	s.readPump(conn, client)

	// Leave closes client.Send, which ends writePump; wait so nothing leaks.
	s.hub.Leave(client)
	<-writerDone
	log.Printf("leave room=%s user=%s dropped=%d", room, userID, client.Dropped())
}

func parseQuery(r *http.Request) (room, userID, nickname string, ok bool) {
	q := r.URL.Query()
	room = strings.TrimSpace(q.Get("room"))
	userID = strings.TrimSpace(q.Get("userId"))
	nickname = strings.TrimSpace(q.Get("nickname"))
	for _, v := range []string{room, userID, nickname} {
		if v == "" || len(v) > models.MaxIDLength {
			return "", "", "", false
		}
	}
	return room, userID, nickname, true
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

	for {
		msgType, data, err := conn.ReadMessage()
		if err != nil {
			if websocket.IsUnexpectedCloseError(err,
				websocket.CloseNormalClosure, websocket.CloseGoingAway, websocket.CloseNoStatusReceived) {
				log.Printf("read room=%s user=%s: %v", c.Room, c.ID, err)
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

		msg, err := models.ParseMessage(data)
		if err != nil {
			log.Printf("protocol error room=%s user=%s: %v", c.Room, c.ID, err)
			_ = conn.WriteControl(websocket.CloseMessage,
				websocket.FormatCloseMessage(models.CloseInvalidProtocol, "invalid message"),
				time.Now().Add(models.WriteWait))
			return
		}

		if err := s.hub.Route(c, msg); err != nil {
			if errors.Is(err, hub.ErrTargetNotFound) || errors.Is(err, hub.ErrReservedType) {
				log.Printf("route room=%s user=%s type=%s: %v", c.Room, c.ID, msg.Type, err)
				continue
			}
			log.Printf("route error room=%s user=%s: %v", c.Room, c.ID, err)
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
