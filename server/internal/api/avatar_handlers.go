// server/internal/api/avatar_handlers.go
//
// Profile photo (protocol.md, "Avatar"): upload, removal and public reading.
package api

import (
	"context"
	"errors"
	"io"
	"net/http"
	"strconv"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"velt/server/internal/auth"
	"velt/server/internal/avatar"
	"velt/server/internal/models"
)

// Messages of the avatar endpoints.
const (
	avatarFieldMessage       = "envie a imagem no campo avatar"
	avatarTooBigMessage      = "imagem maior que 5 MB"
	avatarUnsupportedMessage = "formato não suportado, use PNG, JPG ou GIF"
	avatarInvalidMessage     = "imagem inválida ou grande demais (máximo 4096×4096)"
	avatarRateMessage        = "muitas trocas de foto, aguarde um pouco"
	avatarNotFoundMessage    = "foto não encontrada"
)

// multipartOverhead is room for the multipart envelope (boundaries, part
// headers, a small extra field) on top of the 5 MB file itself.
const multipartOverhead = 64 << 10

// avatarProcessSlots bounds how many uploads are decoded at once: a 4096x4096
// image takes ~64 MB while it is scaled.
const avatarProcessSlots = 2

// errAccountGone: the token is valid but the account no longer exists.
var errAccountGone = errors.New("account not found")

// avatarStore keeps uploaded photos. gormAvatarStore is the PostgreSQL one;
// handler tests use a fake.
type avatarStore interface {
	// SaveUpload stores the processed image and points avatar_url at it.
	SaveUpload(ctx context.Context, userID string, data []byte, version string) (models.User, error)
	// RemoveUpload deletes the uploaded image; avatar_url goes back to the
	// Google photo, or null.
	RemoveUpload(ctx context.Context, userID string) (models.User, error)
	// Load returns the stored image; ok is false when there is none.
	Load(ctx context.Context, userID string) (data []byte, version string, ok bool, err error)
}

type gormAvatarStore struct{ db *gorm.DB }

func (s gormAvatarStore) SaveUpload(ctx context.Context, userID string, data []byte, version string) (models.User, error) {
	var user models.User
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		row := models.UserAvatar{UserID: userID, ContentType: avatar.ContentType, Data: data, SHA256: version}
		if err := tx.Clauses(clause.OnConflict{
			Columns:   []clause.Column{{Name: "user_id"}},
			DoUpdates: clause.AssignmentColumns([]string{"content_type", "data", "sha256", "updated_at"}),
		}).Create(&row).Error; err != nil {
			return err
		}
		res := tx.Model(&models.User{}).Where("id = ?", userID).Update("avatar_url", avatar.URL(userID, version))
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected == 0 {
			return errAccountGone
		}
		return tx.Where("id = ?", userID).Take(&user).Error
	})
	return user, err
}

func (s gormAvatarStore) RemoveUpload(ctx context.Context, userID string) (models.User, error) {
	var user models.User
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Where("user_id = ?", userID).Delete(&models.UserAvatar{}).Error; err != nil {
			return err
		}
		res := tx.Exec("UPDATE users SET avatar_url = google_avatar_url WHERE id = ?", userID)
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected == 0 {
			return errAccountGone
		}
		return tx.Where("id = ?", userID).Take(&user).Error
	})
	return user, err
}

func (s gormAvatarStore) Load(ctx context.Context, userID string) ([]byte, string, bool, error) {
	var row models.UserAvatar
	res := s.db.WithContext(ctx).Where("user_id = ?", userID).Limit(1).Find(&row)
	if res.Error != nil {
		return nil, "", false, res.Error
	}
	if res.RowsAffected == 0 {
		return nil, "", false, nil
	}
	return row.Data, row.SHA256, true, nil
}

// hasUpload tells whether the account has a photo of its own (the
// Google login must not replace it).
func (s gormAvatarStore) hasUpload(ctx context.Context, userID string) (bool, error) {
	var n int64
	err := s.db.WithContext(ctx).Model(&models.UserAvatar{}).Where("user_id = ?", userID).Count(&n).Error
	return n > 0, err
}

// acquireAvatarSlot waits for a processing slot. It returns false if the
// request ended first. Without slots configured (tests) it never waits.
func (a *API) acquireAvatarSlot(ctx context.Context) (release func(), ok bool) {
	if a.avatarSlots == nil {
		return func() {}, true
	}
	select {
	case a.avatarSlots <- struct{}{}:
		return func() { <-a.avatarSlots }, true
	case <-ctx.Done():
		return nil, false
	}
}

