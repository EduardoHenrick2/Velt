// server/internal/handler/voice.go
//
// Voice room occupancy (protocol.md, "voice_state"): the signaling hub is the
// single source of truth for who is in which voice room; presence fans it out
// to the members of the server that owns the voice channel.
package handler

import (
	"context"
	"log"
	"time"

	"velt/server/internal/hub"
	"velt/server/internal/presence"
)

// voiceLookupTimeout bounds the database read that finds a room's server. On
// timeout the call still works; the room just has no voice_state.
const voiceLookupTimeout = 2 * time.Second

// VoiceChannels finds the server that owns a voice channel (the room name of
// /ws is the channel id). presence.GormStore implements it.
type VoiceChannels interface {
	// VoiceChannelServer returns ok=false when channelID is not a voice channel.
	VoiceChannelServer(ctx context.Context, channelID string) (serverID string, ok bool, err error)
}

// WithVoiceChannels labels each room with the server of its voice channel, so
// the hub's RoomObserver (see VoiceStateObserver) can report its occupancy.
func WithVoiceChannels(v VoiceChannels) Option {
	return func(s *WebSocket) { s.voice = v }
}

// scopeOf returns the server that owns the room, or "" when it is not a voice
// channel, the lookup failed, or the handler has no VoiceChannels. A failure
// is logged and never refuses the entry: occupancy is best effort, calls are not.
func (s *WebSocket) scopeOf(room string) string {
	if s.voice == nil {
		return ""
	}
	ctx, cancel := context.WithTimeout(context.Background(), voiceLookupTimeout)
	defer cancel()
	serverID, ok, err := s.voice.VoiceChannelServer(ctx, room)
	if err != nil {
		log.Printf("voice: resolve room=%q: %v", room, err)
		return ""
	}
	if !ok {
		return ""
	}
	return serverID
}

// VoiceStateObserver turns signaling room changes into voice_state events on
// the presence hub. The hub calls it with its lock held; SetVoiceRoom only does
// non-blocking sends, so that is safe.
func VoiceStateObserver(p *presence.Hub) hub.RoomObserver {
	return func(state hub.RoomState) {
		participants := make([]presence.VoiceParticipant, 0, len(state.Members))
		for _, m := range state.Members {
			participants = append(participants, presence.VoiceParticipant{UserID: m.ID, Username: m.Nickname})
		}
		p.SetVoiceRoom(state.Scope, state.Room, participants)
	}
}
