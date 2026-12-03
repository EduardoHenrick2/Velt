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
	if !allowOr429(w, a.serverCreateRate, claims.UserID, serverCreateRateMessage) {
		return
	}
	var req createServerRequest
	if !decodeJSON(w, r, &req) {
		return
	}
	name, ok := normalizeServerName(req.Name)
	if !ok {
		writeError(w, http.StatusBadRequest, serverNameMessage)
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

// Error messages of the server endpoints (protocol.md, "Editar e excluir servidor").
const (
	serverNameMessage     = "nome do servidor: 1 a 64 caracteres"
	serverNotFoundMessage = "servidor não encontrado"
	onlyOwnerEditMessage  = "só o dono pode alterar o servidor"
	onlyOwnerDelMessage   = "só o dono pode excluir o servidor"
	// 429 texts (protocol.md, "Limites de taxa").
	serverCreateRateMessage = "muitos servidores criados, aguarde um pouco"
	serverEditRateMessage   = "muitas alterações no servidor, aguarde um pouco"
)

// normalizeServerName trims the name and checks its length (1 to 64 characters).
func normalizeServerName(raw string) (string, bool) {
	name := strings.TrimSpace(raw)
	if n := utf8.RuneCountInString(name); n < 1 || n > maxServerNameLength {
		return "", false
	}
	return name, true
}

// ownerCheck is the outcome of checking that the caller owns a server:
// isOwner, notMember (404: the server is not theirs to know about), notOwner
// (403: a member or admin) or checkError (500).
type ownerCheck int

const (
	isOwner ownerCheck = iota
	notMember
	notOwner
	checkError
)

// checkOwner tells whether userID owns the server. Malformed ids count as not
// found, like in the other server routes.
func (a *API) checkOwner(r *http.Request, serverID, userID string) (ownerCheck, error) {
	if !isUUID(serverID) {
		return notMember, nil
	}
	role, ok, err := a.memberRole(r, serverID, userID)
	switch {
	case err != nil:
		return checkError, err
	case !ok:
		return notMember, nil
	case role != models.RoleOwner:
		return notOwner, nil
	}
	return isOwner, nil
}

// requireOwner answers the request itself and returns false unless the caller
// owns the server. forbidden is the 403 message.
func (a *API) requireOwner(w http.ResponseWriter, r *http.Request, serverID, userID, forbidden string) bool {
	check, err := a.checkOwner(r, serverID, userID)
	switch check {
	case checkError:
		serverError(w, "check owner", err)
	case notMember:
		writeError(w, http.StatusNotFound, serverNotFoundMessage)
	case notOwner:
		writeError(w, http.StatusForbidden, forbidden)
	case isOwner:
		return true
	}
	return false
}

type updateServerRequest struct {
	Name string `json:"name"`
}

// updateServer renames a server. Only its owner may: members and admins get
// 403, everyone else 404. The online members get server_update (updated).
func (a *API) updateServer(w http.ResponseWriter, r *http.Request) {
	claims, _ := auth.FromContext(r.Context())
	if !allowOr429(w, a.serverEditRate, claims.UserID, serverEditRateMessage) {
		return
	}
	serverID := r.PathValue("id")
	if !a.requireOwner(w, r, serverID, claims.UserID, onlyOwnerEditMessage) {
		return
	}
	var req updateServerRequest
	if !decodeJSON(w, r, &req) {
		return
	}
	name, ok := normalizeServerName(req.Name)
	if !ok {
		writeError(w, http.StatusBadRequest, serverNameMessage)
		return
	}

	db := a.db.WithContext(r.Context())
	res := db.Model(&models.Server{}).Where("id = ? AND owner_id = ?", serverID, claims.UserID).Update("name", name)
	if res.Error != nil {
		serverError(w, "update server", res.Error)
		return
	}
	if res.RowsAffected == 0 { // deleted in the meantime
		writeError(w, http.StatusNotFound, serverNotFoundMessage)
		return
	}
	var server models.Server
	if err := db.Where("id = ?", serverID).First(&server).Error; err != nil {
		serverError(w, "reload server", err)
		return
	}
	a.presence.UpdateServer(serverID, name)
	writeJSON(w, http.StatusOK, map[string]serverView{"server": {Server: server, Role: models.RoleOwner}})
}

// deleteServer deletes a server and, by ON DELETE CASCADE, its members,
// channels, messages and invites. Only its owner may. Afterwards the server's
// calls end (4007), chat subscriptions to its channels end (error not_found)
// and the online members get server_update (deleted).
func (a *API) deleteServer(w http.ResponseWriter, r *http.Request) {
	claims, _ := auth.FromContext(r.Context())
	serverID := r.PathValue("id")
	if !a.requireOwner(w, r, serverID, claims.UserID, onlyOwnerDelMessage) {
		return
	}

	db := a.db.WithContext(r.Context())
	// Read the channel ids first: after the delete they are gone.
	var channelIDs []string
	if err := db.Model(&models.Channel{}).Where("server_id = ?", serverID).Pluck("id", &channelIDs).Error; err != nil {
		serverError(w, "list channels to delete", err)
		return
	}
	res := db.Where("id = ? AND owner_id = ?", serverID, claims.UserID).Delete(&models.Server{})
	if res.Error != nil {
		serverError(w, "delete server", res.Error)
		return
	}
	if res.RowsAffected == 0 { // deleted in the meantime
		writeError(w, http.StatusNotFound, serverNotFoundMessage)
		return
	}

	if a.voice != nil {
		a.voice.CloseScope(serverID)
	}
	if a.chat != nil {
		a.chat.CloseChannels(channelIDs)
	}
	a.presence.RemoveServer(serverID)
	w.WriteHeader(http.StatusNoContent)
}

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
