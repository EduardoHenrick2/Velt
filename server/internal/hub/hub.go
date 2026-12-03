// server/internal/hub/hub.go
package hub

import (
	"context"
	"errors"
	"log"
	"sort"
	"sync"
	"sync/atomic"

	"velt/server/internal/models"
	"velt/server/internal/roompass"
)

// Errors returned by Hub operations.
var (
	ErrRoomFull       = errors.New("room is full")
	ErrDuplicateUser  = errors.New("user id already in room")
	ErrTargetNotFound = errors.New("target not found in room")
	ErrReservedType   = errors.New("message type is reserved for the server")
	ErrTooManyRooms   = errors.New("room limit reached")
	// ErrNotInRoom: a room switch from a client that is no longer registered
	// (it left, or a newer connection of the same account replaced it).
	ErrNotInRoom = errors.New("client is not in a room")
	// ErrWrongPassword covers every password mismatch: wrong password, missing
	// password on a protected room, and a password sent to an open room. The
	// cases are deliberately indistinguishable (protocol.md, code 4004).
	ErrWrongPassword = errors.New("wrong room password")
	// ErrBusy means the join could not be decided in time (hashing capacity
	// exhausted, or the room kept changing). The client may retry later.
	ErrBusy = errors.New("server busy")
)

// joinAttempts bounds how often Join re-reads a room that changed (emptied and
// recreated) while a password was being checked outside the lock.
const joinAttempts = 3

// Client is one connected participant. The WebSocket handler owns the
// connection and drains Send; the hub only enqueues into it.
type Client struct {
	ID       string
	Nickname string
	Room     string

	// Send is buffered. The hub never blocks on it: if it is full the message
	// is dropped. The hub closes it when the client leaves.
	Send chan []byte

	// Replace makes a join with an id already in the room take that id over
	// instead of failing with ErrDuplicateUser. Set for authenticated
	// connections, whose id is the account id (protocol.md, "Autenticação").
	Replace bool

	// Scope is the owner of the room the client joins: the id of the server
	// whose voice channel is the room ("" = unknown, e.g. anonymous mode). It
	// is read once, by Join, to label a room it creates; RoomObserver only
	// hears about labeled rooms. Set it before Join.
	Scope string

	// SessionID is the login session (JWT "sid") of an authenticated
	// connection, "" otherwise. CloseSession uses it.
	SessionID string

	dropped   atomic.Uint64
	closeCode atomic.Int32 // WebSocket close code to send when Send closes (0 = normal)
}

// CloseCode returns the code the connection must close with once Send is
// closed: 0 for a normal close, or the code the hub set when it removed the
// client (models.CloseSessionReplaced or models.CloseChannelRemoved).
func (c *Client) CloseCode() int { return int(c.closeCode.Load()) }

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
	rooms    map[string]*room // room name -> room
	maxRooms int              // 0 = unlimited
	hasher   *roompass.Hasher
	observer RoomObserver // nil = nobody listens
}

// room is one call. pass is nil for an open room; otherwise it is the digest
// set by whoever created the room. pass never changes during the room's life,
// so its pointer identifies this incarnation of the room. scope is the
// room's owner (see Client.Scope), "" when unknown.
type room struct {
	clients map[string]*Client // userID -> client
	pass    *roompass.Digest
	scope   string
}

// Member is one participant of a room, as reported to a RoomObserver.
type Member struct {
	ID       string
	Nickname string
}

// RoomState is the full participant list of a room right after it changed.
type RoomState struct {
	Room  string
	Scope string // never empty: unlabeled rooms are not reported
	// Members is sorted by ID; empty when the room emptied (and was removed).
	Members []Member
}

// RoomObserver hears every change of a labeled room's participants: join,
// leave, switch in or out, and replacement by a newer connection of the same
// account (the list may then repeat). It runs with the hub's write lock held,
// so per room the calls arrive in the order of the changes. It must not block
// and must not call back into the Hub.
type RoomObserver func(RoomState)