// readAvatarField reads the "avatar" part of a multipart body, at most
// avatar.MaxUploadBytes. On failure it has already answered the client.
func readAvatarField(w http.ResponseWriter, r *http.Request) ([]byte, bool) {
	r.Body = http.MaxBytesReader(w, r.Body, avatar.MaxUploadBytes+multipartOverhead)
	mr, err := r.MultipartReader()
	if err != nil {
		writeError(w, http.StatusBadRequest, avatarFieldMessage)
		return nil, false
	}
	tooBig := func(err error) bool {
		var maxErr *http.MaxBytesError
		return errors.As(err, &maxErr)
	}
	for {
		part, err := mr.NextPart()
		if err == io.EOF {
			writeError(w, http.StatusBadRequest, avatarFieldMessage)
			return nil, false
		}
		if err != nil {
			if tooBig(err) {
				writeError(w, http.StatusRequestEntityTooLarge, avatarTooBigMessage)
			} else {
				writeError(w, http.StatusBadRequest, avatarFieldMessage)
			}
			return nil, false
		}
		if part.FormName() != "avatar" {
			continue // NextPart discards the rest of this part
		}
		data, err := io.ReadAll(io.LimitReader(part, avatar.MaxUploadBytes+1))
		switch {
		case tooBig(err), err == nil && len(data) > avatar.MaxUploadBytes:
			writeError(w, http.StatusRequestEntityTooLarge, avatarTooBigMessage)
			return nil, false
		case err != nil, len(data) == 0:
			writeError(w, http.StatusBadRequest, avatarFieldMessage)
			return nil, false
		}
		return data, true
	}
}

// uploadAvatar serves PUT /api/me/avatar: multipart field "avatar", up to
// 5 MB, PNG/JPEG/GIF by signature, at most 4096x4096. The stored image is a
// re-encoded 256x256 JPEG (no EXIF). Answers 200 {"user"}; the account's
// servers get member_update with the new avatarUrl.
func (a *API) uploadAvatar(w http.ResponseWriter, r *http.Request) {
	claims, _ := auth.FromContext(r.Context())
	if !allowOr429(w, a.avatarRate, claims.UserID, avatarRateMessage) {
		return
	}
	data, ok := readAvatarField(w, r)
	if !ok {
		return
	}
	release, ok := a.acquireAvatarSlot(r.Context())
	if !ok {
		return // the client gave up
	}
	stored, err := avatar.Process(data)
	release()
	switch {
	case errors.Is(err, avatar.ErrUnsupported):
		writeError(w, http.StatusUnsupportedMediaType, avatarUnsupportedMessage)
		return
	case errors.Is(err, avatar.ErrInvalid):
		writeError(w, http.StatusBadRequest, avatarInvalidMessage)
		return
	case err != nil:
		serverError(w, "process avatar", err)
		return
	}

	user, err := a.avatars.SaveUpload(r.Context(), claims.UserID, stored, avatar.Version(stored))
	switch {
	case errors.Is(err, errAccountGone):
		writeError(w, http.StatusUnauthorized, "não autenticado")
		return
	case err != nil:
		serverError(w, "save avatar", err)
		return
	}
	a.presence.UpdateProfile(user.ID, user.AvatarURL)
	writeJSON(w, http.StatusOK, map[string]models.User{"user": user})
}

// deleteAvatar serves DELETE /api/me/avatar: the uploaded photo is removed and
// avatarUrl goes back to the Google photo, or null. Answers 200 {"user"}.
func (a *API) deleteAvatar(w http.ResponseWriter, r *http.Request) {
	claims, _ := auth.FromContext(r.Context())
	// Same budget as uploads: swapping the photo back and forth is one action.
	if !allowOr429(w, a.avatarRate, claims.UserID, avatarRateMessage) {
		return
	}
	user, err := a.avatars.RemoveUpload(r.Context(), claims.UserID)
	switch {
	case errors.Is(err, errAccountGone):
		writeError(w, http.StatusUnauthorized, "não autenticado")
		return
	case err != nil:
		serverError(w, "remove avatar", err)
		return
	}
	a.presence.UpdateProfile(user.ID, user.AvatarURL)
	writeJSON(w, http.StatusOK, map[string]models.User{"user": user})
}

// getAvatar serves GET /api/users/{id}/avatar, public (an <img> sends no
// token). The URL carries the version, so the answer is cached for good.
func (a *API) getAvatar(w http.ResponseWriter, r *http.Request) {
	userID := r.PathValue("id")
	if !isUUID(userID) {
		writeError(w, http.StatusNotFound, avatarNotFoundMessage)
		return
	}
	data, version, ok, err := a.avatars.Load(r.Context(), userID)
	if err != nil {
		serverError(w, "load avatar", err)
		return
	}
	if !ok {
		writeError(w, http.StatusNotFound, avatarNotFoundMessage)
		return
	}
	etag := avatar.ETag(version)
	h := w.Header()
	h.Set("Cache-Control", "public, max-age=31536000, immutable") // replaces the API's no-store
	h.Set("ETag", etag)
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("Content-Security-Policy", "default-src 'none'")
	if r.Header.Get("If-None-Match") == etag {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	h.Set("Content-Type", avatar.ContentType)
	h.Set("Content-Length", strconv.Itoa(len(data)))
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(data)
}
