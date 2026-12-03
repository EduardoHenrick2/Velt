// server/internal/api/rate_unit_test.go
//
// T31: every 429 of the API carries Retry-After, and the per-account limits
// answer before touching the database (a.db is nil in these tests, so a
// request that got past the limit would panic).
package api

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"
	"time"

	"velt/server/internal/auth"
	"velt/server/internal/handler"
	"velt/server/internal/limit"
	"velt/server/internal/presence"
)

const rateUserID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc"

// drained returns a limiter whose only token for key is already spent.
func drained(key string) *limit.IPRate {
	r := limit.NewIPRate(1.0/3600, 1)
	r.Allow(key, time.Now())
	return r
}

func asAccount(r *http.Request) *http.Request {
	return r.WithContext(auth.WithClaims(r.Context(), auth.Claims{UserID: rateUserID, Username: "ana"}))
}

// expect429 checks status, Retry-After (whole seconds >= 1) and message.
func expect429(t *testing.T, name string, rec *httptest.ResponseRecorder, message string) {
	t.Helper()
	if rec.Code != http.StatusTooManyRequests {
		t.Fatalf("%s: status %d, want 429 (%s)", name, rec.Code, rec.Body)
	}
	secs, err := strconv.Atoi(rec.Header().Get("Retry-After"))
	if err != nil || secs < 1 {
		t.Fatalf("%s: Retry-After = %q", name, rec.Header().Get("Retry-After"))
	}
	var out map[string]string
	_ = json.Unmarshal(rec.Body.Bytes(), &out)
	if out["error"] != message {
		t.Fatalf("%s: error = %q, want %q", name, out["error"], message)
	}
}

func TestPerAccountLimitsAnswer429WithRetryAfter(t *testing.T) {
	cases := []struct {
		name    string
		api     *API
		call    func(a *API, w http.ResponseWriter, r *http.Request)
		method  string
		message string
	}{
		{"create server", &API{serverCreateRate: drained(rateUserID)},
			(*API).createServer, http.MethodPost, serverCreateRateMessage},
		{"rename server", &API{serverEditRate: drained(rateUserID)},
			(*API).updateServer, http.MethodPatch, serverEditRateMessage},
		{"accept invite", &API{inviteAcceptRate: drained(rateUserID)},
			(*API).acceptInvite, http.MethodPost, "convites aceitos demais em pouco tempo, aguarde um pouco"},
		{"upload avatar", &API{avatarRate: drained(rateUserID)},
			(*API).uploadAvatar, http.MethodPut, avatarRateMessage},
		{"delete avatar", &API{avatarRate: drained(rateUserID)},
			(*API).deleteAvatar, http.MethodDelete, avatarRateMessage},
		{"post message", &API{messageRate: drained(rateUserID)},
			(*API).postMessage, http.MethodPost, "mensagens demais, aguarde um instante"},
	}
	for _, tc := range cases {
		req := asAccount(httptest.NewRequest(tc.method, "/x", bytes.NewReader([]byte(`{"name":"x"}`))))
		req.SetPathValue("id", "11111111-1111-4111-8111-111111111111")
		req.SetPathValue("code", "ABCDEF")
		rec := httptest.NewRecorder()
		tc.call(tc.api, rec, req)
		expect429(t, tc.name, rec, tc.message)
	}
}

// Upload and removal share one budget: swapping the photo back and forth is
// one action.
func TestAvatarUploadAndRemovalShareTheBudget(t *testing.T) {
	store := newFakeAvatars()
	a := newAvatarAPI(store, limit.NewIPRate(1.0/3600, 1))
	if status, _ := upload(t, a, "avatar", pngBytes(t, 4, 4)); status != http.StatusOK {
		t.Fatalf("upload: %d", status)
	}
	rec := httptest.NewRecorder()
	a.deleteAvatar(rec, asAccountID(httptest.NewRequest(http.MethodDelete, "/api/me/avatar", nil), avatarUserID))
	expect429(t, "delete after upload", rec, avatarRateMessage)
}

func asAccountID(r *http.Request, id string) *http.Request {
	return r.WithContext(auth.WithClaims(r.Context(), auth.Claims{UserID: id}))
}

// Login per e-mail: the budget is checked before the database, with the same
// message as the per-IP limit, whether or not the e-mail has an account.
func TestLoginEmailBudgetAnswersBeforeTheLookup(t *testing.T) {
	for _, email := range []string{"existe@example.com", "ninguem@example.com"} {
		a := &API{loginEmailRate: drained(email)}
		body, _ := json.Marshal(map[string]string{"email": "  " + email + " ", "password": "qualquer-senha"})
		rec := httptest.NewRecorder()
		a.login(rec, httptest.NewRequest(http.MethodPost, "/api/auth/login", bytes.NewReader(body)))
		expect429(t, email, rec, tooManyAttemptsMessage)
	}
}

// The e-mail key is normalized: changing case or spaces does not get a new budget.
func TestLoginEmailBudgetKeyIsNormalized(t *testing.T) {
	a := &API{loginEmailRate: drained("ana@example.com")}
	body, _ := json.Marshal(map[string]string{"email": "ANA@Example.COM", "password": "x"})
	rec := httptest.NewRecorder()
	a.login(rec, httptest.NewRequest(http.MethodPost, "/api/auth/login", bytes.NewReader(body)))
	expect429(t, "upper-case e-mail", rec, tooManyAttemptsMessage)
}

// Without TRUST_PROXY a forged X-Forwarded-For does not buy a new per-IP budget.
func TestForgedForwardedForDoesNotBypassTheIPLimit(t *testing.T) {
	a := &API{authRate: limit.NewIPRate(1.0/3600, 1), origins: handler.NewOriginPolicy(nil), presence: presence.New()}
	h := a.limited(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusNoContent) })
	for i, forged := range []string{"1.1.1.1", "2.2.2.2"} {
		req := httptest.NewRequest(http.MethodPost, "/api/auth/login", nil)
		req.RemoteAddr = "203.0.113.7:5555"
		req.Header.Set("X-Forwarded-For", forged)
		rec := httptest.NewRecorder()
		h(rec, req)
		if i == 0 && rec.Code != http.StatusNoContent {
			t.Fatalf("first request: %d", rec.Code)
		}
		if i == 1 {
			expect429(t, "forged X-Forwarded-For", rec, tooManyAttemptsMessage)
		}
	}
}
