// server/internal/chat/store.go
package chat

import (
	"context"
	"encoding/base64"
	"errors"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"gorm.io/gorm"

	"velt/server/internal/models"
)

// Limits of the chat (protocol.md, "HTTP: mensagens dos canais de texto").
const (
	MaxContentLength = 2000
	DefaultPageSize  = 50
	MaxPageSize      = 100
)

// Errors returned by Store. ErrNotFound covers "no such channel", "malformed
// id" and "not a member", on purpose: the caller must not learn which ids exist.
var (
	ErrNotFound       = errors.New("channel not found")
	ErrNotText        = errors.New("channel has no chat")
	ErrInvalidContent = errors.New("invalid message content")
	ErrInvalidCursor  = errors.New("invalid cursor")
)

// timeFormat always has 6 fractional digits (PostgreSQL's resolution) in UTC,
// so comparing two createdAt strings gives the same order as the database.
const timeFormat = "2006-01-02T15:04:05.000000Z"

// Author is the public part of the account that wrote a message.
type Author struct {
	ID        string  `json:"id"`
	Username  string  `json:"username"`
	AvatarURL *string `json:"avatarUrl"`
}

// Message is a chat message as REST and WebSocket clients see it.
type Message struct {
	ID        string `json:"id"`
	ChannelID string `json:"channelId"`
	UserID    string `json:"userId"`
	Content   string `json:"content"`
	CreatedAt string `json:"createdAt"`
	Author    Author `json:"author"`
}

// Store reads and writes channel messages.
type Store struct {
	db *gorm.DB
}

// NewStore returns a Store on db.
func NewStore(db *gorm.DB) *Store { return &Store{db: db} }

// IsUUID reports whether s looks like a canonical UUID. Checking before the
// query turns garbage ids into ErrNotFound instead of a PostgreSQL syntax error.
func IsUUID(s string) bool {
	if len(s) != 36 {
		return false
	}
	for i := 0; i < len(s); i++ {
		c := s[i]
		switch i {
		case 8, 13, 18, 23:
			if c != '-' {
				return false
			}
		default:
			if !strings.ContainsRune("0123456789abcdefABCDEF", rune(c)) {
				return false
			}
		}
	}
	return true
}

// NormalizeID validates a channel id and returns it in canonical lower case,
// the form the database returns and the hub uses as key.
func NormalizeID(id string) (string, bool) {
	if !IsUUID(id) {
		return "", false
	}
	return strings.ToLower(id), true
}

// NormalizeContent trims the text and checks it against the contract: 1 to
// MaxContentLength characters, valid UTF-8, no NUL (PostgreSQL cannot store it).
func NormalizeContent(raw string) (string, error) {
	content := strings.TrimSpace(raw)
	if !utf8.ValidString(content) || strings.ContainsRune(content, 0) {
		return "", ErrInvalidContent
	}
	if n := utf8.RuneCountInString(content); n < 1 || n > MaxContentLength {
		return "", ErrInvalidContent
	}
	return content, nil
}

// chatAllowed tells whether a channel type has a chat. Text channels do, and
// so do voice channels: their chat is the call's chat panel, kept like any
// other channel's (protocol.md, "Chat da chamada").
func chatAllowed(channelType string) bool {
	return channelType == models.ChannelText || channelType == models.ChannelVoice
}

// CheckAccess verifies that channelID is a channel with chat (text or voice)
// of a server the account belongs to. channelID must already be normalized
// (NormalizeID). ErrNotText means the channel exists but has no chat.
func (s *Store) CheckAccess(ctx context.Context, userID, channelID string) error {
	var types []string
	err := s.db.WithContext(ctx).Raw(`
		SELECT c.type
		FROM channels c
		JOIN server_members m ON m.server_id = c.server_id AND m.user_id = ?
		WHERE c.id = ?`, userID, channelID).Scan(&types).Error
	if err != nil {
		return err
	}
	if len(types) == 0 {
		return ErrNotFound
	}
	if !chatAllowed(types[0]) {
		return ErrNotText
	}
	return nil
}

// messageRow is one row of the message queries (message joined to its author).
type messageRow struct {
	ID        string    `gorm:"column:id"`
	ChannelID string    `gorm:"column:channel_id"`
	UserID    string    `gorm:"column:user_id"`
	Content   string    `gorm:"column:content"`
	CreatedAt time.Time `gorm:"column:created_at"`
	Username  string    `gorm:"column:username"`
	AvatarURL *string   `gorm:"column:avatar_url"`
}

