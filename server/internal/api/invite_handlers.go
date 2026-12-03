// server/internal/api/invite_handlers.go
package api

import (
	"crypto/rand"
	"encoding/json"
	"errors"
	"io"
	"math/big"
	"net/http"
	"strings"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"velt/server/internal/auth"
	"velt/server/internal/models"
)

const (
	// inviteAlphabet leaves out 0 O 1 I L: codes get read aloud and retyped.
	inviteAlphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"
	inviteCodeLen  = 6

	defaultInviteHours = 24
	maxInviteHours     = 24 * 30
	maxInviteUses      = 1000
	// maxActiveInvites keeps one server from piling up invites.
	maxActiveInvites = 50
	// codeAttempts is how often a code collision is retried (31^6 codes: rare).
	codeAttempts = 5
)

var (
	errInviteInvalid = errors.New("invite invalid")
	errTooManyActive = errors.New("too many active invites")
)

const inviteInvalidMessage = "convite inválido ou expirado"

// inviteView is an invite as the API returns it.
type inviteView struct {
	models.Invite
	URL string `json:"url"`
}

type createInviteRequest struct {
	ExpiresInHours *int `json:"expiresInHours"`
	MaxUses        *int `json:"maxUses"`
}

// invitePreview is what anyone holding a code may see about the server.
type invitePreview struct {
	ID      string  `json:"id"`
	Name    string  `json:"name"`
	IconURL *string `json:"iconUrl"`
}

func newInviteCode() (string, error) {
	max := big.NewInt(int64(len(inviteAlphabet)))
	var b strings.Builder
	for i := 0; i < inviteCodeLen; i++ {
		n, err := rand.Int(rand.Reader, max)
		if err != nil {
			return "", err
		}
		b.WriteByte(inviteAlphabet[n.Int64()])
	}
	return b.String(), nil
}

// normalizeCode uppercases a code from the URL and checks its shape, so garbage
// never reaches the database.
func normalizeCode(raw string) (string, bool) {
	code := strings.ToUpper(strings.TrimSpace(raw))
	if len(code) != inviteCodeLen {
		return "", false
	}
	for i := 0; i < len(code); i++ {
		if !strings.ContainsRune(inviteAlphabet, rune(code[i])) {
			return "", false
		}
	}
	return code, true
}

func (a *API) view(i models.Invite) inviteView {
	return inviteView{Invite: i, URL: a.appURL + "/invite/" + i.Code}
}

// memberRole returns the caller's role in the server; ok is false for non-members.
func (a *API) memberRole(r *http.Request, serverID, userID string) (role string, ok bool, err error) {
	var m models.ServerMember
	res := a.db.WithContext(r.Context()).
		Where("server_id = ? AND user_id = ?", serverID, userID).Limit(1).Find(&m)
	if res.Error != nil {
		return "", false, res.Error
	}
	return m.Role, res.RowsAffected > 0, nil
}

func canManageInvites(role string) bool { return role == models.RoleOwner || role == models.RoleAdmin }

// requireInviteManager answers the request itself and returns false unless the
// caller may manage invites of the server: 404 for non-members (the server is
// not theirs to know about), 403 for plain members.
func (a *API) requireInviteManager(w http.ResponseWriter, r *http.Request, serverID, userID string) bool {
	role, ok, err := a.memberRole(r, serverID, userID)
	switch {
	case err != nil:
		serverError(w, "check role", err)
		return false
	case !ok:
		writeError(w, http.StatusNotFound, "servidor não encontrado")
		return false
	case !canManageInvites(role):
		writeError(w, http.StatusForbidden, "só o dono e os admins gerenciam convites")
		return false
	}
	return true
}

// decodeOptionalJSON reads a JSON body that may be absent (empty body = all defaults).
func decodeOptionalJSON(w http.ResponseWriter, r *http.Request, dst any) bool {
	r.Body = http.MaxBytesReader(w, r.Body, maxBodyBytes)
	err := json.NewDecoder(r.Body).Decode(dst)
	if err == nil || errors.Is(err, io.EOF) {
		return true
	}
	var tooBig *http.MaxBytesError
	if errors.As(err, &tooBig) {
		writeError(w, http.StatusRequestEntityTooLarge, "corpo grande demais")
	} else {
		writeError(w, http.StatusBadRequest, "JSON inválido")
	}
	return false
}

