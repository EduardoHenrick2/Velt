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

// T31: REST endpoints (/api/servers, /api/me/avatar, /api/channels/.../messages)
// enforce rate limit keyed by IP + User-Agent.
func TestRESTMiddlewareRateLimitsByIPAndUserAgent(t *testing.T) {
	tokens := auth.NewTokens("0123456789abcdef0123456789abcdef", time.Hour)
	token, _, err := tokens.IssueSession(rateUserID, "ana", "fam-1")
	if err != nil {
		t.Fatal(err)
	}
	h := New(Options{
		Tokens:   tokens,
		RestRate: limit.NewIPRate(1.0/3600, 1),
	})

	for _, path := range []string{"/api/servers", "/api/me/avatar", "/api/channels/11111111-1111-4111-8111-111111111111/messages"} {
		// First request with UA-A on 203.0.113.10 passes the rate-limit middleware
		// (we send an invalid/unhandled method or let auth/handler run; here we check it is not 429).
		req1 := httptest.NewRequest(http.MethodOptions, path, nil)
		req1.RemoteAddr = "203.0.113.10:1234"
		req1.Header.Set("User-Agent", "VeltClient/1.0")
		rec1 := httptest.NewRecorder()
		h.ServeHTTP(rec1, req1)
		if rec1.Code != http.StatusNoContent {
			t.Fatalf("%s preflight OPTIONS: got %d, want 204", path, rec1.Code)
		}

		// Use GET /api/users/{id}/avatar or invalid body so handler doesn't touch nil DB.
		targetPath := path
		method := http.MethodPost
		if path == "/api/me/avatar" {
			method = http.MethodPut
		}
		if path == "/api/servers" {
			method = http.MethodPost
		}
		reqA1 := httptest.NewRequest(method, targetPath, bytes.NewReader([]byte(`{`)))
		reqA1.RemoteAddr = "203.0.113.10:1234"
		reqA1.Header.Set("User-Agent", "UA-"+path)
		reqA1.Header.Set("Authorization", "Bearer "+token)
		recA1 := httptest.NewRecorder()
		h.ServeHTTP(recA1, reqA1)
		if recA1.Code == http.StatusTooManyRequests {
			t.Fatalf("%s first request should not be 429", path)
		}

		// Second request with same IP + User-Agent is blocked with 429 + Retry-After.
		reqA2 := httptest.NewRequest(method, targetPath, bytes.NewReader([]byte(`{`)))
		reqA2.RemoteAddr = "203.0.113.10:5678"
		reqA2.Header.Set("User-Agent", "UA-"+path)
		reqA2.Header.Set("Authorization", "Bearer "+token)
		recA2 := httptest.NewRecorder()
		h.ServeHTTP(recA2, reqA2)
		expect429(t, path+" same IP+UA", recA2, tooManyAttemptsMessage)

		// Different User-Agent on the same IP has its own bucket.
		reqB := httptest.NewRequest(method, targetPath, bytes.NewReader([]byte(`{`)))
		reqB.RemoteAddr = "203.0.113.10:9999"
		reqB.Header.Set("User-Agent", "OtherUA-"+path)
		reqB.Header.Set("Authorization", "Bearer "+token)
		recB := httptest.NewRecorder()
		h.ServeHTTP(recB, reqB)
		if recB.Code == http.StatusTooManyRequests {
			t.Fatalf("%s different User-Agent should not be 429", path)
		}
	}
}
