// server/internal/api/avatar_unit_test.go
//
// T4: avatar handlers against a fake store (no database).
package api

import (
	"bytes"
	"context"
	"encoding/json"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"velt/server/internal/auth"
	"velt/server/internal/avatar"
	"velt/server/internal/handler"
	"velt/server/internal/limit"
	"velt/server/internal/models"
	"velt/server/internal/presence"
)

const avatarUserID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"

// fakeAvatars keeps one photo per user in memory.
type fakeAvatars struct {
	data    map[string][]byte
	version map[string]string
	google  map[string]string
}

func newFakeAvatars() *fakeAvatars {
	return &fakeAvatars{data: map[string][]byte{}, version: map[string]string{}, google: map[string]string{}}
}

func (f *fakeAvatars) user(id string) models.User {
	u := models.User{ID: id, Username: "ana"}
	if v, ok := f.version[id]; ok {
		url := avatar.URL(id, v)
		u.AvatarURL = &url
	} else if g, ok := f.google[id]; ok {
		u.AvatarURL = &g
	}
	return u
}

func (f *fakeAvatars) SaveUpload(_ context.Context, id string, data []byte, version string) (models.User, error) {
	f.data[id], f.version[id] = data, version
	return f.user(id), nil
}

func (f *fakeAvatars) RemoveUpload(_ context.Context, id string) (models.User, error) {
	delete(f.data, id)
	delete(f.version, id)
	return f.user(id), nil
}

func (f *fakeAvatars) Load(_ context.Context, id string) ([]byte, string, bool, error) {
	d, ok := f.data[id]
	return d, f.version[id], ok, nil
}

func newAvatarAPI(store avatarStore, rate *limit.IPRate) *API {
	return &API{
		avatars:    store,
		avatarRate: rate,
		presence:   presence.New(),
		origins:    handler.NewOriginPolicy(nil),
	}
}

func pngBytes(t *testing.T, w, h int) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			img.Set(x, y, color.RGBA{200, 10, 10, 255})
		}
	}
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

// multipartBody builds a body with the file in field.
func multipartBody(t *testing.T, field string, file []byte) (*bytes.Buffer, string) {
	t.Helper()
	var body bytes.Buffer
	mw := multipart.NewWriter(&body)
	_ = mw.WriteField("other", "ignored")
	fw, err := mw.CreateFormFile(field, "foto.png")
	if err != nil {
		t.Fatal(err)
	}
	_, _ = fw.Write(file)
	_ = mw.Close()
	return &body, mw.FormDataContentType()
}

func upload(t *testing.T, a *API, field string, file []byte) (int, map[string]any) {
	t.Helper()
	body, ctype := multipartBody(t, field, file)
	req := httptest.NewRequest(http.MethodPut, "/api/me/avatar", body)
	req.Header.Set("Content-Type", ctype)
	req = req.WithContext(auth.WithClaims(req.Context(), auth.Claims{UserID: avatarUserID, Username: "ana"}))
	rec := httptest.NewRecorder()
	a.uploadAvatar(rec, req)
	var out map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &out)
	return rec.Code, out
}

func TestUploadAvatarStoresTheReencodedImage(t *testing.T) {
	store := newFakeAvatars()
	a := newAvatarAPI(store, nil)
	watcher := presence.NewClient(avatarUserID, "ana", nil)
	a.presence.Register(watcher)
	a.presence.Subscribe(watcher, "s1", models.RoleOwner)
	<-watcher.Send // own online event

	status, out := upload(t, a, "avatar", pngBytes(t, 512, 300))
	if status != http.StatusOK {
		t.Fatalf("status %d %v", status, out)
	}
	stored := store.data[avatarUserID]
	img, err := jpeg.Decode(bytes.NewReader(stored))
	if err != nil || img.Bounds().Dx() != avatar.Size || img.Bounds().Dy() != avatar.Size {
		t.Fatalf("stored image is not a %dpx JPEG: %v", avatar.Size, err)
	}
	want := avatar.URL(avatarUserID, avatar.Version(stored))
	if got := out["user"].(map[string]any)["avatarUrl"]; got != want {
		t.Fatalf("avatarUrl = %v, want %s", got, want)
	}

	// The members see the new photo.
	var ev presence.Event
	if err := json.Unmarshal(<-watcher.Send, &ev); err != nil || ev.AvatarURL == nil || *ev.AvatarURL != want {
		t.Fatalf("member_update: %+v (%v)", ev, err)
	}
}

func TestUploadAvatarRefusals(t *testing.T) {
	webp := []byte("RIFF\x24\x00\x00\x00WEBPVP8 ")
	svg := []byte(`<svg xmlns="http://www.w3.org/2000/svg"/>`)
	good := pngBytes(t, 8, 8)
	cases := []struct {
		name    string
		field   string
		file    []byte
		status  int
		message string
	}{
		{"webp", "avatar", webp, http.StatusUnsupportedMediaType, avatarUnsupportedMessage},
		{"svg", "avatar", svg, http.StatusUnsupportedMediaType, avatarUnsupportedMessage},
		{"corrupt png", "avatar", good[:len(good)/2], http.StatusBadRequest, avatarInvalidMessage},
		{"too many pixels", "avatar", pngBytes(t, avatar.MaxDimension+1, 1), http.StatusBadRequest, avatarInvalidMessage},
		{"over 5 MB", "avatar", append(append([]byte{}, good...), make([]byte, avatar.MaxUploadBytes)...), http.StatusRequestEntityTooLarge, avatarTooBigMessage},
		{"wrong field", "foto", good, http.StatusBadRequest, avatarFieldMessage},
		{"empty file", "avatar", nil, http.StatusBadRequest, avatarFieldMessage},
	}
	for _, tc := range cases {
		store := newFakeAvatars()
		status, out := upload(t, newAvatarAPI(store, nil), tc.field, tc.file)
		if status != tc.status || out["error"] != tc.message {
			t.Errorf("%s: %d %v, want %d %q", tc.name, status, out, tc.status, tc.message)
		}
		if len(store.data) != 0 {
			t.Errorf("%s: something was stored", tc.name)
		}
	}
}

