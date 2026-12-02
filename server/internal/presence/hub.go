// server/internal/presence/hub.go
//
// Package presence tracks which accounts are online in which servers and tells
// the other members when that changes. State lives in this process (one
// instance); with several instances it would move to Redis pub/sub.
// Contract: .kiro/specs/protocol.md ("WebSocket: GET /ws/presence").
package presence

import (
	"encoding/json"
	"log"
	"sync"

	"velt/server/internal/models"
)

// Status values of a member_update.
const (
	StatusOnline  = "online"
	StatusOffline = "offline"
)

// EventType is the "type" of every message sent to presence clients.
const EventType = "member_update"

// Event is the message pushed to the members of a server.
type Event struct {
	Type      string  `json:"type"`
	ServerID  string  `json:"serverId"`
	UserID    string  `json:"userId"`
	Username  string  `json:"username"`
	AvatarURL *string `json:"avatarUrl"`
	Role      string  `json:"role"`
	Status    string  `json:"status"`
}

// Client is one presence connection (one tab or window of one account).
// The WebSocket handler owns the socket and drains Send; the hub only enqueues.
type Client struct {
	UserID    string
	Username  string
	AvatarURL *string
	// Send is buffered. The hub never blocks on it: a full buffer drops the
	// event. The hub closes it when the client disconnects.
	Send chan []byte

	servers map[string]string // serverID -> role; guarded by Hub.mu
	closed  bool              // guarded by Hub.mu
}

// NewClient creates a client with a buffered send channel.
func NewClient(userID, username string, avatarURL *string) *Client {
	return &Client{
		UserID:    userID,
		Username:  username,
		AvatarURL: avatarURL,
		Send:      make(chan []byte, models.SendBufferSize),
		servers:   make(map[string]string),
	}
}

// Hub is the presence registry. Every method takes the lock briefly and only
// does non-blocking sends.
type Hub struct {
	mu     sync.Mutex
	byUser map[string]map[*Client]struct{} // userID -> connections
	subs   map[string]map[*Client]struct{} // serverID -> connections watching it
	online map[string]map[string]int       // serverID -> userID -> open connections
}

// New creates an empty hub.
func New() *Hub {
	return &Hub{
		byUser: make(map[string]map[*Client]struct{}),
		subs:   make(map[string]map[*Client]struct{}),
		online: make(map[string]map[string]int),
	}
}

// Register adds the connection with no servers yet. Subscribe attaches it to
// the servers of the account. Registering first means a membership created
// while the memberships are being loaded (an invite accepted at that moment)
// is not missed: AddMembership already sees this connection.
func (h *Hub) Register(c *Client) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.byUser[c.UserID] == nil {
		h.byUser[c.UserID] = make(map[*Client]struct{})
	}
	h.byUser[c.UserID][c] = struct{}{}
}

// Subscribe attaches the connection to a server with the account's role there.
// The first connection of an account in a server announces it as online to the
// others. It is safe to call twice for the same server.
func (h *Hub) Subscribe(c *Client, serverID, role string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.subscribeLocked(c, serverID, role)
}

func (h *Hub) subscribeLocked(c *Client, serverID, role string) {
	if c.closed {
		return
	}
	if _, already := c.servers[serverID]; already {
		return
	}
	c.servers[serverID] = role
	if h.subs[serverID] == nil {
		h.subs[serverID] = make(map[*Client]struct{})
		h.online[serverID] = make(map[string]int)
	}
	h.subs[serverID][c] = struct{}{}
	h.online[serverID][c.UserID]++
	if h.online[serverID][c.UserID] == 1 {
		h.broadcastLocked(serverID, c, role, StatusOnline)
	}
}

// AddMembership attaches every open connection of the account to a server it
// just joined, which announces the account as online to the server's members.
func (h *Hub) AddMembership(userID, serverID, role string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	for c := range h.byUser[userID] {
		h.subscribeLocked(c, serverID, role)
	}
}

// Unregister removes the connection and closes its Send channel. The last
// connection of an account in a server announces it as offline. It is safe to
// call more than once.
func (h *Hub) Unregister(c *Client) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if c.closed {
		return
	}
	c.closed = true
	if conns := h.byUser[c.UserID]; conns != nil {
		delete(conns, c)
		if len(conns) == 0 {
			delete(h.byUser, c.UserID)
		}
	}
	for serverID, role := range c.servers {
		delete(h.subs[serverID], c)
		h.online[serverID][c.UserID]--
		if h.online[serverID][c.UserID] <= 0 {
			delete(h.online[serverID], c.UserID)
			h.broadcastLocked(serverID, c, role, StatusOffline)
		}
		if len(h.subs[serverID]) == 0 {
			delete(h.subs, serverID)
			delete(h.online, serverID)
		}
	}
	close(c.Send)
}

// OnlineUserIDs lists the accounts with at least one open connection in the server.
func (h *Hub) OnlineUserIDs(serverID string) []string {
	h.mu.Lock()
	defer h.mu.Unlock()
	ids := make([]string, 0, len(h.online[serverID]))
	for id := range h.online[serverID] {
		ids = append(ids, id)
	}
	return ids
}

// Stats returns how many accounts and connections are online (for /health and tests).
func (h *Hub) Stats() (users, connections int) {
	h.mu.Lock()
	defer h.mu.Unlock()
	for _, conns := range h.byUser {
		connections += len(conns)
	}
	return len(h.byUser), connections
}

// broadcastLocked sends a member_update about c to every connection watching
// the server. The caller holds h.mu.
func (h *Hub) broadcastLocked(serverID string, c *Client, role, status string) {
	data, err := json.Marshal(Event{
		Type:      EventType,
		ServerID:  serverID,
		UserID:    c.UserID,
		Username:  c.Username,
		AvatarURL: c.AvatarURL,
		Role:      role,
		Status:    status,
	})
	if err != nil {
		log.Printf("presence: encode event: %v", err)
		return
	}
	for peer := range h.subs[serverID] {
		select {
		case peer.Send <- data:
		default: // slow consumer: it refetches the member list when it reconnects
		}
	}
}
