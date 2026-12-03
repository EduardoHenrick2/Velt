// server/internal/livekit/token.go
//
// Package livekit generates LiveKit AccessToken JWTs (HS256) using only the Go
// standard library.
package livekit

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"
)

// DefaultTTL is the lifetime of an issued LiveKit room token when no custom
// duration is provided.
const DefaultTTL = 6 * time.Hour

// ErrNotConfigured is returned when LiveKit credentials or URL are missing.
var ErrNotConfigured = errors.New("livekit is not configured")

var encodedJWTHeader = base64.RawURLEncoding.EncodeToString([]byte(`{"alg":"HS256","typ":"JWT"}`))

// VideoGrant defines the LiveKit room permissions embedded in the "video" claim.
type VideoGrant struct {
	RoomJoin     bool   `json:"roomJoin"`
	Room         string `json:"room"`
	CanPublish   bool   `json:"canPublish"`
	CanSubscribe bool   `json:"canSubscribe"`
}

// Claims represents the JWT payload for a LiveKit AccessToken.
type Claims struct {
	Issuer    string     `json:"iss"`
	Subject   string     `json:"sub"`
	Name      string     `json:"name,omitempty"`
	NotBefore int64      `json:"nbf"`
	ExpiresAt int64      `json:"exp"`
	Video     VideoGrant `json:"video"`
}

// Generator issues HS256 LiveKit AccessTokens for voice rooms.
type Generator struct {
	url       string
	apiKey    string
	apiSecret []byte
	ttl       time.Duration
	now       func() time.Time
}

// NewGenerator creates a LiveKit token generator. If ttl <= 0, DefaultTTL is used.
func NewGenerator(url, apiKey, apiSecret string, ttl time.Duration) *Generator {
	if ttl <= 0 {
		ttl = DefaultTTL
	}
	return &Generator{
		url:       strings.TrimRight(strings.TrimSpace(url), "/"),
		apiKey:    strings.TrimSpace(apiKey),
		apiSecret: []byte(strings.TrimSpace(apiSecret)),
		ttl:       ttl,
		now:       time.Now,
	}
}

// Enabled reports whether the generator has a URL, API key, and API secret.
func (g *Generator) Enabled() bool {
	return g != nil && g.url != "" && g.apiKey != "" && len(g.apiSecret) > 0
}

// URL returns the configured LiveKit server WebSocket URL.
func (g *Generator) URL() string {
	if g == nil {
		return ""
	}
	return g.url
}

// WithClock overrides the clock used for nbf/exp claims (useful in tests).
func (g *Generator) WithClock(now func() time.Time) *Generator {
	if now != nil {
		g.now = now
	}
	return g
}

// IssueRoomToken signs a LiveKit AccessToken granting roomJoin, canPublish, and
// canSubscribe for the specified room and user identity.
func (g *Generator) IssueRoomToken(userID, username, room string) (string, error) {
	if !g.Enabled() {
		return "", ErrNotConfigured
	}
	return SignToken(g.apiKey, g.apiSecret, userID, username, room, g.now(), g.ttl)
}

// SignToken creates a signed HS256 LiveKit JWT with standard claims and VideoGrant.
func SignToken(apiKey string, apiSecret []byte, userID, username, room string, now time.Time, ttl time.Duration) (string, error) {
	if apiKey == "" || len(apiSecret) == 0 {
		return "", ErrNotConfigured
	}
	if userID == "" {
		return "", errors.New("userID is required")
	}
	if room == "" {
		return "", errors.New("room is required")
	}
	if ttl <= 0 {
		ttl = DefaultTTL
	}

	claims := Claims{
		Issuer:    apiKey,
		Subject:   userID,
		Name:      username,
		NotBefore: now.Unix(),
		ExpiresAt: now.Add(ttl).Unix(),
		Video: VideoGrant{
			RoomJoin:     true,
			Room:         room,
			CanPublish:   true,
			CanSubscribe: true,
		},
	}

	payloadBytes, err := json.Marshal(claims)
	if err != nil {
		return "", fmt.Errorf("marshal livekit claims: %w", err)
	}
	encodedPayload := base64.RawURLEncoding.EncodeToString(payloadBytes)
	signingInput := encodedJWTHeader + "." + encodedPayload

	mac := hmac.New(sha256.New, apiSecret)
	_, _ = mac.Write([]byte(signingInput))
	signature := base64.RawURLEncoding.EncodeToString(mac.Sum(nil))

	return signingInput + "." + signature, nil
}