// createInvite makes a new invite for the server (owner and admins only).
func (a *API) createInvite(w http.ResponseWriter, r *http.Request) {
	claims, _ := auth.FromContext(r.Context())
	serverID := r.PathValue("id")
	if !isUUID(serverID) {
		writeError(w, http.StatusNotFound, "servidor não encontrado")
		return
	}
	if !a.requireInviteManager(w, r, serverID, claims.UserID) {
		return
	}
	// Per account, after the permission check so strangers cannot spend it.
	if !allowOr429(w, a.inviteRate, claims.UserID, "convites demais em pouco tempo, aguarde um pouco") {
		return
	}

	var req createInviteRequest
	if !decodeOptionalJSON(w, r, &req) {
		return
	}
	hours := defaultInviteHours
	if req.ExpiresInHours != nil {
		hours = *req.ExpiresInHours
	}
	if hours < 1 || hours > maxInviteHours {
		writeError(w, http.StatusBadRequest, "validade: de 1 a 720 horas")
		return
	}
	if req.MaxUses != nil && (*req.MaxUses < 1 || *req.MaxUses > maxInviteUses) {
		writeError(w, http.StatusBadRequest, "usos: de 1 a 1000 (ou deixe em branco para ilimitado)")
		return
	}

	now := time.Now()
	invite := models.Invite{
		ServerID:  serverID,
		CreatedBy: claims.UserID,
		ExpiresAt: now.Add(time.Duration(hours) * time.Hour),
		MaxUses:   req.MaxUses,
	}
	err := a.db.WithContext(r.Context()).Transaction(func(tx *gorm.DB) error {
		var active int64
		err := tx.Model(&models.Invite{}).
			Where("server_id = ? AND expires_at > ? AND (max_uses IS NULL OR uses_count < max_uses)", serverID, now).
			Count(&active).Error
		if err != nil {
			return err
		}
		if active >= maxActiveInvites {
			return errTooManyActive
		}
		for attempt := 0; attempt < codeAttempts; attempt++ {
			if invite.Code, err = newInviteCode(); err != nil {
				return err
			}
			// A savepoint keeps a collision from aborting the whole transaction.
			err = tx.Transaction(func(sp *gorm.DB) error { return sp.Create(&invite).Error })
			if !errors.Is(err, gorm.ErrDuplicatedKey) {
				return err
			}
		}
		return err
	})
	switch {
	case errors.Is(err, errTooManyActive):
		writeError(w, http.StatusConflict, "este servidor já tem 50 convites ativos; revogue algum")
		return
	case err != nil:
		serverError(w, "create invite", err)
		return
	}
	writeJSON(w, http.StatusCreated, map[string]inviteView{"invite": a.view(invite)})
}

// listInvites returns the active invites of a server (owner and admins only).
func (a *API) listInvites(w http.ResponseWriter, r *http.Request) {
	claims, _ := auth.FromContext(r.Context())
	serverID := r.PathValue("id")
	if !isUUID(serverID) {
		writeError(w, http.StatusNotFound, "servidor não encontrado")
		return
	}
	if !a.requireInviteManager(w, r, serverID, claims.UserID) {
		return
	}
	var invites []models.Invite
	err := a.db.WithContext(r.Context()).
		Where("server_id = ? AND expires_at > ? AND (max_uses IS NULL OR uses_count < max_uses)", serverID, time.Now()).
		Order("created_at DESC").
		Find(&invites).Error
	if err != nil {
		serverError(w, "list invites", err)
		return
	}
	views := make([]inviteView, 0, len(invites))
	for _, i := range invites {
		views = append(views, a.view(i))
	}
	writeJSON(w, http.StatusOK, map[string]any{"invites": views})
}

