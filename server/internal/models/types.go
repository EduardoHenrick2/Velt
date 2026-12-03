// server/internal/models/types.go
package models

import "time"

// Limits shared by the hub and the WebSocket handler.
const (
	// MaxRoomUsers is the mesh limit: N*(N-1) connections do not scale past this.
	MaxRoomUsers = 6

	// SendBufferSize is the per-client outbound channel capacity (protocol: >= 256).
	SendBufferSize = 256

	// MaxIDLength bounds room, sender, target and nickname lengths.
	MaxIDLength = 64

	// MaxPasswordLength bounds the room password in bytes ("" = open room).
	MaxPasswordLength = 64

	// MaxPayloadSize bounds the raw payload in bytes (SDP offers are a few KB).
	MaxPayloadSize = 64 * 1024

	// MaxMessageSize bounds a whole WebSocket frame in bytes.
	MaxMessageSize = MaxPayloadSize + 1024
)

// WebSocket timing used by the handler. A dead connection (network drop with no
// FIN) holds its seat in the room until PongWait runs out, so it is kept short:
// two pings can be lost before the seat is freed. Browsers answer pings in the
// network stack, so a busy or throttled page does not delay the pong.
const (
	WriteWait  = 10 * time.Second
	PongWait   = 25 * time.Second
	PingPeriod = 10 * time.Second
)

// WebSocket close codes (application range 4000-4999).
const (
	CloseRoomFull        = 4001
	CloseDuplicateUser   = 4002
	CloseInvalidProtocol = 4003
	CloseWrongPassword   = 4004
	// CloseUnauthorized: missing, invalid or expired account token.
	CloseUnauthorized = 4005
	// CloseSessionReplaced: another connection of the same account took this
	// connection's place in the room.
	CloseSessionReplaced = 4006
	// CloseChannelRemoved: the server that owns the voice room was deleted.
	CloseChannelRemoved = 4007
)

// Brute-force limit for room passwords: each client IP may get the password
// wrong PasswordFailureBurst times, then once every PasswordFailureInterval.
// Over the limit, joins that carry a password are refused with 1013 before
// any check, so the answer reveals nothing about the password.
const (
	PasswordFailureBurst    = 5
	PasswordFailureInterval = 30 * time.Second
)

// UserJoinedPayload is the payload of user-joined.
type UserJoinedPayload struct {
	UserID   string `json:"userId"`
	Nickname string `json:"nickname"`
}

// Per-connection limit on room switches (channel_switch requests): a burst of
// SwitchBurst, then SwitchRate per second. Over the limit the connection is
// closed with 1013, since a dropped request would leave the client waiting.
const (
	SwitchRate  = 2.0
	SwitchBurst = 4
)

// UserLeftPayload is the payload of user-left.
type UserLeftPayload struct {
	UserID string `json:"userId"`
}

// SDPPayload is the payload of offer and answer.
type SDPPayload struct {
	SDP string `json:"sdp"`
}

// CandidatePayload is the payload of candidate.
type CandidatePayload struct {
	Candidate     string `json:"candidate"`
	SDPMid        string `json:"sdpMid"`
	SDPMLineIndex int    `json:"sdpMLineIndex"`
}

// ChatPayload is the payload of chat.
type ChatPayload struct {
	Message   string `json:"message"`
	Timestamp int64  `json:"timestamp"`
}

// ChannelSwitchRequest is the payload a client sends in channel_switch to move
// its connection to another room. Password is empty for an open room.
type ChannelSwitchRequest struct {
	To       string `json:"to"`
	Password string `json:"password,omitempty"`
}

// ChannelSwitchPayload is the payload of the channel_switch the server sends.
// To the client that moved (completion notice) it carries To; to the room it
// left it does not, so the destination id is never revealed to third parties.
type ChannelSwitchPayload struct {
	UserID   string `json:"userId"`
	Nickname string `json:"nickname"`
	To       string `json:"to,omitempty"`
}
