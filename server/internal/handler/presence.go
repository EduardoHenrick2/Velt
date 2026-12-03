// server/internal/handler/presence.go
package handler

import (
	"context"
	"log"
	"net/http"
	"time"

	"github.com/gorilla/websocket"

	"velt/server/internal/auth"
	"velt/server/internal/limit"
	"velt/server/internal/models"
	"velt/server/internal/presence"
)

// presenceReadLimit bounds what a client may send. It sends nothing; this only
// has to fit a close frame and a pong.
const presenceReadLimit = 512

// presenceLoadTimeout bounds the database read done when a connection opens.
const presenceLoadTimeout = 5 * time.Second

// Presence serves /ws/presence (protocol.md, "WebSocket: GET /ws/presence").
type Presence struct {
	hub        *presence.Hub
	store      presence.Store
	tokens     *auth.Tokens
	upgrader   websocket.Upgrader
	rate       *limit.IPRate
	conns      *limit.Conns
	trustProxy bool
}

// PresenceOptions configures NewPresence.
type PresenceOptions struct {
	Hub            *presence.Hub
	Store          presence.Store
	Tokens         *auth.Tokens
	AllowedOrigins []string
	// Rate limits new connections per client IP. nil = unlimited.
	Rate *limit.IPRate
	// Conns caps open connections in total and per IP. nil = unlimited.
	Conns      *limit.Conns
	TrustProxy bool
}

// NewPresence creates the handler.
func NewPresence(o PresenceOptions) *Presence {
	origins := NewOriginPolicy(o.AllowedOrigins)
	return &Presence{
		hub:    o.Hub,
		store:  o.Store,
		tokens: o.Tokens,
		upgrader: websocket.Upgrader{
			ReadBufferSize:  1024,
			WriteBufferSize: 4096,
			CheckOrigin:     func(r *http.Request) bool { return origins.Allows(r.Header.Get("Origin")) },
		},
		rate:       o.Rate,
		conns:      o.Conns,
		trustProxy: o.TrustProxy,
	}
}

// ServeHTTP upgrades, authenticates and then pushes member_update events until
// the client goes away.
func (p *Presence) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	ip := limit.ClientIP(r, p.trustProxy)
	if ok, wait := p.rate.AllowAt(ip, time.Now()); !ok {
		limit.TooManyRequests(w, wait, "too many connection attempts")
		return
	}
	if p.conns != nil {
		if !p.conns.Acquire(ip) {
			http.Error(w, "server busy", http.StatusServiceUnavailable)
			return
		}
		defer p.conns.Release(ip)
	}
	// Everything that can fail temporarily (the database reads) is decided
	// before the upgrade and answered with 503: a browser then sees a failed
	// handshake and keeps backing off. A close with 1011 after the upgrade made
	// onopen fire and reset the client's backoff (1 s reconnect loop).
	if !websocket.IsWebSocketUpgrade(r) {
		http.Error(w, "websocket upgrade required", http.StatusBadRequest)
		return
	}
	if !p.upgrader.CheckOrigin(r) {
		http.Error(w, "origin not allowed", http.StatusForbidden)
		return
	}

	raw := r.URL.Query().Get("token")
	if raw == "" {
		raw, _ = auth.FromRequestHeader(r.Header.Get("Authorization"))
	}
	claims, err := p.tokens.Parse(raw)
	if err != nil {
		p.refuse(w, r, models.CloseUnauthorized, "unauthorized")
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), presenceLoadTimeout)
	defer cancel()
	profile, ok, err := p.store.Profile(ctx, claims.UserID)
	if err != nil {
		log.Printf("presence: load profile user=%q: %v", claims.UserID, err)
		refuseTemporarily(w, busyRetryAfter)
		return
	}
	if !ok {
		p.refuse(w, r, models.CloseUnauthorized, "unauthorized") // account deleted
		return
	}

	// Register BEFORE reading the memberships: an invite accepted in between
	// reaches this connection through Hub.AddMembership, and Subscribe is
	// idempotent when the read sees it too.
	client := presence.NewClient(claims.UserID, profile.Username, profile.AvatarURL)
	client.SessionID = claims.SessionID
	p.hub.Register(client)
	roles, err := p.store.Roles(ctx, claims.UserID)
	if err != nil {
		log.Printf("presence: load memberships user=%q: %v", claims.UserID, err)
		p.hub.Unregister(client)
		refuseTemporarily(w, busyRetryAfter)
		return
	}
	for serverID, role := range roles {
		p.hub.Subscribe(client, serverID, role)
	}

	conn, err := p.upgrader.Upgrade(w, r, nil)
	if err != nil {
		p.hub.Unregister(client) // Upgrade already replied with an HTTP error.
		return
	}

	writerDone := make(chan struct{})
	go func() {
		defer close(writerDone)
		p.writePump(conn, client)
	}()
	p.readPump(conn)
	p.hub.Unregister(client) // closes client.Send, which ends writePump
	<-writerDone
}

// refuse upgrades only to close with a final code the client can read.
func (p *Presence) refuse(w http.ResponseWriter, r *http.Request, code int, reason string) {
	conn, err := p.upgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	closeWith(conn, code, reason)
}

// readPump only keeps the connection alive: the client sends nothing, and
// anything it does send is ignored. It returns when the connection fails.
func (p *Presence) readPump(conn *websocket.Conn) {
	conn.SetReadLimit(presenceReadLimit)
	_ = conn.SetReadDeadline(time.Now().Add(models.PongWait))
	conn.SetPongHandler(func(string) error {
		return conn.SetReadDeadline(time.Now().Add(models.PongWait))
	})
	for {
		if _, _, err := conn.ReadMessage(); err != nil {
			return
		}
		_ = conn.SetReadDeadline(time.Now().Add(models.PongWait))
	}
}

func (p *Presence) writePump(conn *websocket.Conn, c *presence.Client) {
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
				code, reason := websocket.CloseNormalClosure, ""
				if c.CloseCode() == models.CloseUnauthorized {
					code, reason = models.CloseUnauthorized, "session revoked"
				}
				_ = conn.WriteMessage(websocket.CloseMessage, websocket.FormatCloseMessage(code, reason))
				return
			}
			if err := conn.WriteMessage(websocket.TextMessage, data); err != nil {
				return
			}
		case <-ticker.C:
			_ = conn.SetWriteDeadline(time.Now().Add(models.WriteWait))
			if err := conn.WriteMessage(websocket.PingMessage, nil); err != nil {
				return
			}
		}
	}
}