// revokeInvite deletes an invite (owner and admins of its server only).
func (a *API) revokeInvite(w http.ResponseWriter, r *http.Request) {
	claims, _ := auth.FromContext(r.Context())
	code, ok := normalizeCode(r.PathValue("code"))
	if !ok {
		writeError(w, http.StatusNotFound, inviteInvalidMessage)
		return
	}
	var invite models.Invite
	res := a.db.WithContext(r.Context()).Where("code = ?", code).Limit(1).Find(&invite)
	if res.Error != nil {
		serverError(w, "find invite", res.Error)
		return
	}
	if res.RowsAffected == 0 {
		writeError(w, http.StatusNotFound, inviteInvalidMessage)
		return
	}
	if !a.requireInviteManager(w, r, invite.ServerID, claims.UserID) {
		return
	}
	if err := a.db.WithContext(r.Context()).Where("id = ?", invite.ID).Delete(&models.Invite{}).Error; err != nil {
		serverError(w, "revoke invite", err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// previewInvite tells what a code is for, without using it. It is public so the
// invite page can show the server before the visitor signs in.
func (a *API) previewInvite(w http.ResponseWriter, r *http.Request) {
	code, ok := normalizeCode(r.PathValue("code"))
	if !ok {
		writeError(w, http.StatusNotFound, inviteInvalidMessage)
		return
	}
	var invite models.Invite
	res := a.db.WithContext(r.Context()).Where("code = ?", code).Limit(1).Find(&invite)
	if res.Error != nil {
		serverError(w, "find invite", res.Error)
		return
	}
	if res.RowsAffected == 0 || !invite.Active(time.Now()) {
		writeError(w, http.StatusNotFound, inviteInvalidMessage)
		return
	}
	var server models.Server
	if err := a.db.WithContext(r.Context()).Where("id = ?", invite.ServerID).Take(&server).Error; err != nil {
		serverError(w, "find invite server", err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]invitePreview{
		"server": {ID: server.ID, Name: server.Name, IconURL: server.IconURL},
	})
}

type acceptResponse struct {
	Server        serverView `json:"server"`
	AlreadyMember bool       `json:"alreadyMember"`
}

// acceptInvite makes the caller a member. The invite row is locked for the
// check and the use count, so two people cannot take the last use together.
// Someone who is already a member gets the server back without spending a use.
func (a *API) acceptInvite(w http.ResponseWriter, r *http.Request) {
	claims, _ := auth.FromContext(r.Context())
	// Per account, on top of the per-IP budget of the route.
	if !allowOr429(w, a.inviteAcceptRate, claims.UserID, "convites aceitos demais em pouco tempo, aguarde um pouco") {
		return
	}
	code, ok := normalizeCode(r.PathValue("code"))
	if !ok {
		writeError(w, http.StatusNotFound, inviteInvalidMessage)
		return
	}

	var (
		server   models.Server
		role     = models.RoleMember
		already  bool
		now      = time.Now()
		channels []models.Channel
	)
	err := a.db.WithContext(r.Context()).Transaction(func(tx *gorm.DB) error {
		var invite models.Invite
		res := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("code = ?", code).Limit(1).Find(&invite)
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected == 0 || !invite.Active(now) {
			return errInviteInvalid
		}
		if err := tx.Where("id = ?", invite.ServerID).Take(&server).Error; err != nil {
			return err
		}

		var existing models.ServerMember
		found := tx.Where("server_id = ? AND user_id = ?", server.ID, claims.UserID).Limit(1).Find(&existing)
		if found.Error != nil {
			return found.Error
		}
		if found.RowsAffected > 0 {
			already, role = true, existing.Role
		} else {
			member := models.ServerMember{ServerID: server.ID, UserID: claims.UserID, Role: models.RoleMember}
			if err := tx.Create(&member).Error; err != nil {
				return err
			}
			if err := tx.Model(&models.Invite{}).Where("id = ?", invite.ID).
				UpdateColumn("uses_count", gorm.Expr("uses_count + 1")).Error; err != nil {
				return err
			}
		}
		return tx.Where("server_id = ?", server.ID).Order("position ASC, name ASC").Find(&channels).Error
	})
	switch {
	case errors.Is(err, errInviteInvalid):
		writeError(w, http.StatusNotFound, inviteInvalidMessage)
		return
	case errors.Is(err, gorm.ErrDuplicatedKey):
		// Two accepts by the same account at once: the other one won.
		writeError(w, http.StatusConflict, "você já está entrando neste servidor, tente de novo")
		return
	case err != nil:
		serverError(w, "accept invite", err)
		return
	}

	if !already {
		// Show the new member as online to the others, and start the server's
		// events on this account's open connections.
		a.presence.AddMembership(claims.UserID, server.ID, role)
	}
	writeJSON(w, http.StatusOK, acceptResponse{
		Server:        serverView{Server: server, Role: role, Channels: channels},
		AlreadyMember: already,
	})
}
