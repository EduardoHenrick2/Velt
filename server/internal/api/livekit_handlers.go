// server/internal/api/livekit_handlers.go
//
// LiveKit SFU token endpoint. Contract: docs/protocol.md ("HTTP: POST
// /api/channels/{id}/livekit-token").
package api

import (
	"context"
	"errors"
	"net/http"

	"gorm.io/gorm"

	"velt/server/internal/auth"
	"velt/server/internal/chat"
	"velt/server/internal/models"
)

var (
	errVoiceChannelNotFound = errors.New("voice channel not found")
	errNotVoiceChannel      = errors.New("channel is not a voice channel")
)

type voiceChannelAccess interface {
	CheckVoiceAccess(ctx context.Context, userID, channelID string) error
}

type gormVoiceChannelStore struct {
	db *gorm.DB
}

func (s gormVoiceChannelStore) CheckVoiceAccess(ctx context.Context, userID, channelID string) error {
	if s.db == nil {
		return errors.New("database is not configured")
	}
	var types []string
	err := s.db.WithContext(ctx).Raw(`
		SELECT c.type
		FROM channels c
		JOIN server_members m ON m.server_id = c.server_id AND m.user_id = ?
		WHERE c.id = ?`, userID, channelID).Scan(&types).Error
	if err != nil {
		return err
	}
	if len(types) == 0 {
		return errVoiceChannelNotFound
	}
	if types[0] != models.ChannelVoice {
		return errNotVoiceChannel
	}
	return nil
}

// livekitToken issues a LiveKit room JWT for a voice channel after verifying
// that the authenticated user is an active member of the channel's server.
func (a *API) livekitToken(w http.ResponseWriter, r *http.Request) {
	claims, _ := auth.FromContext(r.Context())
	channelID, ok := chat.NormalizeID(r.PathValue("id"))
	if !ok {
		writeError(w, http.StatusNotFound, "canal não encontrado")
		return
	}
	if a.livekit == nil || !a.livekit.Enabled() {
		writeError(w, http.StatusServiceUnavailable, "livekit não configurado")
		return
	}
	if a.voiceAccess == nil {
		serverError(w, "check voice channel access", errors.New("voiceAccess store is nil"))
		return
	}

	err := a.voiceAccess.CheckVoiceAccess(r.Context(), claims.UserID, channelID)
	switch {
	case err == nil:
	case errors.Is(err, errVoiceChannelNotFound):
		writeError(w, http.StatusNotFound, "canal não encontrado")
		return
	case errors.Is(err, errNotVoiceChannel):
		writeError(w, http.StatusForbidden, "este canal não é um canal de voz")
		return
	default:
		serverError(w, "check voice channel access", err)
		return
	}

	token, err := a.livekit.IssueRoomToken(claims.UserID, claims.Username, channelID)
	if err != nil {
		serverError(w, "issue livekit token", err)
		return
	}

	writeJSON(w, http.StatusOK, map[string]string{
		"token": token,
		"url":   a.livekit.URL(),
		"room":  channelID,
	})
}
