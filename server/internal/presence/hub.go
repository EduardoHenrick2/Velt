// server/internal/presence/hub.go
//
// Package presence tracks which accounts are online in which servers and tells
// the other members when that changes. State lives in this process (one
// instance); with several instances it would move to Redis pub/sub.
// Contract: docs/protocol.md ("WebSocket: GET /ws/presence").
package presence

import (
	"encoding/json"
	"log"
	"sort"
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

// VoiceEventType is the "type" of a voice room occupancy message.
const VoiceEventType = "voice_state"

// VoiceParticipant is one account inside a voice room.
type VoiceParticipant struct {
	UserID   string `json:"userId"`
	Username string `json:"username"`
}

// VoiceEvent is the full participant list of one voice channel
// (protocol.md, "voice_state"). Participants is never null in JSON.
type VoiceEvent struct {
	Type         string             `json:"type"`
	ServerID     string             `json:"serverId"`
	ChannelID    string             `json:"channelId"`
	Participants []VoiceParticipant `json:"participants"`
	// Snapshot marks the state sent when a connection subscribes to a server,
	// as opposed to a live change. Omitted on live events.
	Snapshot bool `json:"snapshot,omitempty"`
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
	// SessionID is the login session (JWT "sid"), "" for tokens without one.
	// Set before Register.
	SessionID string

	servers   map[string]string // serverID -> role; guarded by Hub.mu
	closed    bool              // guarded by Hub.mu
	closeCode int               // set before Send is closed; 0 = normal close
}

// CloseCode is the WebSocket close code to use once Send is closed: 0 for a
// normal close, models.CloseUnauthorized when the session was revoked. Read
// it only after Send was seen closed (the close orders the write before it).
func (c *Client) CloseCode() int { return c.closeCode }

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
	// voice is the occupancy of the voice rooms: serverID -> channelID ->
	// participants (sorted by user id). Empty rooms are not stored. It lives
	// independently of subs: a server with nobody watching still has calls.
	voice map[string]map[string][]VoiceParticipant
}

// New creates an empty hub.
func New() *Hub {
	return &Hub{
		byUser: make(map[string]map[*Client]struct{}),
		subs:   make(map[string]map[*Client]struct{}),
		online: make(map[string]map[string]int),
		voice:  make(map[string]map[string][]VoiceParticipant),
	}
}

// SetVoiceRoom records the full participant list of a voice channel and
// pushes it as voice_state to every connection watching the server. An empty
// list means the room emptied. It only does non-blocking sends, so it is safe
// to call with the signaling hub's lock held (the signaling hub never runs
// while this hub's lock is held, so the lock order is fixed).
func (h *Hub) SetVoiceRoom(serverID, channelID string, participants []VoiceParticipant) {
	if serverID == "" || channelID == "" {
		return
	}
	list := make([]VoiceParticipant, len(participants))
	copy(list, participants)
	sort.Slice(list, func(i, j int) bool { return list[i].UserID < list[j].UserID })

	h.mu.Lock()
	defer h.mu.Unlock()
	if len(list) == 0 {
		if rooms := h.voice[serverID]; rooms != nil {
			delete(rooms, channelID)
			if len(rooms) == 0 {
				delete(h.voice, serverID)
			}
		}
	} else {
		if h.voice[serverID] == nil {
			h.voice[serverID] = make(map[string][]VoiceParticipant)
		}
		h.voice[serverID][channelID] = list
	}
	data, err := json.Marshal(VoiceEvent{Type: VoiceEventType, ServerID: serverID, ChannelID: channelID, Participants: list})
	if err != nil {
		log.Printf("presence: encode voice event: %v", err)
		return
	}
	for peer := range h.subs[serverID] {
		send(peer, data)
	}
}

