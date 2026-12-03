// server/internal/api/google_handlers.go
package api

import (
	"crypto/rand"
	"encoding/base64"
	"errors"
	"fmt"
	"log"
	"net/http"
	"regexp"
	"strings"
	"time"

	"gorm.io/gorm"

	"velt/server/internal/auth"
	"velt/server/internal/avatar"
	"velt/server/internal/models"
)

// POST /api/auth/google (só existe com GOOGLE_CLIENT_ID configurado).
//
// Regras:
//   - "sub" já vinculado a uma conta: entra nela.
//   - e-mail de uma conta por senha: recusa (409). Não vincula sozinho, para que
//     quem controla um e-mail no Google não tome a conta criada com senha.
//   - conta nova: exige o aceite dos termos (termsVersion), como no cadastro.
//
// Contrato em protocol.md, "POST /api/auth/google".

type googleRequest struct {
	IDToken      string  `json:"idToken"`
	TermsVersion *string `json:"termsVersion"`
}

var nonUsernameChars = regexp.MustCompile(`[^A-Za-z0-9_.-]`)

func (a *API) googleLogin(w http.ResponseWriter, r *http.Request) {
	var req googleRequest
	if !decodeJSON(w, r, &req) {
		return
	}
	if strings.TrimSpace(req.IDToken) == "" {
		writeError(w, http.StatusBadRequest, "idToken obrigatório")
		return
	}
	ident, err := a.google.Verify(r.Context(), req.IDToken)
	if err != nil {
		writeError(w, http.StatusUnauthorized, "token do Google inválido")
		return
	}
	db := a.db.WithContext(r.Context())

	var user models.User
	err = db.Where("google_sub = ?", ident.Subject).Take(&user).Error
	switch {
	case err == nil:
		a.refreshGoogleAvatar(r, &user, ident.Picture)
		a.respondWithToken(w, r, http.StatusOK, user)
		return
	case !errors.Is(err, gorm.ErrRecordNotFound):
		serverError(w, "find google user", err)
		return
	}

	email := strings.ToLower(ident.Email)
	err = db.Where("email = ?", email).Take(&user).Error
	switch {
	case err == nil:
		writeError(w, http.StatusConflict, "este e-mail já tem conta com senha. Entre com a senha")
		return
	case !errors.Is(err, gorm.ErrRecordNotFound):
		serverError(w, "find email", err)
		return
	}

	termsVersion, termsAcceptedAt, problem := termsAcceptance(req.TermsVersion, time.Now())
	if problem != "" {
		writeError(w, http.StatusBadRequest, problem)
		return
	}
	if termsVersion == nil {
		writeError(w, http.StatusBadRequest, "aceite os termos para criar a conta")
		return
	}

	username, err := a.freeUsername(r, ident.Email, ident.Name)
	if err != nil {
		serverError(w, "free username", err)
		return
	}

	// Conta sem senha: o hash é de um valor aleatório que ninguém conhece, então
	// o login por senha nunca passa. A coluna password_hash é NOT NULL.
	secret := make([]byte, 32)
	if _, err := rand.Read(secret); err != nil {
		serverError(w, "random secret", err)
		return
	}
	hash, err := auth.HashPassword(base64.StdEncoding.EncodeToString(secret))
	if err != nil {
		serverError(w, "hash placeholder", err)
		return
	}

	sub := ident.Subject
	user = models.User{
		Username:        username,
		Email:           email,
		PasswordHash:    hash,
		GoogleSub:       &sub,
		TermsVersion:    termsVersion,
		TermsAcceptedAt: termsAcceptedAt,
	}
	// Conta nova não tem foto enviada: a do Google (se válida) vira o avatar.
	if avatar.ValidGooglePicture(ident.Picture) {
		picture := ident.Picture
		user.GoogleAvatarURL = &picture
		user.AvatarURL = &picture
	}
	if err := db.Create(&user).Error; err != nil {
		if errors.Is(err, gorm.ErrDuplicatedKey) {
			writeError(w, http.StatusConflict, "conta já existe, tente de novo")
			return
		}
		serverError(w, "create google user", err)
		return
	}
	a.respondWithToken(w, r, http.StatusCreated, user)
}

// refreshGoogleAvatar guarda a foto atual do Google de uma conta que acabou de
// entrar e a usa como avatar se a pessoa não enviou uma foto própria
// (avatar.AfterGoogleLogin). Uma falha aqui é só registrada: não impede o login.
func (a *API) refreshGoogleAvatar(r *http.Request, user *models.User, picture string) {
	if !avatar.ValidGooglePicture(picture) {
		return
	}
	store := gormAvatarStore{db: a.db}
	hasUpload, err := store.hasUpload(r.Context(), user.ID)
	if err != nil {
		log.Printf("api: google avatar user=%q: %v", user.ID, err)
		return
	}
	next := avatar.AfterGoogleLogin(user.AvatarURL, hasUpload, picture)
	updates := map[string]any{"google_avatar_url": picture, "avatar_url": next}
	if err := a.db.WithContext(r.Context()).Model(&models.User{}).Where("id = ?", user.ID).Updates(updates).Error; err != nil {
		log.Printf("api: google avatar user=%q: %v", user.ID, err)
		return
	}
	before := user.AvatarURL
	user.GoogleAvatarURL = &picture
	user.AvatarURL = next
	a.announceAvatarChange(user.ID, before, next)
}

// announceAvatarChange re-announces the account to the members of its servers
// (member_update with the new avatarUrl) when the photo actually changed.
func (a *API) announceAvatarChange(userID string, before, after *string) {
	if sameOptional(before, after) {
		return
	}
	a.presence.UpdateProfile(userID, after)
}

// sameOptional compares two optional strings by value (nil equals nil only).
func sameOptional(a, b *string) bool {
	if a == nil || b == nil {
		return a == b
	}
	return *a == *b
}

// freeUsername deriva um nome de usuário válido a partir do nome ou do e-mail
// do Google e acrescenta um sufixo se já existir (sem distinguir maiúsculas).
func (a *API) freeUsername(r *http.Request, email, name string) (string, error) {
	base := nonUsernameChars.ReplaceAllString(strings.TrimSpace(name), "")
	if base == "" {
		local, _, _ := strings.Cut(email, "@")
		base = nonUsernameChars.ReplaceAllString(local, "")
	}
	if len(base) > 24 {
		base = base[:24]
	}
	if len(base) < minUsernameLength {
		base = "velt" + base
	}
	candidate := base
	for n := 2; n <= 20; n++ {
		var count int64
		if err := a.db.WithContext(r.Context()).
			Model(&models.User{}).
			Where("lower(username) = lower(?)", candidate).
			Count(&count).Error; err != nil {
			return "", err
		}
		if count == 0 {
			return candidate, nil
		}
		candidate = fmt.Sprintf("%s_%d", base, n)
	}
	return "", fmt.Errorf("sem nome de usuário livre para %q", base)
}
