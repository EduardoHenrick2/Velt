// server/internal/session/session.go
//
// Package session keeps login sessions as rotating refresh tokens
// (protocol.md, "Sessão e renovação"). A session is a family of refresh
// tokens: each one is valid once and is replaced by a new one on use.
// Presenting a used token again (reuse) revokes the whole family, with no
// grace window. Only the SHA-256 of a token is stored.
package session

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"time"
)

const (
	// IdleTTL: a refresh token unused for this long expires. Every rotation
	// starts a new one.
	IdleTTL = 7 * 24 * time.Hour
	// AbsoluteTTL: no session outlives this, counted from the login.
	AbsoluteTTL = 30 * 24 * time.Hour
	// tokenBytes of randomness in a refresh token (base64url-encoded).
	tokenBytes = 32
	// MaxTokenLength bounds what a client may send as a refresh token.
	MaxTokenLength = 128
)

var (
	// ErrInvalid: unknown, expired or revoked token. Callers answer every
	// case the same way.
	ErrInvalid = errors.New("invalid refresh token")
	// ErrReused: the token had already been used. Its family is now revoked.
	ErrReused = errors.New("refresh token reused")
)

// Record is one stored refresh token (hash only).
type Record struct {
	ID                string
	UserID            string
	FamilyID          string
	TokenHash         string
	CreatedAt         time.Time
	ExpiresAt         time.Time
	AbsoluteExpiresAt time.Time
	UsedAt            *time.Time
	RevokedAt         *time.Time
}

// Grant is a refresh token handed to the client. Token is the only copy of
// the raw value.
type Grant struct {
	Token     string
	UserID    string
	FamilyID  string
	ExpiresAt time.Time
}

// Tx is what Manager needs inside one transaction. FindByHash locks the row
// (SELECT ... FOR UPDATE) so concurrent rotations of the same token are
// serialized.
type Tx interface {
	FindByHash(hash string) (*Record, error) // nil, nil when not found
	Insert(rec Record) error
	MarkUsed(id string, at time.Time) error
	RevokeFamily(familyID string, at time.Time) error
}

// Repo runs fn in a transaction: committed when fn returns nil.
type Repo interface {
	InTx(ctx context.Context, fn func(Tx) error) error
}

// Manager implements the rules on top of a Repo.
type Manager struct {
	repo   Repo
	now    func() time.Time
	random io.Reader
	newID  func() (string, error)
}

// NewManager returns a Manager using the real clock and crypto/rand.
func NewManager(repo Repo) *Manager {
	return &Manager{repo: repo, now: time.Now, random: rand.Reader, newID: newUUID}
}

// WithClock replaces the clock (tests). It returns m for chaining.
func (m *Manager) WithClock(now func() time.Time) *Manager {
	m.now = now
	return m
}

// Hash is the stored form of a raw refresh token.
func Hash(raw string) string {
	sum := sha256.Sum256([]byte(raw))
	return hex.EncodeToString(sum[:])
}

func (m *Manager) newToken() (string, error) {
	b := make([]byte, tokenBytes)
	if _, err := io.ReadFull(m.random, b); err != nil {
		return "", fmt.Errorf("random token: %w", err)
	}
	return base64.RawURLEncoding.EncodeToString(b), nil
}

// issue creates a token in family, expiring after IdleTTL but never after absolute.
func (m *Manager) issue(tx Tx, userID, familyID string, now, absolute time.Time) (Grant, error) {
	raw, err := m.newToken()
	if err != nil {
		return Grant{}, err
	}
	id, err := m.newID()
	if err != nil {
		return Grant{}, err
	}
	expires := now.Add(IdleTTL)
	if expires.After(absolute) {
		expires = absolute
	}
	rec := Record{
		ID: id, UserID: userID, FamilyID: familyID, TokenHash: Hash(raw),
		CreatedAt: now, ExpiresAt: expires, AbsoluteExpiresAt: absolute,
	}
	if err := tx.Insert(rec); err != nil {
		return Grant{}, err
	}
	return Grant{Token: raw, UserID: userID, FamilyID: familyID, ExpiresAt: expires}, nil
}

// Start opens a new session for the account (login).
func (m *Manager) Start(ctx context.Context, userID string) (Grant, error) {
	familyID, err := m.newID()
	if err != nil {
		return Grant{}, err
	}
	now := m.now()
	var grant Grant
	err = m.repo.InTx(ctx, func(tx Tx) error {
		var err error
		grant, err = m.issue(tx, userID, familyID, now, now.Add(AbsoluteTTL))
		return err
	})
	return grant, err
}

// Rotate exchanges a refresh token for a new one of the same session. On
// ErrReused the family is revoked (committed) and the returned Grant carries
// only UserID and FamilyID, so the caller can close the session's sockets.
func (m *Manager) Rotate(ctx context.Context, raw string) (Grant, error) {
	if raw == "" || len(raw) > MaxTokenLength {
		return Grant{}, ErrInvalid
	}
	now := m.now()
	var (
		grant  Grant
		reused bool
	)
	err := m.repo.InTx(ctx, func(tx Tx) error {
		rec, err := tx.FindByHash(Hash(raw))
		if err != nil {
			return err
		}
		switch {
		case rec == nil, rec.RevokedAt != nil:
			return ErrInvalid
		case rec.UsedAt != nil:
			// Reuse: someone holds a copy. Revoke everything, commit.
			reused = true
			grant = Grant{UserID: rec.UserID, FamilyID: rec.FamilyID}
			return tx.RevokeFamily(rec.FamilyID, now)
		case !now.Before(rec.ExpiresAt), !now.Before(rec.AbsoluteExpiresAt):
			return ErrInvalid
		}
		if err := tx.MarkUsed(rec.ID, now); err != nil {
			return err
		}
		grant, err = m.issue(tx, rec.UserID, rec.FamilyID, now, rec.AbsoluteExpiresAt)
		return err
	})
	if err != nil {
		return Grant{}, err
	}
	if reused {
		return grant, ErrReused
	}
	return grant, nil
}

// Revoke ends the session of a refresh token (logout), used or not. ok is
// false when the token is unknown.
func (m *Manager) Revoke(ctx context.Context, raw string) (familyID string, ok bool, err error) {
	if raw == "" || len(raw) > MaxTokenLength {
		return "", false, nil
	}
	now := m.now()
	err = m.repo.InTx(ctx, func(tx Tx) error {
		rec, err := tx.FindByHash(Hash(raw))
		if err != nil || rec == nil {
			return err
		}
		familyID, ok = rec.FamilyID, true
		return tx.RevokeFamily(rec.FamilyID, now)
	})
	return familyID, ok, err
}

// newUUID returns a random (version 4) UUID.
func newUUID() (string, error) {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "", err
	}
	b[6] = b[6]&0x0f | 0x40
	b[8] = b[8]&0x3f | 0x80
	h := hex.EncodeToString(b[:])
	return h[0:8] + "-" + h[8:12] + "-" + h[12:16] + "-" + h[16:20] + "-" + h[20:32], nil
}
