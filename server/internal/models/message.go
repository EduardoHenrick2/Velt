// server/internal/models/message.go
package models

import (
	"encoding/json"
	"errors"
	"fmt"
	"strings"
)

// MessageType identifies the kind of message, as defined in .kiro/specs/protocol.md.
type MessageType string

const (
	// Directed signaling (target is required).
	TypeOffer     MessageType = "offer"
	TypeAnswer    MessageType = "answer"
	TypeCandidate MessageType = "candidate"

	// Room events (broadcast to everyone except sender).
	TypeUserJoined MessageType = "user-joined"
	TypeUserLeft   MessageType = "user-left"

	// Chat (optional, broadcast).
	TypeChat MessageType = "chat"

	// Room switch. Client to server: a request to move this connection to
	// another room. Server to client: the completion notice (to the one who
	// moved) and the "left for another channel" notice (to the old room).
	TypeChannelSwitch MessageType = "channel_switch"
)

// IsSignaling reports whether the type is a directed WebRTC signaling message.
func (t MessageType) IsSignaling() bool {
	switch t {
	case TypeOffer, TypeAnswer, TypeCandidate:
		return true
	}
	return false
}

// IsKnown reports whether the type is defined by the protocol.
func (t MessageType) IsKnown() bool {
	switch t {
	case TypeOffer, TypeAnswer, TypeCandidate, TypeUserJoined, TypeUserLeft, TypeChat, TypeChannelSwitch:
		return true
	}
	return false
}

// Message is the JSON envelope exchanged between client and server.
// Payload stays raw: the server only routes, it never inspects SDP or ICE data.
type Message struct {
	Type    MessageType     `json:"type"`
	Room    string          `json:"room"`
	Sender  string          `json:"sender"`
	Target  string          `json:"target,omitempty"`
	Payload json.RawMessage `json:"payload,omitempty"`
}

// Validation errors returned by Validate and ParseMessage.
var (
	ErrInvalidJSON     = errors.New("invalid json")
	ErrUnknownType     = errors.New("unknown message type")
	ErrMissingRoom     = errors.New("missing room")
	ErrMissingSender   = errors.New("missing sender")
	ErrMissingTarget   = errors.New("missing target for signaling message")
	ErrPayloadTooLarge = errors.New("payload too large")
	ErrFieldTooLong    = errors.New("field too long")
	ErrInvalidChat     = errors.New("invalid chat payload")
	ErrInvalidSwitch   = errors.New("invalid channel_switch payload")
)

// Validate checks the message against the protocol contract.
func (m *Message) Validate() error {
	if !m.Type.IsKnown() {
		return fmt.Errorf("%w: %q", ErrUnknownType, m.Type)
	}
	if m.Room == "" {
		return ErrMissingRoom
	}
	if m.Sender == "" {
		return ErrMissingSender
	}
	if len(m.Room) > MaxIDLength || len(m.Sender) > MaxIDLength || len(m.Target) > MaxIDLength {
		return ErrFieldTooLong
	}
	if m.Type.IsSignaling() && m.Target == "" {
		return ErrMissingTarget
	}
	if len(m.Payload) > MaxPayloadSize {
		return ErrPayloadTooLarge
	}
	if m.Type == TypeChat {
		normalized, err := normalizeChat(m.Payload)
		if err != nil {
			return err
		}
		m.Payload = normalized
	}
	if m.Type == TypeChannelSwitch {
		normalized, err := normalizeChannelSwitch(m.Payload)
		if err != nil {
			return err
		}
		m.Payload = normalized
	}
	return nil
}

