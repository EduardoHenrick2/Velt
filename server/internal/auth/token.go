// server/internal/auth/token.go
//
// Package auth holds the account security primitives: password hashing, JWT
// issue/verify and the HTTP middleware. It knows nothing about the database.
package auth

import (
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

// Issuer is the JWT "iss" claim. Tokens from elsewhere with the same secret
// are rejected.
const Issuer = "velt"

// ErrInvalidToken covers every token problem (malformed, bad signature,
// expired, wrong issuer). Callers must not tell the client which one it was.
var ErrInvalidToken = errors.New("invalid token")

// Claims is what the server needs to know about the caller without a database
// lookup: the account id (JWT "sub") and the display name.
type Claims struct {
	UserID   string
	Username string
	// SessionID is the session (refresh token family) the token belongs to
	// (JWT "sid"). Empty for tokens issued before sessions existed: those
	// cannot be revoked (protocol.md, "Sessão e renovação").
	SessionID string
}

type tokenClaims struct {
	Username  string `json:"username"`
	SessionID string `json:"sid,omitempty"`
	jwt.RegisteredClaims
}

// Tokens issues and verifies HS256 JWTs signed with one secret.
type Tokens struct {
	secret []byte
	ttl    time.Duration
	now    func() time.Time // replaced in tests
}

// NewTokens returns a Tokens that signs with secret and issues tokens valid
// for ttl. The caller validates the secret length (config.Load).
func NewTokens(secret string, ttl time.Duration) *Tokens {
	return &Tokens{secret: []byte(secret), ttl: ttl, now: time.Now}
}

// Issue signs a token for the account, without a session (not revocable).
func (t *Tokens) Issue(userID, username string) (string, error) {
	token, _, err := t.IssueSession(userID, username, "")
	return token, err
}

// IssueSession signs a token for the account in session sid and returns it
// with its expiry.
func (t *Tokens) IssueSession(userID, username, sid string) (string, time.Time, error) {
	now := t.now()
	expires := now.Add(t.ttl)
	claims := tokenClaims{
		Username:  username,
		SessionID: sid,
		RegisteredClaims: jwt.RegisteredClaims{
			Issuer:    Issuer,
			Subject:   userID,
			IssuedAt:  jwt.NewNumericDate(now),
			ExpiresAt: jwt.NewNumericDate(expires),
		},
	}
	signed, err := jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString(t.secret)
	if err != nil {
		return "", time.Time{}, fmt.Errorf("sign token: %w", err)
	}
	// The JWT keeps whole seconds: report the expiry the token really has.
	return signed, expires.Truncate(time.Second), nil
}

// WithClock makes the Tokens read time from now (tests: short-lived tokens
// without sleeping). It returns t for chaining.
func (t *Tokens) WithClock(now func() time.Time) *Tokens {
	t.now = now
	return t
}

// TTL is how long issued access tokens stay valid.
func (t *Tokens) TTL() time.Duration { return t.ttl }

// Parse verifies the signature (HS256 only, which blocks the "alg: none" and
// RSA/HMAC confusion attacks), the expiry and the issuer.
func (t *Tokens) Parse(raw string) (Claims, error) {
	var tc tokenClaims
	token, err := jwt.ParseWithClaims(raw, &tc,
		func(*jwt.Token) (any, error) { return t.secret, nil },
		jwt.WithValidMethods([]string{jwt.SigningMethodHS256.Alg()}),
		jwt.WithIssuer(Issuer),
		jwt.WithExpirationRequired(),
		jwt.WithTimeFunc(t.now),
	)
	if err != nil || !token.Valid || tc.Subject == "" || tc.Username == "" {
		return Claims{}, ErrInvalidToken
	}
	return Claims{UserID: tc.Subject, Username: tc.Username, SessionID: tc.SessionID}, nil
}

// FromRequestHeader extracts the token from an "Authorization: Bearer <jwt>"
// header value. ok is false when the header is missing or has another scheme.
func FromRequestHeader(header string) (token string, ok bool) {
	scheme, value, found := strings.Cut(strings.TrimSpace(header), " ")
	if !found || !strings.EqualFold(scheme, "Bearer") {
		return "", false
	}
	value = strings.TrimSpace(value)
	return value, value != ""
}
