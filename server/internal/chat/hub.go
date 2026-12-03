// server/internal/chat/hub.go
//
// Package chat is the text-channel chat: persistence (store.go), the
// subscription hub that fans events out to connected clients (this file) and
// the /ws/chat WebSocket handler (ws.go). Contract: docs/protocol.md
// ("HTTP: mensagens dos canais de texto" and "WebSocket: /ws/chat").
//
// It is separate from internal/hub on purpose: that one models a call (at most
// 6 people, WebRTC signaling), while a text channel can have many subscribers.
package chat

import (
	"errors"
	"sync"
	"sync/atomic"
)

const (
	// SendBufferSize is the per-client outbound queue. A client that lets it
	// fill up is closed (it resyncs from the REST history on reconnect).
	SendBufferSize = 256
	// MaxSubscriptions bounds the channels one connection can follow.
	MaxSubscriptions = 20
)

// ErrTooManySubscriptions: the connection already follows MaxSubscriptions channels.
var ErrTooManySubscriptions = errors.New("too many subscriptions")

// Client is one WebSocket connection. The handler drains Send; the hub only
// enqueues into it, and never blocks.
type Client struct {
	UserID   string
	Username string
	// SessionID is the login session (JWT "sid"), "" for tokens without one.
	SessionID string

	send       chan []byte
	done       chan struct{}
	closeOnce  sync.Once
	overflowed atomic.Bool
	revoked    atomic.Bool

	subs map[string]struct{} // channel ids; guarded by Hub.mu
}

// NewClient returns a client with an empty subscription set.
func NewClient(userID, username string) *Client {
	return &Client{
		UserID:   userID,
		Username: username,
		send:     make(chan []byte, SendBufferSize),
		done:     make(chan struct{}),
		subs:     make(map[string]struct{}),
	}
}

// Send is the outbound queue. It is never closed: stop reading on Done.
func (c *Client) Send() <-chan []byte { return c.send }

// Done is closed when the client must stop, either because the handler is
// finished with it or because it was too slow (see Overflowed).
func (c *Client) Done() <-chan struct{} { return c.done }

// Overflowed reports that Done was closed because the outbound queue filled up.
func (c *Client) Overflowed() bool { return c.overflowed.Load() }

// Revoked reports that Done was closed because the login session was revoked.
func (c *Client) Revoked() bool { return c.revoked.Load() }

// Close ends the client. It is safe to call more than once.
func (c *Client) Close() { c.closeOnce.Do(func() { close(c.done) }) }

// Enqueue queues data for the client without blocking. A full queue means a
// consumer that cannot keep up: silently dropping would lose messages with no
// way for the client to know, so the client is closed and reconnects instead.
func (c *Client) Enqueue(data []byte) {
	select {
	case c.send <- data:
	default:
		c.overflowed.Store(true)
		c.Close()
	}
}

// Hub tracks which clients follow which channel. The zero value is not usable;
// call New. Every operation holds the lock briefly and performs only
// non-blocking sends.
type Hub struct {
	mu       sync.RWMutex
	channels map[string]map[*Client]struct{} // channel id -> subscribers
	conns    map[*Client]struct{}            // every open connection (CloseSession)
}

// New creates an empty hub.
func New() *Hub {
	return &Hub{channels: make(map[string]map[*Client]struct{}), conns: make(map[*Client]struct{})}
}

// Register records an open connection, so CloseSession can find it even
// before it subscribes to anything. Remove forgets it.
func (h *Hub) Register(c *Client) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.conns[c] = struct{}{}
}

// CloseSession ends every connection of a revoked login session: Done is
// closed and the connection closes with 4005 (protocol.md, "Sessão e
// renovação"). "" matches nothing. It returns how many were closed.
func (h *Hub) CloseSession(sid string) int {
	if sid == "" {
		return 0
	}
	h.mu.RLock()
	defer h.mu.RUnlock()
	n := 0
	for c := range h.conns {
		if c.SessionID == sid {
			c.revoked.Store(true)
			c.Close()
			n++
		}
	}
	return n
}

// Subscribe makes c follow the channel. Subscribing twice is harmless. The
// caller has already checked that the account may read the channel.
func (h *Hub) Subscribe(c *Client, channelID string) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	if _, ok := c.subs[channelID]; ok {
		return nil
	}
	if len(c.subs) >= MaxSubscriptions {
		return ErrTooManySubscriptions
	}
	subscribers := h.channels[channelID]
	if subscribers == nil {
		subscribers = make(map[*Client]struct{})
		h.channels[channelID] = subscribers
	}
	subscribers[c] = struct{}{}
	c.subs[channelID] = struct{}{}
	return nil
}

// Unsubscribe stops c from following the channel.
func (h *Hub) Unsubscribe(c *Client, channelID string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.removeLocked(c, channelID)
}

// Remove drops every subscription of c (the connection ended).
func (h *Hub) Remove(c *Client) {
	h.mu.Lock()
	defer h.mu.Unlock()
	delete(h.conns, c)
	for channelID := range c.subs {
		h.removeLocked(c, channelID)
	}
}

func (h *Hub) removeLocked(c *Client, channelID string) {
	delete(c.subs, channelID)
	subscribers := h.channels[channelID]
	delete(subscribers, c)
	if len(subscribers) == 0 {
		delete(h.channels, channelID) // no empty channel entries pile up
	}
}

// IsSubscribed reports whether c follows the channel.
func (h *Hub) IsSubscribed(c *Client, channelID string) bool {
	h.mu.RLock()
	defer h.mu.RUnlock()
	_, ok := c.subs[channelID]
	return ok
}

// Publish sends data to every subscriber of the channel.
func (h *Hub) Publish(channelID string, data []byte) {
	h.PublishExcept(channelID, nil, data)
}

// PublishExcept sends data to every subscriber of the channel but except.
func (h *Hub) PublishExcept(channelID string, except *Client, data []byte) {
	h.mu.RLock()
	defer h.mu.RUnlock()
	for c := range h.channels[channelID] {
		if c != except {
			c.Enqueue(data)
		}
	}
}

// Stats returns the number of channels with subscribers and of subscriptions.
func (h *Hub) Stats() (channels, subscriptions int) {
	h.mu.RLock()
	defer h.mu.RUnlock()
	for _, subscribers := range h.channels {
		subscriptions += len(subscribers)
	}
	return len(h.channels), subscriptions
}
