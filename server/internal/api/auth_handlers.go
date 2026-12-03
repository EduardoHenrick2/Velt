// server/internal/api/auth_handlers.go
package api

import (
	"errors"
	"net/http"
	"net/mail"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"gorm.io/gorm"

	"velt/server/internal/auth"
	"velt/server/internal/models"
	"velt/server/internal/session"
)

const (
	minUsernameLength = 3
	maxUsernameLength = 32
	maxEmailLength    = 254
)

var usernamePattern = regexp.MustCompile(`^[A-Za-z0-9_.-]+$`)

type registerRequest struct {
	Username string `json:"username"`
	Email    string `json:"email"`
	Password string `json:"password"`

	// TermsVersion é a versão dos termos que a pessoa aceitou (GET /api/terms).
	// Opcional enquanto a tela de aceite não existe (ver protocol.md).
	TermsVersion *string `json:"termsVersion"`
}

type loginRequest struct {
	Email    string `json:"email"`
	Password string `json:"password"`
}

// authResponse is AuthResponse of protocol.md ("Sessão e renovação"): the
// access token, the refresh token of the session and the access expiry.
type authResponse struct {
	Token        string      `json:"token"`
	RefreshToken string      `json:"refreshToken"`
	ExpiresAt    time.Time   `json:"expiresAt"`
	User         models.User `json:"user"`
}

// validateRegistration returns the normalized username and e-mail, or the
// message to show the user.
func validateRegistration(req registerRequest) (username, email, problem string) {
	username = strings.TrimSpace(req.Username)
	if n := utf8.RuneCountInString(username); n < minUsernameLength || n > maxUsernameLength || !usernamePattern.MatchString(username) {
		return "", "", "usuário: 3 a 32 caracteres (letras, números, _ . -)"
	}
	email = strings.ToLower(strings.TrimSpace(req.Email))
	addr, err := mail.ParseAddress(email)
	// ParseAddress also accepts "Name <a@b.c>"; only the bare address is valid here.
	if err != nil || addr.Address != email || len(email) > maxEmailLength {
		return "", "", "e-mail inválido"
	}
	if len(req.Password) < auth.MinPasswordLength || len(req.Password) > auth.MaxPasswordBytes {
		return "", "", "senha: 8 a 72 bytes"
	}
	return username, email, ""
}

// register creates an account and signs the caller in.
func (a *API) register(w http.ResponseWriter, r *http.Request) {
	var req registerRequest
	if !decodeJSON(w, r, &req) {
		return
	}
	username, email, problem := validateRegistration(req)
	if problem != "" {
		writeError(w, http.StatusBadRequest, problem)
		return
	}
	termsVersion, termsAcceptedAt, problem := termsAcceptance(req.TermsVersion, time.Now())
	if problem != "" {
		writeError(w, http.StatusBadRequest, problem)
		return
	}
	hash, err := auth.HashPassword(req.Password)
	if err != nil {
		serverError(w, "hash password", err)
		return
	}
	user := models.User{
		Username:        username,
		Email:           email,
		PasswordHash:    hash,
		TermsVersion:    termsVersion,
		TermsAcceptedAt: termsAcceptedAt,
	}
	if err := a.db.WithContext(r.Context()).Create(&user).Error; err != nil {
		if errors.Is(err, gorm.ErrDuplicatedKey) {
			writeError(w, http.StatusConflict, "usuário ou e-mail já cadastrado")
			return
		}
		serverError(w, "create user", err)
		return
	}
	a.respondWithToken(w, r, http.StatusCreated, user)
}

// login checks the credentials. Unknown e-mail and wrong password answer the
// same and cost the same time, so the endpoint does not reveal which e-mails
// have an account.
func (a *API) login(w http.ResponseWriter, r *http.Request) {
	var req loginRequest
	if !decodeJSON(w, r, &req) {
		return
	}
	email := strings.ToLower(strings.TrimSpace(req.Email))
	// Hard-stop oversized input before spending bcrypt time on it.
	if email == "" || len(email) > maxEmailLength || len(req.Password) > auth.MaxPasswordBytes {
		auth.BurnPasswordCheck(req.Password)
		writeError(w, http.StatusUnauthorized, "credenciais inválidas")
		return
	}
	// Budget per e-mail, besides the per-IP one: only failures count. The
	// token is taken BEFORE the lookup and given back on success, so existing
	// and unknown e-mails behave the same (protocol.md, "Limites de taxa").
	if !allowOr429(w, a.loginEmailRate, email, tooManyAttemptsMessage) {
		return
	}
	var user models.User
	err := a.db.WithContext(r.Context()).Where("email = ?", email).Take(&user).Error
	switch {
	case errors.Is(err, gorm.ErrRecordNotFound):
		auth.BurnPasswordCheck(req.Password)
		writeError(w, http.StatusUnauthorized, "credenciais inválidas")
		return
	case err != nil:
		a.loginEmailRate.Refund(email) // our failure, not theirs
		serverError(w, "find user", err)
		return
	}
	if !auth.CheckPassword(user.PasswordHash, req.Password) {
		writeError(w, http.StatusUnauthorized, "credenciais inválidas")
		return
	}
	a.loginEmailRate.Refund(email)
	a.respondWithToken(w, r, http.StatusOK, user)
}

// respondWithToken opens a session for the account (login, registration,
// Google) and answers with the access token and the session's refresh token.
func (a *API) respondWithToken(w http.ResponseWriter, r *http.Request, status int, user models.User) {
	grant, err := a.sessions.Start(r.Context(), user.ID)
	if err != nil {
		serverError(w, "start session", err)
		return
	}
	a.answerSession(w, status, user, grant)
}

// answerSession signs an access token in the grant's session and writes
// AuthResponse.
func (a *API) answerSession(w http.ResponseWriter, status int, user models.User, grant session.Grant) {
	token, expires, err := a.tokens.IssueSession(user.ID, user.Username, grant.FamilyID)
	if err != nil {
		serverError(w, "issue token", err)
		return
	}
	writeJSON(w, status, authResponse{Token: token, RefreshToken: grant.Token, ExpiresAt: expires.UTC(), User: user})
}

// me returns the signed-in account. The client calls it at startup to learn
// whether the stored token is still good (the account may have been deleted).
func (a *API) me(w http.ResponseWriter, r *http.Request) {
	claims, _ := auth.FromContext(r.Context())
	var user models.User
	err := a.db.WithContext(r.Context()).Where("id = ?", claims.UserID).Take(&user).Error
	switch {
	case errors.Is(err, gorm.ErrRecordNotFound):
		writeError(w, http.StatusUnauthorized, "não autenticado")
		return
	case err != nil:
		serverError(w, "find me", err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]models.User{"user": user})
}
