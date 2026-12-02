// server/internal/models/channel.go
package models

import "time"

// Channel types.
const (
	ChannelText  = "text"
	ChannelVoice = "voice"
)

// Channel belongs to a server. A voice channel's id is the signaling room name.
type Channel struct {
	ID       string `gorm:"column:id;type:uuid;primaryKey;default:gen_random_uuid()" json:"id"`
	ServerID string `gorm:"column:server_id;type:uuid" json:"serverId"`
	Name     string `gorm:"column:name" json:"name"`
	Type     string `gorm:"column:type" json:"type"`
	Position int    `gorm:"column:position" json:"position"`
}

// TableName maps Channel to the channels table.
func (Channel) TableName() string { return "channels" }

// ChannelMessage is a persisted chat message. It is named ChannelMessage because
// Message is already the WebSocket signaling envelope (message.go). Real-time
// chat on top of it arrives in Phase 2.
type ChannelMessage struct {
	ID        string    `gorm:"column:id;type:uuid;primaryKey;default:gen_random_uuid()" json:"id"`
	ChannelID string    `gorm:"column:channel_id;type:uuid" json:"channelId"`
	UserID    string    `gorm:"column:user_id;type:uuid" json:"userId"`
	Content   string    `gorm:"column:content" json:"content"`
	CreatedAt time.Time `gorm:"column:created_at;autoCreateTime" json:"createdAt"`
}

// TableName maps ChannelMessage to the messages table.
func (ChannelMessage) TableName() string { return "messages" }