func TestExactly5MBIsAccepted(t *testing.T) {
	good := pngBytes(t, 8, 8)
	// A valid PNG padded to exactly the limit: decoders stop at IEND.
	file := append(append([]byte{}, good...), make([]byte, avatar.MaxUploadBytes-len(good))...)
	if status, out := upload(t, newAvatarAPI(newFakeAvatars(), nil), "avatar", file); status != http.StatusOK {
		t.Fatalf("5 MB exactly: %d %v", status, out)
	}
}

func TestUploadAvatarNeedsMultipart(t *testing.T) {
	a := newAvatarAPI(newFakeAvatars(), nil)
	req := httptest.NewRequest(http.MethodPut, "/api/me/avatar", bytes.NewReader(pngBytes(t, 4, 4)))
	req.Header.Set("Content-Type", "image/png")
	req = req.WithContext(auth.WithClaims(req.Context(), auth.Claims{UserID: avatarUserID}))
	rec := httptest.NewRecorder()
	a.uploadAvatar(rec, req)
	if rec.Code != http.StatusBadRequest || !strings.Contains(rec.Body.String(), avatarFieldMessage) {
		t.Fatalf("raw body: %d %s", rec.Code, rec.Body)
	}
}

func TestUploadAvatarIsRateLimitedPerAccount(t *testing.T) {
	a := newAvatarAPI(newFakeAvatars(), limit.NewIPRate(0.001, 1))
	if status, _ := upload(t, a, "avatar", pngBytes(t, 4, 4)); status != http.StatusOK {
		t.Fatalf("first upload: %d", status)
	}
	if status, out := upload(t, a, "avatar", pngBytes(t, 4, 4)); status != http.StatusTooManyRequests || out["error"] != avatarRateMessage {
		t.Fatalf("second upload: %d %v", status, out)
	}
}

func TestDeleteAvatarFallsBackToGoogle(t *testing.T) {
	store := newFakeAvatars()
	store.google[avatarUserID] = "https://lh3.googleusercontent.com/a/x"
	a := newAvatarAPI(store, nil)
	upload(t, a, "avatar", pngBytes(t, 4, 4))

	req := httptest.NewRequest(http.MethodDelete, "/api/me/avatar", nil)
	req = req.WithContext(auth.WithClaims(req.Context(), auth.Claims{UserID: avatarUserID}))
	rec := httptest.NewRecorder()
	a.deleteAvatar(rec, req)
	var out map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &out)
	if rec.Code != http.StatusOK || out["user"].(map[string]any)["avatarUrl"] != "https://lh3.googleusercontent.com/a/x" {
		t.Fatalf("delete: %d %v", rec.Code, out)
	}
	if len(store.data) != 0 {
		t.Fatal("photo not removed")
	}
}

// getAvatar goes through the API's CORS wrapper, which sets no-store on
// everything: the avatar must override it.
func serveGetAvatar(a *API, id string, header http.Header) *httptest.ResponseRecorder {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/users/{id}/avatar", a.getAvatar)
	req := httptest.NewRequest(http.MethodGet, "/api/users/"+id+"/avatar?v=x", nil)
	for k, v := range header {
		req.Header[k] = v
	}
	rec := httptest.NewRecorder()
	a.cors(mux).ServeHTTP(rec, req)
	return rec
}

func TestGetAvatarHeadersAndConditionalRequests(t *testing.T) {
	store := newFakeAvatars()
	a := newAvatarAPI(store, nil)
	upload(t, a, "avatar", pngBytes(t, 4, 4))
	etag := avatar.ETag(store.version[avatarUserID])

	rec := serveGetAvatar(a, avatarUserID, nil)
	h := rec.Header()
	if rec.Code != http.StatusOK || !bytes.Equal(rec.Body.Bytes(), store.data[avatarUserID]) {
		t.Fatalf("get: %d", rec.Code)
	}
	for key, want := range map[string]string{
		"Content-Type":            "image/jpeg",
		"Cache-Control":           "public, max-age=31536000, immutable",
		"ETag":                    etag,
		"X-Content-Type-Options":  "nosniff",
		"Content-Security-Policy": "default-src 'none'",
	} {
		if got := h.Get(key); got != want {
			t.Errorf("%s = %q, want %q", key, got, want)
		}
	}

	rec = serveGetAvatar(a, avatarUserID, http.Header{"If-None-Match": {etag}})
	if rec.Code != http.StatusNotModified || rec.Body.Len() != 0 {
		t.Fatalf("conditional get: %d (%d bytes)", rec.Code, rec.Body.Len())
	}

	for _, id := range []string{"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", "nope"} {
		if rec := serveGetAvatar(a, id, nil); rec.Code != http.StatusNotFound {
			t.Errorf("id %s: %d", id, rec.Code)
		}
	}
}
