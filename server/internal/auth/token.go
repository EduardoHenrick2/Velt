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
}

type tokenClaims struct {
	Username string `json:"username"`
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

// Issue signs a token for the account.
func (t *Tokens) Issue(userID, username string) (string, error) {
	now := t.now()
	claims := tokenClaims{
		Username: username,
		RegisteredClaims: jwt.RegisteredClaims{
			Issuer:    Issuer,
			Subject:   userID,
			IssuedAt:  jwt.NewNumericDate(now),
			ExpiresAt: jwt.NewNumericDate(now.Add(t.ttl)),
		},
	}
	signed, err := jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString(t.secret)
	if err != nil {
		return "", fmt.Errorf("sign token: %w", err)
	}
	return signed, nil
}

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
	return Claims{UserID: tc.Subject, Username: tc.Username}, nil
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
