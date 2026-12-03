// server/internal/models/user.go
package models

import "time"

// Persistent models (PostgreSQL, see server/db/schema.sql). The tables are
// created by the SQL schema, not by GORM AutoMigrate, so these tags only map
// columns. JSON tags follow the REST contract in docs/protocol.md.

// User is an account.
type User struct {
	ID           string    `gorm:"column:id;type:uuid;primaryKey;default:gen_random_uuid()" json:"id"`
	Username     string    `gorm:"column:username" json:"username"`
	Email        string    `gorm:"column:email" json:"email"`
	PasswordHash string    `gorm:"column:password_hash" json:"-"` // never serialized
	AvatarURL    *string   `gorm:"column:avatar_url" json:"avatarUrl"`
	CreatedAt    time.Time `gorm:"column:created_at;autoCreateTime" json:"createdAt"`

	// Aceite dos termos (LGPD): versão aceita e quando, no relógio do servidor.
	// Ambos nil nas contas criadas antes do aceite existir.
	TermsVersion    *string    `gorm:"column:terms_version" json:"termsVersion"`
	TermsAcceptedAt *time.Time `gorm:"column:terms_accepted_at" json:"termsAcceptedAt"`

	// GoogleSub é o id estável da conta Google ("sub"). Nil nas contas por senha.
	GoogleSub *string `gorm:"column:google_sub" json:"-"`

	// GoogleAvatarURL é a última foto do Google (já validada). Volta a ser o
	// avatar quando a foto enviada é removida. Nil nas contas por senha.
	GoogleAvatarURL *string `gorm:"column:google_avatar_url" json:"-"`
}

// UserAvatar is a profile photo uploaded by the user: the re-encoded image
// only (JPEG 256x256), never the original.
type UserAvatar struct {
	UserID      string    `gorm:"column:user_id;type:uuid;primaryKey"`
	ContentType string    `gorm:"column:content_type"`
	Data        []byte    `gorm:"column:data"`
	SHA256      string    `gorm:"column:sha256"`
	UpdatedAt   time.Time `gorm:"column:updated_at;autoUpdateTime"`
}

// TableName maps UserAvatar to the user_avatars table.
func (UserAvatar) TableName() string { return "user_avatars" }

// TableName maps User to the users table.
func (User) TableName() string { return "users" }
