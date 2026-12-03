// server/internal/livekit/token_test.go
package livekit

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"
)

func TestGeneratorIssueRoomTokenValidJWT(t *testing.T) {
	fixedNow := time.Date(2026, 5, 1, 12, 0, 0, 0, time.UTC)
	gen := NewGenerator("wss://livekit.velt.example.com/", "devkey", "secret-key-123", 2*time.Hour).
		WithClock(func() time.Time { return fixedNow })

	if !gen.Enabled() {
		t.Fatal("expected generator to be enabled")
	}
	if gen.URL() != "wss://livekit.velt.example.com" {
		t.Fatalf("unexpected URL: %q", gen.URL())
	}

	tok, err := gen.IssueRoomToken("user-123", "Alice", "channel-abc")
	if err != nil {
		t.Fatalf("IssueRoomToken failed: %v", err)
	}

	parts := strings.Split(tok, ".")
	if len(parts) != 3 {
		t.Fatalf("expected 3 JWT segments, got %d", len(parts))
	}

	// Verify header
	headerBytes, err := base64.RawURLEncoding.DecodeString(parts[0])
	if err != nil {
		t.Fatalf("decode header: %v", err)
	}
	var header map[string]string
	if err := json.Unmarshal(headerBytes, &header); err != nil {
		t.Fatalf("unmarshal header: %v", err)
	}
	if header["alg"] != "HS256" || header["typ"] != "JWT" {
		t.Fatalf("unexpected header: %+v", header)
	}

	// Verify HMAC-SHA256 signature
	signingInput := parts[0] + "." + parts[1]
	mac := hmac.New(sha256.New, []byte("secret-key-123"))
	_, _ = mac.Write([]byte(signingInput))
	expectedSig := base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
	if !hmac.Equal([]byte(parts[2]), []byte(expectedSig)) {
		t.Fatalf("signature mismatch: got %q, want %q", parts[2], expectedSig)
	}

	// Verify claims
	payloadBytes, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		t.Fatalf("decode payload: %v", err)
	}
	var claims Claims
	if err := json.Unmarshal(payloadBytes, &claims); err != nil {
		t.Fatalf("unmarshal claims: %v", err)
	}

	if claims.Issuer != "devkey" {
		t.Errorf("iss = %q, want %q", claims.Issuer, "devkey")
	}
	if claims.Subject != "user-123" {
		t.Errorf("sub = %q, want %q", claims.Subject, "user-123")
	}
	if claims.Name != "Alice" {
		t.Errorf("name = %q, want %q", claims.Name, "Alice")
	}
	if claims.NotBefore != fixedNow.Unix() {
		t.Errorf("nbf = %d, want %d", claims.NotBefore, fixedNow.Unix())
	}
	if claims.ExpiresAt != fixedNow.Add(2*time.Hour).Unix() {
		t.Errorf("exp = %d, want %d", claims.ExpiresAt, fixedNow.Add(2*time.Hour).Unix())
	}
	if !claims.Video.RoomJoin || claims.Video.Room != "channel-abc" || !claims.Video.CanPublish || !claims.Video.CanSubscribe {
		t.Errorf("unexpected video grant: %+v", claims.Video)
	}
}

func TestGeneratorDisabledWhenIncomplete(t *testing.T) {
	cases := []struct {
		name      string
		url       string
		apiKey    string
		apiSecret string
	}{
		{"all empty", "", "", ""},
		{"missing url", "", "key", "secret"},
		{"missing key", "wss://lk.example.com", "", "secret"},
		{"missing secret", "wss://lk.example.com", "key", ""},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			gen := NewGenerator(tc.url, tc.apiKey, tc.apiSecret, 0)
			if gen.Enabled() {
				t.Fatal("expected generator to be disabled")
			}
			_, err := gen.IssueRoomToken("user-1", "Alice", "room-1")
			if !errors.Is(err, ErrNotConfigured) {
				t.Fatalf("expected ErrNotConfigured, got %v", err)
			}
		})
	}
}

func TestSignTokenRejectsEmptyUserOrRoom(t *testing.T) {
	now := time.Unix(1700000000, 0)
	if _, err := SignToken("key", []byte("secret"), "", "Alice", "room-1", now, time.Hour); err == nil {
		t.Fatal("expected error for empty userID")
	}
	if _, err := SignToken("key", []byte("secret"), "user-1", "Alice", "", now, time.Hour); err == nil {
		t.Fatal("expected error for empty room")
	}
}