// Option configures a Hub.
type Option func(*Hub)

// WithRoomObserver registers fn to hear about participant changes of rooms
// with a Scope (protocol.md, "voice_state").
func WithRoomObserver(fn RoomObserver) Option {
	return func(h *Hub) { h.observer = fn }
}

// notifyLocked reports the room's current participants to the observer. r is
// nil when the room was just removed. The caller holds h.mu for writing.
func (h *Hub) notifyLocked(name, scope string, r *room) {
	if h.observer == nil || scope == "" {
		return
	}
	members := []Member{}
	if r != nil {
		members = make([]Member, 0, len(r.clients))
		for id, c := range r.clients {
			members = append(members, Member{ID: id, Nickname: c.Nickname})
		}
		sort.Slice(members, func(i, j int) bool { return members[i].ID < members[j].ID })
	}
	h.observer(RoomState{Room: name, Scope: scope, Members: members})
}

// WithMaxRooms limits how many rooms can exist at once (0 = unlimited). Joining
// an existing room is always allowed; only creating a new one is refused.
func WithMaxRooms(n int) Option {
	return func(h *Hub) { h.maxRooms = n }
}

// WithPasswordHasher sets the hasher for room passwords. The default uses
// roompass.DefaultIterations; tests pass a cheap one.
func WithPasswordHasher(hasher *roompass.Hasher) Option {
	return func(h *Hub) { h.hasher = hasher }
}

// New creates an empty hub.
func New(opts ...Option) *Hub {
	h := &Hub{rooms: make(map[string]*room)}
	for _, opt := range opts {
		opt(h)
	}
	if h.hasher == nil {
		h.hasher = roompass.NewHasher(0, 0)
	}
	return h
}

// Join registers the client in an open room (no password). See JoinWithPassword.
func (h *Hub) Join(c *Client) error {
	return h.JoinWithPassword(context.Background(), c, "")
}

// JoinWithPassword registers the client, sends it the current room members and
// announces it to the rest of the room. It fails with ErrWrongPassword,
// ErrRoomFull, ErrDuplicateUser, ErrTooManyRooms or ErrBusy without changing
// any state. ctx bounds the wait for a password-hashing slot.
//
// Password (protocol.md, "Senha da sala"): whoever creates the room sets it;
// "" means an open room. Later joins must send exactly the same password, and
// a password sent to an open room is refused too. The password is checked
// before capacity, so a caller without it learns nothing about who is inside.
//
// Hashing is slow, so it runs outside the lock: Join reads the room's digest,
// checks or derives outside the lock, then commits only if the room still has
// that same digest. A digest that matched our password is also a valid digest
// for recreating the room if it emptied in the meantime.
//
// State sync (protocol.md, "Connection Handshake & State Sync"): the new
// client first receives one user-joined per existing member, then the others
// receive its user-joined. Everything happens under a single write lock, so
// each pair of users learns about each other exactly once: a concurrent Join
// is either fully before this one (included in the sync) or fully after it
// (announced by its own broadcast). All sends are non-blocking, so holding the
// lock here is cheap (at most MaxRoomUsers-1 small enqueues).
func (h *Hub) JoinWithPassword(ctx context.Context, c *Client, password string) error {
	for attempt := 0; attempt < joinAttempts; attempt++ {
		pass, err := h.digestFor(ctx, c.Room, password)
		if err != nil {
			return err
		}
		err = h.commitJoin(c, pass)
		if !errors.Is(err, errRoomChanged) {
			return err
		}
	}
	return ErrBusy
}

// errRoomChanged: the room was recreated with another password between the
// check and the commit. Join reads it again.
var errRoomChanged = errors.New("room changed during join")

