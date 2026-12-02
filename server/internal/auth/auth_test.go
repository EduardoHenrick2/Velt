// server/internal/auth/auth_test.go
package auth

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

const testSecret = "0123456789abcdef0123456789abcdef"

func init() { SetBcryptCost(4) } // bcrypt.MinCost: keeps the tests fast

func TestTokenRoundTrip(t *testing.T) {
	tk := NewTokens(testSecret, time.Hour)
	raw, err := tk.Issue("11111111-1111-1111-1111-111111111111", "ana")
	if err != nil {
		t.Fatal(err)
	}
	got, err := tk.Parse(raw)
	if err != nil || got.UserID != "11111111-1111-1111-1111-111111111111" || got.Username != "ana" {
		t.Fatalf("Parse = %+v, %v", got, err)
	}
}

func TestTokenRejections(t *testing.T) {
	tk := NewTokens(testSecret, time.Hour)
	valid, _ := tk.Issue("id-1", "ana")

	expired := NewTokens(testSecret, time.Hour)
	expired.now = func() time.Time { return time.Now().Add(-2 * time.Hour) }
	expiredToken, _ := expired.Issue("id-1", "ana")

	otherSecret, _ := NewTokens("another-secret-another-secret-0000", time.Hour).Issue("id-1", "ana")

	noneToken, err := jwt.NewWithClaims(jwt.SigningMethodNone, tokenClaims{
		Username: "ana",
		RegisteredClaims: jwt.RegisteredClaims{
			Issuer: Issuer, Subject: "id-1", ExpiresAt: jwt.NewNumericDate(time.Now().Add(time.Hour)),
		},
	}).SignedString(jwt.UnsafeAllowNoneSignatureType)
	if err != nil {
		t.Fatal(err)
	}

	hs512, _ := jwt.NewWithClaims(jwt.SigningMethodHS512, tokenClaims{
		Username: "ana",
		RegisteredClaims: jwt.RegisteredClaims{
			Issuer: Issuer, Subject: "id-1", ExpiresAt: jwt.NewNumericDate(time.Now().Add(time.Hour)),
		},
	}).SignedString([]byte(testSecret))

	wrongIssuer, _ := jwt.NewWithClaims(jwt.SigningMethodHS256, tokenClaims{
		Username: "ana",
		RegisteredClaims: jwt.RegisteredClaims{
			Issuer: "someone-else", Subject: "id-1", ExpiresAt: jwt.NewNumericDate(time.Now().Add(time.Hour)),
		},
	}).SignedString([]byte(testSecret))

	noExpiry, _ := jwt.NewWithClaims(jwt.SigningMethodHS256, tokenClaims{
		Username:         "ana",
		RegisteredClaims: jwt.RegisteredClaims{Issuer: Issuer, Subject: "id-1"},
	}).SignedString([]byte(testSecret))

	cases := map[string]string{
		"empty":        "",
		"garbage":      "not-a-jwt",
		"truncated":    valid[:len(valid)-4],
		"expired":      expiredToken,
		"wrong secret": otherSecret,
		"alg none":     noneToken,
		"other HMAC":   hs512,
		"wrong issuer": wrongIssuer,
		"no expiry":    noExpiry,
	}
	for name, raw := range cases {
		if _, err := tk.Parse(raw); err == nil {
			t.Errorf("%s: token accepted", name)
		}
	}
}

func TestFromRequestHeader(t *testing.T) {
	for header, want := range map[string]string{
		"Bearer abc":   "abc",
		"bearer abc":   "abc",
		"  Bearer abc": "abc",
	} {
		if got, ok := FromRequestHeader(header); !ok || got != want {
			t.Errorf("%q -> %q, %v", header, got, ok)
		}
	}
	for _, header := range []string{"", "Bearer", "Bearer ", "Basic abc", "abc"} {
		if _, ok := FromRequestHeader(header); ok {
			t.Errorf("%q accepted", header)
		}
	}
}

func TestMiddleware(t *testing.T) {
	tk := NewTokens(testSecret, time.Hour)
	var seen Claims
	h := tk.Middleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		seen, _ = FromContext(r.Context())
		w.WriteHeader(http.StatusNoContent)
	}))

	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/", nil))
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("no header: status %d", rec.Code)
	}

	rec = httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/", nil)
	req.Header.Set("Authorization", "Bearer garbage")
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("bad token: status %d", rec.Code)
	}

	raw, _ := tk.Issue("id-9", "bia")
	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodGet, "/", nil)
	req.Header.Set("Authorization", "Bearer "+raw)
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusNoContent || seen.UserID != "id-9" || seen.Username != "bia" {
		t.Fatalf("valid token: status %d, claims %+v", rec.Code, seen)
	}
}

func TestPasswordHashing(t *testing.T) {
	hash, err := HashPassword("senha-forte-1")
	if err != nil {
		t.Fatal(err)
	}
	if hash == "senha-forte-1" || !strings.HasPrefix(hash, "$2") {
		t.Fatalf("not a bcrypt hash: %q", hash)
	}
	if !CheckPassword(hash, "senha-forte-1") || CheckPassword(hash, "senha-forte-2") {
		t.Fatal("CheckPassword gave the wrong answer")
	}
}

func TestPasswordLengthLimits(t *testing.T) {
	if _, err := HashPassword(strings.Repeat("a", MinPasswordLength-1)); err == nil {
		t.Error("short password accepted")
	}
	if _, err := HashPassword(strings.Repeat("a", MaxPasswordBytes+1)); err == nil {
		t.Error("password beyond the bcrypt limit accepted")
	}
	if _, err := HashPassword(strings.Repeat("a", MaxPasswordBytes)); err != nil {
		t.Errorf("72-byte password rejected: %v", err)
	}
}
