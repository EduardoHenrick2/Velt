// server/internal/api/session_handlers.go
//
// Silent renewal (protocol.md, "Sessão e renovação"): rotating refresh
// tokens, reuse detection and logout. Revoking a session closes the sockets
// opened with its access tokens.
package api

import (
	"context"
	"errors"
	"log"
	"net/http"

	"gorm.io/gorm"

	"velt/server/internal/models"
	"velt/server/internal/session"
)

// sessionExpiredMessage answers every refused renewal, whatever the reason,
// so the response says nothing about the token.
const sessionExpiredMessage = "sessão expirada, entre de novo"

// SessionCloser closes the open connections of a revoked session (sid). The
// signaling hub, the presence hub and the chat hub implement it.
type SessionCloser interface {
	CloseSession(sid string) int
}

// sessionManager is what the handlers need from session.Manager.
type sessionManager interface {
	Start(ctx context.Context, userID string) (session.Grant, error)
	Rotate(ctx context.Context, raw string) (session.Grant, error)
	Revoke(ctx context.Context, raw string) (familyID string, ok bool, err error)
}

type refreshRequest struct {
	RefreshToken string `json:"refreshToken"`
}

// closeSession ends the sockets of a revoked session everywhere.
func (a *API) closeSession(familyID string) {
	for _, c := range a.sessionClosers {
		c.CloseSession(familyID)
	}
}

// refresh serves POST /api/auth/refresh: a valid refresh token is exchanged
// for a new pair; the old one is spent. A token used twice revokes its whole
// session (no grace window) and the sockets of that session are closed.
func (a *API) refresh(w http.ResponseWriter, r *http.Request) {
	var req refreshRequest
	if !decodeJSON(w, r, &req) {
		return
	}
	grant, err := a.sessions.Rotate(r.Context(), req.RefreshToken)
	switch {
	case errors.Is(err, session.ErrReused):
		log.Printf("api: refresh token reused; session revoked user=%q", grant.UserID)
		a.closeSession(grant.FamilyID)
		writeError(w, http.StatusUnauthorized, sessionExpiredMessage)
		return
	case errors.Is(err, session.ErrInvalid):
		writeError(w, http.StatusUnauthorized, sessionExpiredMessage)
		return
	case err != nil:
		serverError(w, "rotate session", err)
		return
	}

	var user models.User
	err = a.db.WithContext(r.Context()).Where("id = ?", grant.UserID).Take(&user).Error
	switch {
	case errors.Is(err, gorm.ErrRecordNotFound):
		writeError(w, http.StatusUnauthorized, sessionExpiredMessage)
		return
	case err != nil:
		serverError(w, "load session user", err)
		return
	}
	a.answerSession(w, http.StatusOK, user, grant)
}

// logout serves POST /api/auth/logout: the session of the refresh token is
// revoked and its sockets closed. Always 204, so it reveals nothing.
func (a *API) logout(w http.ResponseWriter, r *http.Request) {
	var req refreshRequest
	if !decodeJSON(w, r, &req) {
		return
	}
	familyID, ok, err := a.sessions.Revoke(r.Context(), req.RefreshToken)
	if err != nil {
		serverError(w, "revoke session", err)
		return
	}
	if ok {
		a.closeSession(familyID)
	}
	w.WriteHeader(http.StatusNoContent)
}
