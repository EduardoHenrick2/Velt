// server/internal/hub/hub.go
package hub

import (
	"errors"
	"log"
	"sync"
	"sync/atomic"

	"velt/server/internal/models"
)

// Errors returned by Hub operations.
var (
	ErrRoomFull       = errors.New("room is full")
	ErrDuplicateUser  = errors.New("user id already in room")
	ErrTargetNotFound = errors.New("target not found in room")
	ErrReservedType   = errors.New("message type is reserved for the server")
	ErrTooManyRooms   = errors.New("room limit reached")
)

// Client is one connected participant. The WebSocket handler owns the
// connection and drains Send; the hub only enqueues into it.
type Client struct {
	ID       string
	Nickname string
	Room     string

	// Send is buffered. The hub never blocks on it: if it is full the message
	// is dropped. The hub closes it when the client leaves.
	Send chan []byte

	dropped atomic.Uint64
}

// NewClient creates a client with a buffered send channel.
func NewClient(room, id, nickname string) *Client {
	return &Client{
		ID:       id,
		Nickname: nickname,
		Room:     room,
		Send:     make(chan []byte, models.SendBufferSize),
	}
}

// Dropped returns how many messages were discarded because Send was full.
func (c *Client) Dropped() uint64 { return c.dropped.Load() }

// Hub tracks rooms and routes messages. It has no goroutine of its own: every
// operation takes the lock briefly and performs only non-blocking sends, so
// callers (one read-loop goroutine per connection) never wait on each other
// beyond the mutex.
type Hub struct {
	mu       sync.RWMutex
	rooms    map[string]map[string]*Client // room -> userID -> client
	maxRooms int                           // 0 = unlimited
}

// Option configures a Hub.
type Option func(*Hub)

// WithMaxRooms limits how many rooms can exist at once (0 = unlimited). Joining
// an existing room is always allowed; only creating a new one is refused.
func WithMaxRooms(n int) Option {
	return func(h *Hub) { h.maxRooms = n }
}

// New creates an empty hub.
func New(opts ...Option) *Hub {
	h := &Hub{rooms: make(map[string]map[string]*Client)}
	for _, opt := range opts {
		opt(h)
	}
	return h
}

// Join registers the client, sends it the current room members and announces
// it to the rest of the room. It fails with ErrRoomFull, ErrDuplicateUser or
// ErrTooManyRooms without changing any state.
//
// State sync (protocol.md, "Connection Handshake & State Sync"): the new
// client first receives one user-joined per existing member, then the others
// receive its user-joined. Everything happens under a single write lock, so
// each pair of users learns about each other exactly once: a concurrent Join
// is either fully before this one (included in the sync) or fully after it
// (announced by its own broadcast). All sends are non-blocking, so holding the
// lock here is cheap (at most MaxRoomUsers-1 small enqueues).
func (h *Hub) Join(c *Client) error {
	joined, err := models.NewUserJoined(c.Room, c.ID, c.Nickname)
	if err != nil {
		log.Printf("hub: build user-joined: %v", err)
	}
	var joinedData []byte
	if joined != nil {
		if joinedData, err = joined.Bytes(); err != nil {
			log.Printf("hub: encode user-joined: %v", err)
			joinedData = nil
		}
	}

	h.mu.Lock()
	defer h.mu.Unlock()

	room := h.rooms[c.Room]
	if room == nil {
		if h.maxRooms > 0 && len(h.rooms) >= h.maxRooms {
			return ErrTooManyRooms
		}
		room = make(map[string]*Client)
		h.rooms[c.Room] = room
	}
	if _, exists := room[c.ID]; exists {
		return ErrDuplicateUser
	}
	if len(room) >= models.MaxRoomUsers {
		return ErrRoomFull
	}

	// Initial sync: one user-joined per existing member, only to the new client.
	for id, peer := range room {
		msg, err := models.NewUserJoined(c.Room, id, peer.Nickname)
		if err != nil {
			log.Printf("hub: build sync user-joined for %s: %v", id, err)
			continue
		}
		data, err := msg.Bytes()
		if err != nil {
			log.Printf("hub: encode sync user-joined for %s: %v", id, err)
			continue
		}
		enqueue(c, data)
	}

	room[c.ID] = c

	if joinedData != nil {
		for id, peer := range room {
			if id != c.ID {
				enqueue(peer, joinedData)
			}
		}
	}
	return nil
}

// Leave removes the client, closes its Send channel and announces the exit.
// It is safe to call more than once.
func (h *Hub) Leave(c *Client) {
	h.mu.Lock()
	room := h.rooms[c.Room]
	// Compare pointers so a stale client never evicts a newer one with the same ID.
	if room == nil || room[c.ID] != c {
		h.mu.Unlock()
		return
	}
	delete(room, c.ID)
	if len(room) == 0 {
		delete(h.rooms, c.Room)
	}
	// Closed under the write lock: senders hold the read lock while sending,
	// so none can be mid-send on this channel.
	close(c.Send)
	h.mu.Unlock()

	msg, err := models.NewUserLeft(c.Room, c.ID)
	if err != nil {
		log.Printf("hub: build user-left: %v", err)
		return
	}
	h.broadcast(c.Room, c.ID, msg)
}

// Route delivers a message received from c. The sender and room fields are
// overwritten with the connection's identity so clients cannot spoof them.
// If msg.Target is set the message goes only to that user; otherwise it is
// broadcast to everyone in the room except the sender.
func (h *Hub) Route(c *Client, msg *models.Message) error {
	if msg.Type == models.TypeUserJoined || msg.Type == models.TypeUserLeft {
		return ErrReservedType
	}
	msg.Room = c.Room
	msg.Sender = c.ID

	data, err := msg.Bytes()
	if err != nil {
		return err
	}

	if msg.Target != "" {
		return h.sendTo(c.Room, msg.Target, data)
	}
	h.broadcastRaw(c.Room, c.ID, data)
	return nil
}

// Stats returns the number of rooms and connected clients.
func (h *Hub) Stats() (rooms, clients int) {
	h.mu.RLock()
	defer h.mu.RUnlock()
	for _, r := range h.rooms {
		clients += len(r)
	}
	return len(h.rooms), clients
}

func (h *Hub) broadcast(room, exceptID string, msg *models.Message) {
	data, err := msg.Bytes()
	if err != nil {
		log.Printf("hub: encode %s: %v", msg.Type, err)
		return
	}
	h.broadcastRaw(room, exceptID, data)
}

func (h *Hub) broadcastRaw(room, exceptID string, data []byte) {
	h.mu.RLock()
	defer h.mu.RUnlock()
	for id, peer := range h.rooms[room] {
		if id == exceptID {
			continue
		}
		enqueue(peer, data)
	}
}

func (h *Hub) sendTo(room, targetID string, data []byte) error {
	h.mu.RLock()
	defer h.mu.RUnlock()
	peer, ok := h.rooms[room][targetID]
	if !ok {
		return ErrTargetNotFound
	}
	enqueue(peer, data)
	return nil
}

// enqueue never blocks: a full buffer means a slow consumer, so the message
// is dropped. Callers must hold h.mu (read or write).
func enqueue(c *Client, data []byte) {
	select {
	case c.Send <- data:
	default:
		c.dropped.Add(1)
	}
}
