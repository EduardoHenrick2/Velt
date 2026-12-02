// server/internal/models/invite.go
package models

import "time"

// Invite lets whoever holds its code join a server until it expires or runs out of uses.
type Invite struct {
	ID        string    `gorm:"column:id;type:uuid;primaryKey;default:gen_random_uuid()" json:"-"`
	ServerID  string    `gorm:"column:server_id;type:uuid" json:"serverId"`
	Code      string    `gorm:"column:code" json:"code"`
	CreatedBy string    `gorm:"column:created_by;type:uuid" json:"-"`
	ExpiresAt time.Time `gorm:"column:expires_at" json:"expiresAt"`
	MaxUses   *int      `gorm:"column:max_uses" json:"maxUses"` // nil = unlimited
	UsesCount int       `gorm:"column:uses_count" json:"usesCount"`
	CreatedAt time.Time `gorm:"column:created_at;autoCreateTime" json:"createdAt"`
}

// TableName maps Invite to the invites table.
func (Invite) TableName() string { return "invites" }

// Active reports whether the invite can still be used at time now.
func (i Invite) Active(now time.Time) bool {
	if !i.ExpiresAt.After(now) {
		return false
	}
	return i.MaxUses == nil || i.UsesCount < *i.MaxUses
}