func (r messageRow) message() Message {
	return Message{
		ID:        r.ID,
		ChannelID: r.ChannelID,
		UserID:    r.UserID,
		Content:   r.Content,
		CreatedAt: r.CreatedAt.UTC().Format(timeFormat),
		Author:    Author{ID: r.UserID, Username: r.Username, AvatarURL: r.AvatarURL},
	}
}

// Create saves a message and returns it with its author. content must already
// be normalized and the caller must have passed CheckAccess. created_at comes
// from the database clock, so every message of a channel is ordered by one clock.
func (s *Store) Create(ctx context.Context, userID, channelID, content string) (Message, error) {
	var rows []messageRow
	err := s.db.WithContext(ctx).Raw(`
		WITH ins AS (
			INSERT INTO messages (channel_id, user_id, content)
			VALUES (?, ?, ?)
			RETURNING id, channel_id, user_id, content, created_at
		)
		SELECT ins.id, ins.channel_id, ins.user_id, ins.content, ins.created_at,
		       u.username, u.avatar_url
		FROM ins JOIN users u ON u.id = ins.user_id`,
		channelID, userID, content).Scan(&rows).Error
	if err != nil {
		return Message{}, err
	}
	if len(rows) != 1 {
		return Message{}, errors.New("insert returned no row")
	}
	return rows[0].message(), nil
}

// List returns one page of history, oldest message first, and the cursor for
// the page before it ("" when there is none). before is the cursor of the
// previous call, or "" for the most recent page. limit is clamped to
// [1, MaxPageSize].
//
// It pages by (created_at, id), not by OFFSET: new messages arriving meanwhile
// never shift or repeat rows, and the cost does not grow with the depth.
func (s *Store) List(ctx context.Context, channelID, before string, limit int) ([]Message, string, error) {
	limit = min(max(limit, 1), MaxPageSize)

	query := `
		SELECT m.id, m.channel_id, m.user_id, m.content, m.created_at,
		       u.username, u.avatar_url
		FROM messages m
		JOIN users u ON u.id = m.user_id
		WHERE m.channel_id = ?`
	args := []any{channelID}
	if before != "" {
		at, id, err := DecodeCursor(before)
		if err != nil {
			return nil, "", err
		}
		query += ` AND (m.created_at, m.id) < (?::timestamptz, ?::uuid)`
		args = append(args, at, id)
	}
	query += ` ORDER BY m.created_at DESC, m.id DESC LIMIT ?`
	args = append(args, limit+1) // one extra row tells whether there is an older page

	var rows []messageRow
	if err := s.db.WithContext(ctx).Raw(query, args...).Scan(&rows).Error; err != nil {
		return nil, "", err
	}

	next := ""
	if len(rows) > limit {
		rows = rows[:limit]
		oldest := rows[len(rows)-1]
		next = EncodeCursor(oldest.CreatedAt, oldest.ID)
	}
	// The query is newest first; the contract is oldest first within a page.
	messages := make([]Message, len(rows))
	for i, row := range rows {
		messages[len(rows)-1-i] = row.message()
	}
	return messages, next, nil
}

const maxCursorMicros = 253402300799 * 1_000_000

// EncodeCursor builds the opaque cursor that points just before a message.
func EncodeCursor(createdAt time.Time, id string) string {
	raw := strconv.FormatInt(createdAt.UnixMicro(), 10) + "." + id
	return base64.RawURLEncoding.EncodeToString([]byte(raw))
}

// DecodeCursor is the inverse of EncodeCursor. It returns ErrInvalidCursor for
// anything else, including a well-formed value with a bad timestamp or id.
func DecodeCursor(cursor string) (time.Time, string, error) {
	raw, err := base64.RawURLEncoding.DecodeString(cursor)
	if err != nil {
		return time.Time{}, "", ErrInvalidCursor
	}
	micros, id, ok := strings.Cut(string(raw), ".")
	if !ok {
		return time.Time{}, "", ErrInvalidCursor
	}
	n, err := strconv.ParseInt(micros, 10, 64)
	// The upper bound is 9999-12-31T23:59:59Z, the last year PostgreSQL and
	// RFC 3339 agree on; anything beyond would be a database error, not a 400.
	if err != nil || n < 0 || n > maxCursorMicros {
		return time.Time{}, "", ErrInvalidCursor
	}
	id, ok = NormalizeID(id)
	if !ok {
		return time.Time{}, "", ErrInvalidCursor
	}
	return time.UnixMicro(n).UTC(), id, nil
}
