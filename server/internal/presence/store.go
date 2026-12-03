// server/internal/presence/store.go
package presence

import (
	"context"

	"gorm.io/gorm"

	"velt/server/internal/models"
)

// Profile is what a presence connection shows to the other members.
type Profile struct {
	Username  string
	AvatarURL *string
}

// Store loads the data a connection needs when it opens. Two calls, because
// the handler registers the connection in between (see handler.Presence).
type Store interface {
	// Profile returns the account's name and avatar. ok is false when the
	// account no longer exists.
	Profile(ctx context.Context, userID string) (p Profile, ok bool, err error)
	// Roles returns the account's role in each server it belongs to.
	Roles(ctx context.Context, userID string) (map[string]string, error)
}

// GormStore is the PostgreSQL Store.
type GormStore struct{ DB *gorm.DB }

// Profile implements Store.
func (s GormStore) Profile(ctx context.Context, userID string) (Profile, bool, error) {
	var user models.User
	res := s.DB.WithContext(ctx).Where("id = ?", userID).Limit(1).Find(&user)
	if res.Error != nil {
		return Profile{}, false, res.Error
	}
	if res.RowsAffected == 0 {
		return Profile{}, false, nil
	}
	return Profile{Username: user.Username, AvatarURL: user.AvatarURL}, true, nil
}

// voiceAccessRow is one row of the VoiceChannelAccess query.
type voiceAccessRow struct {
	ServerID string `gorm:"column:server_id"`
	Member   bool   `gorm:"column:member"`
}

// VoiceChannelAccess finds the server that owns a voice channel and whether
// userID is a member of it, in one query. isVoice is false when channelID is
// not the id of a voice channel (malformed, missing, or a text channel): such
// a room is not checked and has no voice_state.
func (s GormStore) VoiceChannelAccess(ctx context.Context, channelID, userID string) (serverID string, isVoice, isMember bool, err error) {
	if !isUUID(channelID) {
		return "", false, false, nil // also keeps a non-UUID out of the uuid column
	}
	if !isUUID(userID) {
		// Account ids are UUIDs; anything else cannot be a member.
		userID = "00000000-0000-0000-0000-000000000000"
	}
	var rows []voiceAccessRow
	err = s.DB.WithContext(ctx).Raw(`
		SELECT c.server_id,
		       EXISTS (SELECT 1 FROM server_members m WHERE m.server_id = c.server_id AND m.user_id = ?) AS member
		FROM channels c
		WHERE c.id = ? AND c.type = ?`, userID, channelID, models.ChannelVoice).Scan(&rows).Error
	if err != nil {
		return "", false, false, err
	}
	if len(rows) == 0 {
		return "", false, false, nil
	}
	return rows[0].ServerID, true, rows[0].Member, nil
}

// isUUID accepts the canonical 8-4-4-4-12 hex form.
func isUUID(s string) bool {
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
			if !('0' <= c && c <= '9' || 'a' <= c && c <= 'f' || 'A' <= c && c <= 'F') {
				return false
			}
		}
	}
	return true
}

// Roles implements Store.
func (s GormStore) Roles(ctx context.Context, userID string) (map[string]string, error) {
	var members []models.ServerMember
	if err := s.DB.WithContext(ctx).Where("user_id = ?", userID).Find(&members).Error; err != nil {
		return nil, err
	}
	roles := make(map[string]string, len(members))
	for _, m := range members {
		roles[m.ServerID] = m.Role
	}
	return roles, nil
}
