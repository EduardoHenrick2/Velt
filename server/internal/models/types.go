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

// WebSocket timing used by the handler.
const (
	WriteWait  = 10 * time.Second
	PongWait   = 60 * time.Second
	PingPeriod = (PongWait * 9) / 10
)

// WebSocket close codes (application range 4000-4999).
const (
	CloseRoomFull        = 4001
	CloseDuplicateUser   = 4002
	CloseInvalidProtocol = 4003
	CloseWrongPassword   = 4004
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