// normalizeChannelSwitch checks a channel_switch request ({"to": string,
// "password": string optional}) and re-encodes it with only those fields. `to`
// follows the rules of the `room` connection parameter: trimmed, 1 to
// MaxIDLength bytes. The password is kept as sent, like the connection one.
func normalizeChannelSwitch(raw json.RawMessage) (json.RawMessage, error) {
	if len(raw) == 0 {
		return nil, ErrInvalidSwitch
	}
	var in ChannelSwitchRequest
	if err := json.Unmarshal(raw, &in); err != nil {
		return nil, fmt.Errorf("%w: %v", ErrInvalidSwitch, err)
	}
	in.To = strings.TrimSpace(in.To)
	if in.To == "" || len(in.To) > MaxIDLength {
		return nil, fmt.Errorf("%w: to must have 1 to %d bytes", ErrInvalidSwitch, MaxIDLength)
	}
	if len(in.Password) > MaxPasswordLength {
		return nil, fmt.Errorf("%w: password too long", ErrInvalidSwitch)
	}
	out, err := json.Marshal(in)
	if err != nil {
		return nil, fmt.Errorf("%w: %v", ErrInvalidSwitch, err)
	}
	return out, nil
}

// normalizeChat checks the chat payload against protocol.md
// ({"message": string, "timestamp": number}) and re-encodes it with only those
// two fields, so the server never relays data other clients do not expect.
// Chat is the only payload the server inspects: SDP and ICE stay opaque.
func normalizeChat(raw json.RawMessage) (json.RawMessage, error) {
	if len(raw) == 0 {
		return nil, ErrInvalidChat
	}
	var in struct {
		Message   *string  `json:"message"`
		Timestamp *float64 `json:"timestamp"`
	}
	if err := json.Unmarshal(raw, &in); err != nil {
		return nil, fmt.Errorf("%w: %v", ErrInvalidChat, err)
	}
	if in.Message == nil || in.Timestamp == nil {
		return nil, fmt.Errorf("%w: message and timestamp are required", ErrInvalidChat)
	}
	out, err := json.Marshal(struct {
		Message   string  `json:"message"`
		Timestamp float64 `json:"timestamp"`
	}{*in.Message, *in.Timestamp})
	if err != nil {
		return nil, fmt.Errorf("%w: %v", ErrInvalidChat, err)
	}
	return out, nil
}

// ParseMessage decodes and validates a raw WebSocket frame.
func ParseMessage(data []byte) (*Message, error) {
	var m Message
	if err := json.Unmarshal(data, &m); err != nil {
		return nil, fmt.Errorf("%w: %v", ErrInvalidJSON, err)
	}
	if err := m.Validate(); err != nil {
		return nil, err
	}
	return &m, nil
}

// Bytes encodes the message for sending.
func (m *Message) Bytes() ([]byte, error) {
	return json.Marshal(m)
}

// NewUserJoined builds a user-joined broadcast.
func NewUserJoined(room, userID, nickname string) (*Message, error) {
	return newEvent(TypeUserJoined, room, userID, UserJoinedPayload{UserID: userID, Nickname: nickname})
}

// NewUserLeft builds a user-left broadcast.
func NewUserLeft(room, userID string) (*Message, error) {
	return newEvent(TypeUserLeft, room, userID, UserLeftPayload{UserID: userID})
}

// NewChannelSwitchDone builds the completion notice for the client that moved:
// room is the new room, `to` repeats it so the client can match the notice.
func NewChannelSwitchDone(room, userID, nickname string) (*Message, error) {
	return newEvent(TypeChannelSwitch, room, userID,
		ChannelSwitchPayload{UserID: userID, Nickname: nickname, To: room})
}

// NewChannelSwitchLeft builds the notice for the room a user left by switching.
// It never names the destination.
func NewChannelSwitchLeft(room, userID, nickname string) (*Message, error) {
	return newEvent(TypeChannelSwitch, room, userID,
		ChannelSwitchPayload{UserID: userID, Nickname: nickname})
}

func newEvent(t MessageType, room, sender string, payload any) (*Message, error) {
	raw, err := json.Marshal(payload)
	if err != nil {
		return nil, err
	}
	return &Message{Type: t, Room: room, Sender: sender, Payload: raw}, nil
}
