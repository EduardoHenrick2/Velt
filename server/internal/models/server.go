// server/internal/models/server.go
package models

import "time"

// Member roles inside a server.
const (
	RoleOwner  = "owner"
	RoleAdmin  = "admin"
	RoleMember = "member"
)

// Server is a community: a set of channels and members.
type Server struct {
	ID        string    `gorm:"column:id;type:uuid;primaryKey;default:gen_random_uuid()" json:"id"`
	Name      string    `gorm:"column:name" json:"name"`
	OwnerID   string    `gorm:"column:owner_id;type:uuid" json:"ownerId"`
	IconURL   *string   `gorm:"column:icon_url" json:"iconUrl"`
	CreatedAt time.Time `gorm:"column:created_at;autoCreateTime" json:"createdAt"`
}

// TableName maps Server to the servers table.
func (Server) TableName() string { return "servers" }

// ServerMember links an account to a server with a role.
type ServerMember struct {
	ServerID string    `gorm:"column:server_id;type:uuid;primaryKey" json:"serverId"`
	UserID   string    `gorm:"column:user_id;type:uuid;primaryKey" json:"userId"`
	Role     string    `gorm:"column:role" json:"role"`
	JoinedAt time.Time `gorm:"column:joined_at;autoCreateTime" json:"joinedAt"`
}

// TableName maps ServerMember to the server_members table.
func (ServerMember) TableName() string { return "server_members" }
