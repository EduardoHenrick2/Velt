// server/internal/api/api_test.go
//
// Integration tests against a real PostgreSQL. They are skipped unless
// VELT_TEST_DATABASE_URL is set, for example:
//
//	docker compose up -d postgres
//	VELT_TEST_DATABASE_URL="postgres://velt:velt_dev_password@localhost:5432/velt?sslmode=disable" go test ./internal/api
//
// Every test creates accounts with random names, so reruns never collide and
// nothing is deleted.
package api

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"gorm.io/gorm"

	"velt/server/internal/auth"
	"velt/server/internal/database"
	"velt/server/internal/limit"
	"velt/server/internal/presence"
)

func init() { auth.SetBcryptCost(4) }

type testEnv struct {
	srv      *httptest.Server
	db       *gorm.DB
	presence *presence.Hub
}

func newEnv(t *testing.T, origins []string, rate *limit.IPRate) *testEnv {
	t.Helper()
	return newEnvWith(t, func(o *Options) {
		o.AllowedOrigins = origins
		o.AuthRate = rate
	})
}

// newEnvWith builds the API over a real database; tweak adjusts the options.
func newEnvWith(t *testing.T, tweak func(*Options)) *testEnv {
	t.Helper()
	dsn := os.Getenv("VELT_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("VELT_TEST_DATABASE_URL not set")
	}
	ctx := context.Background()
	gdb, err := database.Open(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	if err := database.Migrate(ctx, gdb); err != nil {
		t.Fatal(err)
	}
	// Migrating twice must be harmless: it runs at every start.
	if err := database.Migrate(ctx, gdb); err != nil {
		t.Fatalf("second migration: %v", err)
	}
	hub := presence.New()
	opts := Options{
		DB:       gdb,
		Tokens:   auth.NewTokens("0123456789abcdef0123456789abcdef", time.Hour),
		Presence: hub,
		AppURL:   "https://velt.example.com",
	}
	if tweak != nil {
		tweak(&opts)
	}
	srv := httptest.NewServer(New(opts))
	t.Cleanup(srv.Close)
	return &testEnv{srv: srv, db: gdb, presence: hub}
}
func randomSuffix() string {
	b := make([]byte, 5)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

// do sends a JSON request and returns the status and the decoded body.
func (e *testEnv) do(t *testing.T, method, path, token string, body any) (int, map[string]any) {
	t.Helper()
	var reader io.Reader
	if body != nil {
		raw, _ := json.Marshal(body)
		reader = bytes.NewReader(raw)
	}
	req, _ := http.NewRequest(method, e.srv.URL+path, reader)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	var out map[string]any
	_ = json.NewDecoder(resp.Body).Decode(&out)
	return resp.StatusCode, out
}

func (e *testEnv) register(t *testing.T, name string) (token, id string) {
	t.Helper()
	status, out := e.do(t, "POST", "/api/auth/register", "", map[string]string{
		"username": name, "email": name + "@example.com", "password": "senha-forte-1",
	})
	if status != http.StatusCreated {
		t.Fatalf("register %s: status %d %v", name, status, out)
	}
	user := out["user"].(map[string]any)
	return out["token"].(string), user["id"].(string)
}

func TestRegisterLoginAndMe(t *testing.T) {
	e := newEnv(t, nil, nil)
	name := "ana_" + randomSuffix()
	token, id := e.register(t, name)

	status, out := e.do(t, "POST", "/api/auth/register", "", map[string]string{
		"username": strings.ToUpper(name), "email": "x" + name + "@example.com", "password": "senha-forte-1",
	})
	if status != http.StatusConflict {
		t.Fatalf("username differing only by case: status %d %v", status, out)
	}
	status, _ = e.do(t, "POST", "/api/auth/register", "", map[string]string{
		"username": "other_" + randomSuffix(), "email": strings.ToUpper(name) + "@example.com", "password": "senha-forte-1",
	})
	if status != http.StatusConflict {
		t.Fatalf("e-mail differing only by case: status %d", status)
	}

	status, out = e.do(t, "POST", "/api/auth/login", "", map[string]string{"email": strings.ToUpper(name) + "@Example.com", "password": "senha-forte-1"})
	if status != http.StatusOK || out["token"] == "" {
		t.Fatalf("login: status %d %v", status, out)
	}
	if _, leaked := out["user"].(map[string]any)["passwordHash"]; leaked {
		t.Fatal("password hash in the response")
	}
	if strings.Contains(out["user"].(map[string]any)["id"].(string), " ") || out["user"].(map[string]any)["id"] != id {
		t.Fatalf("login returned another account: %v", out)
	}

	status, out = e.do(t, "GET", "/api/me", token, nil)
	if status != http.StatusOK || out["user"].(map[string]any)["username"] != name {
		t.Fatalf("me: status %d %v", status, out)
	}
}

func TestBadCredentialsAreIndistinguishable(t *testing.T) {
	e := newEnv(t, nil, nil)
	name := "bia_" + randomSuffix()
	e.register(t, name)

	s1, b1 := e.do(t, "POST", "/api/auth/login", "", map[string]string{"email": name + "@example.com", "password": "senha-errada-9"})
	s2, b2 := e.do(t, "POST", "/api/auth/login", "", map[string]string{"email": "nobody-" + randomSuffix() + "@example.com", "password": "senha-errada-9"})
	if s1 != http.StatusUnauthorized || s2 != http.StatusUnauthorized || b1["error"] != b2["error"] {
		t.Fatalf("wrong password: %d %v / unknown e-mail: %d %v", s1, b1, s2, b2)
	}
}

func TestRegisterValidation(t *testing.T) {
	e := newEnv(t, nil, nil)
	cases := map[string]map[string]string{
		"short username": {"username": "ab", "email": "a@example.com", "password": "senha-forte-1"},
		"bad characters": {"username": "a b c", "email": "a@example.com", "password": "senha-forte-1"},
		"bad e-mail":     {"username": "valid_name", "email": "not-an-email", "password": "senha-forte-1"},
		"display name":   {"username": "valid_name", "email": "Ana <a@example.com>", "password": "senha-forte-1"},
		"short password": {"username": "valid_name", "email": "a@example.com", "password": "1234567"},
		"long password":  {"username": "valid_name", "email": "a@example.com", "password": strings.Repeat("x", 73)},
	}
	for name, body := range cases {
		if status, out := e.do(t, "POST", "/api/auth/register", "", body); status != http.StatusBadRequest {
			t.Errorf("%s: status %d %v", name, status, out)
		}
	}
	if status, _ := e.do(t, "POST", "/api/auth/register", "", nil); status != http.StatusBadRequest {
		t.Errorf("empty body: status %d", status)
	}
}

func TestServersAndChannels(t *testing.T) {
	e := newEnv(t, nil, nil)
	ana, _ := e.register(t, "ana_"+randomSuffix())
	bia, _ := e.register(t, "bia_"+randomSuffix())

	if status, _ := e.do(t, "GET", "/api/servers", "", nil); status != http.StatusUnauthorized {
		t.Fatalf("no token: status %d", status)
	}
	if status, _ := e.do(t, "GET", "/api/servers", "garbage", nil); status != http.StatusUnauthorized {
		t.Fatalf("bad token: status %d", status)
	}

	status, out := e.do(t, "GET", "/api/servers", ana, nil)
	if status != http.StatusOK || len(out["servers"].([]any)) != 0 {
		t.Fatalf("new account must have no servers: %d %v", status, out)
	}

	for _, bad := range []string{"", "   ", strings.Repeat("x", 65)} {
		if status, _ := e.do(t, "POST", "/api/servers", ana, map[string]string{"name": bad}); status != http.StatusBadRequest {
			t.Errorf("server name %q: status %d", bad, status)
		}
	}

	status, out = e.do(t, "POST", "/api/servers", ana, map[string]string{"name": "  Meu Servidor  "})
	if status != http.StatusCreated {
		t.Fatalf("create server: %d %v", status, out)
	}
	server := out["server"].(map[string]any)
	serverID := server["id"].(string)
	if server["name"] != "Meu Servidor" || server["role"] != "owner" || len(server["channels"].([]any)) != 2 {
		t.Fatalf("unexpected server: %v", server)
	}

	status, out = e.do(t, "GET", "/api/servers", ana, nil)
	if status != http.StatusOK || len(out["servers"].([]any)) != 1 {
		t.Fatalf("list: %d %v", status, out)
	}

	status, out = e.do(t, "GET", "/api/servers/"+serverID+"/channels", ana, nil)
	if status != http.StatusOK {
		t.Fatalf("channels: %d %v", status, out)
	}
	channels := out["channels"].([]any)
	first, second := channels[0].(map[string]any), channels[1].(map[string]any)
	if len(channels) != 2 || first["type"] != "text" || second["type"] != "voice" || first["serverId"] != serverID {
		t.Fatalf("unexpected channels: %v", channels)
	}

	// Someone who is not a member neither sees the server nor its channels.
	if status, out = e.do(t, "GET", "/api/servers", bia, nil); status != http.StatusOK || len(out["servers"].([]any)) != 0 {
		t.Fatalf("bia sees ana's server: %d %v", status, out)
	}
	if status, _ = e.do(t, "GET", "/api/servers/"+serverID+"/channels", bia, nil); status != http.StatusNotFound {
		t.Fatalf("non-member channels: status %d", status)
	}
	for _, id := range []string{"not-a-uuid", "00000000-0000-0000-0000-000000000000", "1' OR '1'='1"} {
		if status, _ = e.do(t, "GET", "/api/servers/"+strings.ReplaceAll(id, " ", "%20")+"/channels", ana, nil); status != http.StatusNotFound {
			t.Errorf("id %q: status %d", id, status)
		}
	}
}

func TestOriginPolicyAndPreflight(t *testing.T) {
	e := newEnv(t, []string{"https://app.example.com"}, nil)

	req, _ := http.NewRequest("OPTIONS", e.srv.URL+"/api/servers", nil)
	req.Header.Set("Origin", "https://app.example.com")
	req.Header.Set("Access-Control-Request-Method", "GET")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusNoContent || resp.Header.Get("Access-Control-Allow-Origin") != "https://app.example.com" ||
		!strings.Contains(resp.Header.Get("Access-Control-Allow-Headers"), "Authorization") {
		t.Fatalf("preflight: %d %v", resp.StatusCode, resp.Header)
	}

	req, _ = http.NewRequest("POST", e.srv.URL+"/api/auth/login", strings.NewReader(`{}`))
	req.Header.Set("Origin", "https://evil.example.com")
	resp, err = http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusForbidden || resp.Header.Get("Access-Control-Allow-Origin") != "" {
		t.Fatalf("foreign origin: %d %v", resp.StatusCode, resp.Header)
	}
}

func TestAuthEndpointsAreRateLimited(t *testing.T) {
	e := newEnv(t, nil, limit.NewIPRate(0.001, 3))
	var last int
	for i := 0; i < 5; i++ {
		last, _ = e.do(t, "POST", "/api/auth/login", "", map[string]string{"email": "a@example.com", "password": "senha-errada-9"})
	}
	if last != http.StatusTooManyRequests {
		t.Fatalf("5th attempt: status %d, want 429", last)
	}
}
