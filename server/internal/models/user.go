// server/internal/models/user.go
package models

import "time"

// Persistent models (PostgreSQL, see server/db/schema.sql). The tables are
// created by the SQL schema, not by GORM AutoMigrate, so these tags only map
// columns. JSON tags follow the REST contract in .kiro/specs/protocol.md.

// User is an account.
type User struct {
	ID           string    `gorm:"column:id;type:uuid;primaryKey;default:gen_random_uuid()" json:"id"`
	Username     string    `gorm:"column:username" json:"username"`
	Email        string    `gorm:"column:email" json:"email"`
	PasswordHash string    `gorm:"column:password_hash" json:"-"` // never serialized
	AvatarURL    *string   `gorm:"column:avatar_url" json:"avatarUrl"`
	CreatedAt    time.Time `gorm:"column:created_at;autoCreateTime" json:"createdAt"`
}

// TableName maps User to the users table.
func (User) TableName() string { return "users" }
