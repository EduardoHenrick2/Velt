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
