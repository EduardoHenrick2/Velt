// server/internal/api/server_handlers.go
package api

import (
	"errors"
	"net/http"
	"strings"
	"unicode/utf8"

	"gorm.io/gorm"

	"velt/server/internal/auth"
	"velt/server/internal/models"
)

const (
	maxServerNameLength = 64
	// maxOwnedServers keeps one account from filling the database.
	maxOwnedServers = 25
)

// serverView is a server as the caller sees it: with their role, and with the
// channels when the response includes them.
type serverView struct {
	models.Server
	Role     string           `gorm:"column:role" json:"role"`
	Channels []models.Channel `gorm:"-" json:"channels,omitempty"`
}

type createServerRequest struct {
	Name string `json:"name"`
}

// listServers returns the servers the caller is a member of.
func (a *API) listServers(w http.ResponseWriter, r *http.Request) {
	claims, _ := auth.FromContext(r.Context())
	servers := []serverView{} // [] and not null when empty
	err := a.db.WithContext(r.Context()).
		Table("servers").
		Select("servers.*, server_members.role AS role").
		Joins("JOIN server_members ON server_members.server_id = servers.id").
		Where("server_members.user_id = ?", claims.UserID).
		Order("servers.created_at ASC, servers.id ASC").
		Scan(&servers).Error
	if err != nil {
		serverError(w, "list servers", err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"servers": servers})
}

// createServer creates a server owned by the caller, with a text and a voice
// channel so there is somewhere to go right away.
func (a *API) createServer(w http.ResponseWriter, r *http.Request) {
	claims, _ := auth.FromContext(r.Context())
	var req createServerRequest
	if !decodeJSON(w, r, &req) {
		return
	}
	name := strings.TrimSpace(req.Name)
	if n := utf8.RuneCountInString(name); n < 1 || n > maxServerNameLength {
		writeError(w, http.StatusBadRequest, "nome do servidor: 1 a 64 caracteres")
		return
	}

	var view serverView
	err := a.db.WithContext(r.Context()).Transaction(func(tx *gorm.DB) error {
		var owned int64
		if err := tx.Model(&models.Server{}).Where("owner_id = ?", claims.UserID).Count(&owned).Error; err != nil {
			return err
		}
		if owned >= maxOwnedServers {
			return errTooManyServers
		}
		server := models.Server{Name: name, OwnerID: claims.UserID}
		if err := tx.Create(&server).Error; err != nil {
			return err
		}
		member := models.ServerMember{ServerID: server.ID, UserID: claims.UserID, Role: models.RoleOwner}
		if err := tx.Create(&member).Error; err != nil {
			return err
		}
		channels := []models.Channel{
			{ServerID: server.ID, Name: "geral", Type: models.ChannelText, Position: 0},
			{ServerID: server.ID, Name: "Sala de voz", Type: models.ChannelVoice, Position: 1},
		}
		if err := tx.Create(&channels).Error; err != nil {
			return err
		}
		view = serverView{Server: server, Role: models.RoleOwner, Channels: channels}
		return nil
	})
	switch {
	case errors.Is(err, errTooManyServers):
		writeError(w, http.StatusConflict, "limite de servidores atingido")
		return
	case err != nil:
		serverError(w, "create server", err)
		return
	}
	// The owner's open connections were made before this server existed: start
	// its presence now, before answering, so the member list already has them.
	a.presence.AddMembership(claims.UserID, view.ID, models.RoleOwner)
	writeJSON(w, http.StatusCreated, map[string]serverView{"server": view})
}

var errTooManyServers = errors.New("too many owned servers")

// listChannels returns a server's channels. Non-members and unknown ids both
// get 404, so the endpoint does not reveal which server ids exist.
func (a *API) listChannels(w http.ResponseWriter, r *http.Request) {
	claims, _ := auth.FromContext(r.Context())
	serverID := r.PathValue("id")
	if !isUUID(serverID) {
		writeError(w, http.StatusNotFound, "servidor não encontrado")
		return
	}
	ctx := r.Context()

	var memberships int64
	err := a.db.WithContext(ctx).Model(&models.ServerMember{}).
		Where("server_id = ? AND user_id = ?", serverID, claims.UserID).
		Count(&memberships).Error
	if err != nil {
		serverError(w, "check membership", err)
		return
	}
	if memberships == 0 {
		writeError(w, http.StatusNotFound, "servidor não encontrado")
		return
	}

	channels := []models.Channel{}
	err = a.db.WithContext(ctx).
		Where("server_id = ?", serverID).
		Order("position ASC, name ASC").
		Find(&channels).Error
	if err != nil {
		serverError(w, "list channels", err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"channels": channels})
}