// UpdateProfile records a new avatar for every open connection of the account
// and re-announces it as online (member_update) in each of its servers, once
// per server, so the members see the new photo. No connection: nothing to do.
func (h *Hub) UpdateProfile(userID string, avatarURL *string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	announced := make(map[string]bool)
	for c := range h.byUser[userID] {
		c.AvatarURL = avatarURL
		for serverID, role := range c.servers {
			if announced[serverID] {
				continue
			}
			announced[serverID] = true
			h.broadcastLocked(serverID, c, role, StatusOnline)
		}
	}
}

// ServerEventType is the "type" of the message about an edited or deleted server.
const ServerEventType = "server_update"

// Actions of a server_update.
const (
	ServerUpdated = "updated"
	ServerDeleted = "deleted"
)

// ServerEvent tells the members that their server changed (protocol.md,
// "server_update"). Name is only set for ServerUpdated.
type ServerEvent struct {
	Type     string `json:"type"`
	ServerID string `json:"serverId"`
	Action   string `json:"action"`
	Name     string `json:"name,omitempty"`
}

// UpdateServer tells every connection watching the server its new name.
func (h *Hub) UpdateServer(serverID, name string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.sendServerEventLocked(ServerEvent{Type: ServerEventType, ServerID: serverID, Action: ServerUpdated, Name: name})
}

// RemoveServer tells every connection watching the server that it was
// deleted, then forgets the server: its watchers, who was online in it and its
// voice rooms. Later events for that server reach nobody.
func (h *Hub) RemoveServer(serverID string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.sendServerEventLocked(ServerEvent{Type: ServerEventType, ServerID: serverID, Action: ServerDeleted})
	for c := range h.subs[serverID] {
		delete(c.servers, serverID)
	}
	delete(h.subs, serverID)
	delete(h.online, serverID)
	delete(h.voice, serverID)
}

func (h *Hub) sendServerEventLocked(e ServerEvent) {
	data, err := json.Marshal(e)
	if err != nil {
		log.Printf("presence: encode server event: %v", err)
		return
	}
	for peer := range h.subs[e.ServerID] {
		send(peer, data)
	}
}

// VoiceParticipants returns who is in a voice channel now (a copy).
func (h *Hub) VoiceParticipants(serverID, channelID string) []VoiceParticipant {
	h.mu.Lock()
	defer h.mu.Unlock()
	list := h.voice[serverID][channelID]
	out := make([]VoiceParticipant, len(list))
	copy(out, list)
	return out
}

// sendVoiceSnapshotLocked sends c one voice_state (snapshot) per occupied voice
// channel of the server, in channel id order. The caller holds h.mu, so no
// live event of that server can reach c before the snapshot.
func (h *Hub) sendVoiceSnapshotLocked(c *Client, serverID string) {
	rooms := h.voice[serverID]
	ids := make([]string, 0, len(rooms))
	for id := range rooms {
		ids = append(ids, id)
	}
	sort.Strings(ids)
	for _, channelID := range ids {
		data, err := json.Marshal(VoiceEvent{
			Type: VoiceEventType, ServerID: serverID, ChannelID: channelID,
			Participants: rooms[channelID], Snapshot: true,
		})
		if err != nil {
			log.Printf("presence: encode voice snapshot: %v", err)
			continue
		}
		send(c, data)
	}
}

// send never blocks: a slow consumer loses the event and catches up from the
// snapshot when it reconnects.
func send(c *Client, data []byte) {
	select {
	case c.Send <- data:
	default:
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
	h.sendVoiceSnapshotLocked(c, serverID)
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
	h.unregisterLocked(c)
}

// CloseSession disconnects every presence connection of a revoked login
// session: they close with models.CloseUnauthorized and the account goes
// offline where it has no other connection. "" matches nothing. It returns
// how many connections were closed.
func (h *Hub) CloseSession(sid string) int {
	if sid == "" {
		return 0
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	var victims []*Client
	for _, conns := range h.byUser {
		for c := range conns {
			if c.SessionID == sid {
				victims = append(victims, c)
			}
		}
	}
	for _, c := range victims {
		c.closeCode = models.CloseUnauthorized
		h.unregisterLocked(c)
	}
	return len(victims)
}

func (h *Hub) unregisterLocked(c *Client) {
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