// digestFor returns the digest the room must have for this password to be
// accepted: the room's own digest when it exists and matches, a new digest
// when the room does not exist yet, or nil for an open room.
func (h *Hub) digestFor(ctx context.Context, name, password string) (*roompass.Digest, error) {
	h.mu.RLock()
	r := h.rooms[name]
	exists := r != nil
	var current *roompass.Digest
	if exists {
		current = r.pass
	}
	h.mu.RUnlock()

	switch {
	case exists && current == nil:
		if password != "" {
			return nil, ErrWrongPassword
		}
		return nil, nil
	case exists:
		ok, err := h.hasher.Verify(ctx, current, password)
		if err != nil {
			return nil, ErrBusy
		}
		if !ok {
			return nil, ErrWrongPassword
		}
		return current, nil
	case password == "":
		return nil, nil
	default:
		d, err := h.hasher.Hash(ctx, password)
		if err != nil {
			return nil, ErrBusy
		}
		return d, nil
	}
}

func (h *Hub) commitJoin(c *Client, pass *roompass.Digest) error {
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

	r := h.rooms[c.Room]
	if r == nil {
		if h.maxRooms > 0 && len(h.rooms) >= h.maxRooms {
			return ErrTooManyRooms
		}
		r = &room{clients: make(map[string]*Client), pass: pass, scope: c.Scope}
		h.rooms[c.Room] = r
	} else if r.pass != pass {
		return errRoomChanged
	}
	old, exists := r.clients[c.ID]
	if exists && !c.Replace {
		return ErrDuplicateUser
	}
	// A replacement frees the old seat, so it never makes the room "full".
	if !exists && len(r.clients) >= models.MaxRoomUsers {
		return ErrRoomFull
	}
	if r.scope == "" {
		r.scope = c.Scope // created before the owner could be resolved
	}
	if exists {
		h.evictLocked(r, old)
	}
	admitLocked(r, c, c.Room, joinedData)
	h.notifyLocked(c.Room, r.scope, r)
	return nil
}

