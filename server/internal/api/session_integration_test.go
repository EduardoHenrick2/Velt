// server/internal/api/session_integration_test.go
//
// T33 against PostgreSQL (VELT_TEST_DATABASE_URL): login opens a session,
// refresh rotates it, reuse kills it, logout ends it; only hashes are stored.
package api

import (
	"testing"
	"time"
)

func TestSessionLifecycle(t *testing.T) {
	e := newEnv(t, nil, nil)
	name := "ses_" + randomSuffix()
	e.register(t, name)

	status, out := e.do(t, "POST", "/api/auth/login", "", map[string]string{"email": name + "@example.com", "password": "senha-forte-1"})
	if status != 200 {
		t.Fatalf("login: %d %v", status, out)
	}
	first, _ := out["refreshToken"].(string)
	expires, err := time.Parse(time.RFC3339, out["expiresAt"].(string))
	if first == "" || out["token"] == "" || err != nil || time.Until(expires) <= 0 {
		t.Fatalf("login response: %v", out)
	}

	var stored int64
	e.db.Table("refresh_tokens").Where("token_hash = ?", first).Count(&stored)
	if stored != 0 {
		t.Fatal("the raw refresh token is in the database")
	}

	status, out = e.do(t, "POST", "/api/auth/refresh", "", map[string]string{"refreshToken": first})
	second, _ := out["refreshToken"].(string)
	if status != 200 || second == "" || second == first || out["user"] == nil {
		t.Fatalf("refresh: %d %v", status, out)
	}
	// The new access token works.
	if status, _ := e.do(t, "GET", "/api/me", out["token"].(string), nil); status != 200 {
		t.Fatalf("/api/me with the renewed token: %d", status)
	}

	// Replay of the first token: 401 and the whole session dies.
	if status, _ := e.do(t, "POST", "/api/auth/refresh", "", map[string]string{"refreshToken": first}); status != 401 {
		t.Fatalf("replay: %d", status)
	}
	if status, _ := e.do(t, "POST", "/api/auth/refresh", "", map[string]string{"refreshToken": second}); status != 401 {
		t.Fatalf("newest token after reuse: %d", status)
	}

	// A fresh login, then logout.
	_, out = e.do(t, "POST", "/api/auth/login", "", map[string]string{"email": name + "@example.com", "password": "senha-forte-1"})
	third := out["refreshToken"].(string)
	if status, _ := e.do(t, "POST", "/api/auth/logout", "", map[string]string{"refreshToken": third}); status != 204 {
		t.Fatalf("logout: %d", status)
	}
	if status, _ := e.do(t, "POST", "/api/auth/refresh", "", map[string]string{"refreshToken": third}); status != 401 {
		t.Fatalf("refresh after logout: %d", status)
	}
}
