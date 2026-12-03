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

// VoiceChannelServer returns the server that owns a voice channel. ok is
// false when channelID is not the id of a voice channel (malformed, missing,
// or a text channel): such a room has no voice_state.
func (s GormStore) VoiceChannelServer(ctx context.Context, channelID string) (serverID string, ok bool, err error) {
	if !isUUID(channelID) {
		return "", false, nil // also keeps a non-UUID out of the uuid column
	}
	var ch models.Channel
	res := s.DB.WithContext(ctx).
		Select("server_id").
		Where("id = ? AND type = ?", channelID, models.ChannelVoice).
		Limit(1).Find(&ch)
	if res.Error != nil {
		return "", false, res.Error
	}
	if res.RowsAffected == 0 {
		return "", false, nil
	}
	return ch.ServerID, true, nil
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