// admitLocked seats c in r: first the state sync (one user-joined per member
// already there, only to c), then c's registration, then the announcement to
// the others. roomName is the room's name, used in the sync messages.
// joinedData is c's own encoded user-joined (nil if it could not be built).
// The caller holds h.mu for writing.
func admitLocked(r *room, c *Client, roomName string, joinedData []byte) {
	for id, peer := range r.clients {
		msg, err := models.NewUserJoined(roomName, id, peer.Nickname)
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

	r.clients[c.ID] = c

	if joinedData != nil {
		for id, peer := range r.clients {
			if id != c.ID {
				enqueue(peer, joinedData)
			}
		}
	}
}

// SwitchRoom moves a connected client to another room without closing its
// connection (protocol.md, "Troca de canal"). The destination is checked like
// a new join (password, then duplicate id and capacity) and nothing changes if
// it is refused: the client stays in its current room and the caller closes the
// connection with the matching code, as for a refused join.
//
// On success, under one write lock: the old room receives channel_switch and
// then user-left for c, c receives the completion notice (first, before the
// sync) and the destination's state sync, and the destination's members
// receive user-joined for c. Switching to the current room only sends the
// completion notice.
//
// c.Room is rewritten here, under the write lock. Everywhere else it is read
// under h.mu or by the single goroutine that calls Route and SwitchRoom (the
// connection's read loop), so there is no race.
func (h *Hub) SwitchRoom(ctx context.Context, c *Client, to, password string) error {
	return h.SwitchRoomScoped(ctx, c, to, "", password)
}

// SwitchRoomScoped is SwitchRoom with the destination's owner (see
// Client.Scope), used to label the destination if the switch creates it.
func (h *Hub) SwitchRoomScoped(ctx context.Context, c *Client, to, scope, password string) error {
	for attempt := 0; attempt < joinAttempts; attempt++ {
		var pass *roompass.Digest
		if to != c.Room {
			var err error
			if pass, err = h.digestFor(ctx, to, password); err != nil {
				return err
			}
		}
		err := h.commitSwitch(c, to, scope, pass)
		if !errors.Is(err, errRoomChanged) {
			return err
		}
	}
	return ErrBusy
}

func (h *Hub) commitSwitch(c *Client, to, scope string, pass *roompass.Digest) error {
	h.mu.Lock()
	defer h.mu.Unlock()

	from := c.Room
	src := h.rooms[from]
	if src == nil || src.clients[c.ID] != c {
		return ErrNotInRoom // already left or replaced by a newer connection
	}

	done, err := models.NewChannelSwitchDone(to, c.ID, c.Nickname)
	if err != nil {
		return err
	}
	doneData, err := done.Bytes()
	if err != nil {
		return err
	}
	if to == from {
		enqueue(c, doneData)
		return nil
	}

	// Validate the destination before changing anything.
	dst := h.rooms[to]
	var old *Client
	if dst == nil {
		freed := 0
		if len(src.clients) == 1 {
			freed = 1 // our old room disappears when we leave it
		}
		if h.maxRooms > 0 && len(h.rooms)-freed >= h.maxRooms {
			return ErrTooManyRooms
		}
	} else {
		if dst.pass != pass {
			return errRoomChanged
		}
		var exists bool
		old, exists = dst.clients[c.ID]
		if exists && !c.Replace {
			return ErrDuplicateUser
		}
		if !exists && len(dst.clients) >= models.MaxRoomUsers {
			return ErrRoomFull
		}
	}

	// Leave the old room: channel_switch, then the usual user-left.
	delete(src.clients, c.ID)
	if len(src.clients) == 0 {
		delete(h.rooms, from)
		h.notifyLocked(from, src.scope, nil)
	} else {
		h.notifyLocked(from, src.scope, src)
		var notice, left []byte
		if m, err := models.NewChannelSwitchLeft(from, c.ID, c.Nickname); err != nil {
			log.Printf("hub: build channel_switch: %v", err)
		} else if notice, err = m.Bytes(); err != nil {
			log.Printf("hub: encode channel_switch: %v", err)
			notice = nil
		}
		if m, err := models.NewUserLeft(from, c.ID); err != nil {
			log.Printf("hub: build user-left: %v", err)
		} else if left, err = m.Bytes(); err != nil {
			log.Printf("hub: encode user-left: %v", err)
			left = nil
		}
		for _, peer := range src.clients {
			if notice != nil {
				enqueue(peer, notice)
			}
			if left != nil {
				enqueue(peer, left)
			}
		}
	}

	// Join the new room.
	if dst == nil {
		dst = &room{clients: make(map[string]*Client), pass: pass, scope: scope}
		h.rooms[to] = dst
	} else if dst.scope == "" {
		dst.scope = scope
	}
	if old != nil {
		h.evictLocked(dst, old)
	}
	c.Room = to
	enqueue(c, doneData) // first thing the client reads from the new room

	var joinedData []byte
	if joined, err := models.NewUserJoined(to, c.ID, c.Nickname); err != nil {
		log.Printf("hub: build user-joined: %v", err)
	} else if joinedData, err = joined.Bytes(); err != nil {
		log.Printf("hub: encode user-joined: %v", err)
		joinedData = nil
	}
	admitLocked(dst, c, to, joinedData)
	h.notifyLocked(to, dst.scope, dst)
	return nil
}

// evictLocked removes old from the room because a newer connection of the same
// account is taking its id: it tells old's connection to close with
// CloseSessionReplaced and tells the others that the id left, so they drop the
// peer connection they had with it. The joiner is announced right after, as a
// fresh user-joined. The caller holds h.mu for writing.
func (h *Hub) evictLocked(r *room, old *Client) {
	delete(r.clients, old.ID)
	old.closeCode.Store(models.CloseSessionReplaced)
	close(old.Send)
	left, err := models.NewUserLeft(old.Room, old.ID)
	if err != nil {
		log.Printf("hub: build user-left: %v", err)
		return
	}
	data, err := left.Bytes()
	if err != nil {
		log.Printf("hub: encode user-left: %v", err)
		return
	}
	for _, peer := range r.clients {
		enqueue(peer, data)
	}
}

// CloseScope ends every room labeled with scope (the voice rooms of a deleted
// server): each client is removed and its connection closes with
// models.CloseChannelRemoved. Nobody is left to tell, so no user-left is sent;
// the observer hears each room empty. It returns how many clients were removed.
func (h *Hub) CloseScope(scope string) int {
	if scope == "" {
		return 0
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	removed := 0
	for name, r := range h.rooms {
		if r.scope != scope {
			continue
		}
		for id, c := range r.clients {
			delete(r.clients, id)
			c.closeCode.Store(models.CloseChannelRemoved)
			close(c.Send)
			removed++
		}
		delete(h.rooms, name)
		h.notifyLocked(name, scope, nil)
	}
	return removed
}

// CloseSession disconnects every client of a revoked login session
// (protocol.md, "Sessão e renovação"): each one is removed, its connection
// closes with models.CloseUnauthorized, and its room gets user-left as for a
// normal exit. An empty sid (tokens without a session) matches nothing. It
// returns how many clients were removed.
func (h *Hub) CloseSession(sid string) int {
	if sid == "" {
		return 0
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	removed := 0
	for name, r := range h.rooms {
		changed := false
		for id, c := range r.clients {
			if c.SessionID != sid {
				continue
			}
			delete(r.clients, id)
			c.closeCode.Store(models.CloseUnauthorized)
			close(c.Send)
			removed++
			changed = true
			if m, err := models.NewUserLeft(name, id); err == nil {
				if data, err := m.Bytes(); err == nil {
					for _, peer := range r.clients {
						enqueue(peer, data)
					}
				}
			}
		}
		switch {
		case !changed:
		case len(r.clients) == 0:
			delete(h.rooms, name)
			h.notifyLocked(name, r.scope, nil)
		default:
			h.notifyLocked(name, r.scope, r)
		}
	}
	return removed
}

// Leave removes the client, closes its Send channel and announces the exit.
// It is safe to call more than once.
func (h *Hub) Leave(c *Client) {
	h.mu.Lock()
	r := h.rooms[c.Room]
	// Compare pointers so a stale client never evicts a newer one with the same ID.
	if r == nil || r.clients[c.ID] != c {
		h.mu.Unlock()
		return
	}
	delete(r.clients, c.ID)
	if len(r.clients) == 0 {
		// The password goes with the room: the next person to arrive creates a
		// new room and sets a new one.
		delete(h.rooms, c.Room)
		h.notifyLocked(c.Room, r.scope, nil)
	} else {
		h.notifyLocked(c.Room, r.scope, r)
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
	// channel_switch is a request handled by SwitchRoom, never relayed.
	if msg.Type == models.TypeUserJoined || msg.Type == models.TypeUserLeft || msg.Type == models.TypeChannelSwitch {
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
		clients += len(r.clients)
	}
	return len(h.rooms), clients
}

func (h *Hub) broadcast(roomName, exceptID string, msg *models.Message) {
	data, err := msg.Bytes()
	if err != nil {
		log.Printf("hub: encode %s: %v", msg.Type, err)
		return
	}
	h.broadcastRaw(roomName, exceptID, data)
}

func (h *Hub) broadcastRaw(roomName, exceptID string, data []byte) {
	h.mu.RLock()
	defer h.mu.RUnlock()
	r := h.rooms[roomName]
	if r == nil {
		return
	}
	for id, peer := range r.clients {
		if id == exceptID {
			continue
		}
		enqueue(peer, data)
	}
}

func (h *Hub) sendTo(roomName, targetID string, data []byte) error {
	h.mu.RLock()
	defer h.mu.RUnlock()
	r := h.rooms[roomName]
	if r == nil {
		return ErrTargetNotFound
	}
	peer, ok := r.clients[targetID]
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
