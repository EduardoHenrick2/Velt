// server/internal/handler/voice.go
//
// Voice rooms of servers: membership check on entry and occupancy
// (protocol.md, "Autenticação" and "voice_state"). The signaling hub is the
// single source of truth for who is in which voice room; presence fans it out
// to the members of the server that owns the voice channel.
package handler

import (
	"context"
	"errors"
	"log"
	"time"

	"velt/server/internal/hub"
	"velt/server/internal/presence"
)

// voiceLookupTimeout bounds the database read that checks a room's server and
// the caller's membership. On failure the entry is refused as temporary.
const voiceLookupTimeout = 2 * time.Second

// VoiceChannels checks voice channel rooms (the room name of /ws is the
// channel id). presence.GormStore implements it.
type VoiceChannels interface {
	// VoiceChannelAccess returns the server owning the channel and whether
	// userID is a member of it. isVoice is false when channelID is not a voice
	// channel.
	VoiceChannelAccess(ctx context.Context, channelID, userID string) (serverID string, isVoice, isMember bool, err error)
}

// WithVoiceChannels turns on the membership check for voice channel rooms and
// labels each room with its server, so the hub's RoomObserver (see
// VoiceStateObserver) can report its occupancy.
func WithVoiceChannels(v VoiceChannels) Option {
	return func(s *WebSocket) { s.voice = v }
}

// Outcome of checkRoom.
var (
	// errNotMember: the room is a voice channel of a server the account does
	// not belong to. A join gets HTTP 404; a switch closes with 4004.
	errNotMember = errors.New("not a member of the channel's server")
	// errAccessUnavailable: the check could not run (database). Temporary.
	errAccessUnavailable = errors.New("membership check unavailable")
)

// checkRoom decides whether userID may enter room and returns the room's
// scope (the owning server, for voice_state). userID "" means anonymous mode:
// nothing is checked or labeled. Rooms that are not voice channels are open
// and unlabeled, as before. A failed lookup refuses (errAccessUnavailable):
// the entry is never let through unchecked.
func (s *WebSocket) checkRoom(room, userID string) (scope string, err error) {
	if s.voice == nil || userID == "" {
		return "", nil
	}
	ctx, cancel := context.WithTimeout(context.Background(), voiceLookupTimeout)
	defer cancel()
	serverID, isVoice, isMember, err := s.voice.VoiceChannelAccess(ctx, room, userID)
	switch {
	case err != nil:
		log.Printf("voice: check room=%q user=%q: %v", room, userID, err)
		return "", errAccessUnavailable
	case !isVoice:
		return "", nil
	case !isMember:
		log.Printf("voice: not a member room=%q user=%q", room, userID)
		return "", errNotMember
	}
	return serverID, nil
}

// accountID is the id checkRoom uses for a connection: the account id with
// accounts on (the client id is the account id then), "" in anonymous mode.
func (s *WebSocket) accountID(c *hub.Client) string {
	if s.tokens == nil {
		return ""
	}
	return c.ID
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
