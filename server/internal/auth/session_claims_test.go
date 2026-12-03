// server/internal/auth/session_claims_test.go
//
// T33: the access token carries the session id (sid); old tokens without it
// still verify; a 1-minute token expires on time.
package auth

import (
	"testing"
	"time"
)

func TestSessionIDRoundTrip(t *testing.T) {
	tokens := NewTokens(testSecret, 15*time.Minute)
	raw, expires, err := tokens.IssueSession("acct", "ana", "fam-1")
	if err != nil {
		t.Fatal(err)
	}
	if d := time.Until(expires); d < 14*time.Minute || d > 15*time.Minute {
		t.Fatalf("expiresAt in %v, want ~15m", d)
	}
	claims, err := tokens.Parse(raw)
	if err != nil || claims.SessionID != "fam-1" || claims.UserID != "acct" {
		t.Fatalf("claims %+v %v", claims, err)
	}
}

func TestTokensWithoutSessionStillVerify(t *testing.T) {
	tokens := NewTokens(testSecret, 7*24*time.Hour)
	raw, err := tokens.Issue("acct", "ana") // the pre-session format
	if err != nil {
		t.Fatal(err)
	}
	claims, err := tokens.Parse(raw)
	if err != nil || claims.SessionID != "" {
		t.Fatalf("old token: %+v %v", claims, err)
	}
}

func TestOneMinuteTokenExpiresOnTime(t *testing.T) {
	now := time.Date(2026, 12, 1, 12, 0, 0, 0, time.UTC)
	tokens := NewTokens(testSecret, time.Minute).WithClock(func() time.Time { return now })
	raw, _, err := tokens.IssueSession("acct", "ana", "fam")
	if err != nil {
		t.Fatal(err)
	}
	now = now.Add(59 * time.Second)
	if _, err := tokens.Parse(raw); err != nil {
		t.Fatalf("at 59 s: %v", err)
	}
	now = now.Add(2 * time.Second)
	if _, err := tokens.Parse(raw); err == nil {
		t.Fatal("at 61 s the token must be refused")
	}
}

// A refresh token (opaque) is never accepted as an access token.
func TestRefreshTokenIsNotAnAccessToken(t *testing.T) {
	tokens := NewTokens(testSecret, time.Minute)
	if _, err := tokens.Parse("q3J0bGx2dGtsZ2hzZ2hqa2xzZGZnaGprbHNkZmdoamtsc2Q"); err == nil {
		t.Fatal("an opaque refresh token was accepted as a JWT")
	}
}
