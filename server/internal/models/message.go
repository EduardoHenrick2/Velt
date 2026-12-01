// server/internal/models/message.go
package models

import (
	"encoding/json"
	"errors"
	"fmt"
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
	case TypeOffer, TypeAnswer, TypeCandidate, TypeUserJoined, TypeUserLeft, TypeChat:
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
	return nil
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

func newEvent(t MessageType, room, sender string, payload any) (*Message, error) {
	raw, err := json.Marshal(payload)
	if err != nil {
		return nil, err
	}
	return &Message{Type: t, Room: room, Sender: sender, Payload: raw}, nil
}
