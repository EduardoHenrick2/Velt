// server/internal/turn/turn_test.go
package turn

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// Reference value computed independently with Node.js:
// crypto.createHmac('sha1', 's3cret').update('1733000000:velt-test').digest('base64')
func TestCredentialsMatchCoturnScheme(t *testing.T) {
	user, pass := Credentials("s3cret", "velt-test", time.Unix(1733000000, 0))
	if user != "1733000000:velt-test" {
		t.Fatalf("username = %q", user)
	}
	if pass != "RV39pQ4yseto0mKOkAzx/vVO4bk=" {
		t.Fatalf("password = %q", pass)
	}
}

func TestBuildWithTURN(t *testing.T) {
	cfg := Config{
		STUNURLs: []string{"stun:stun.example.com:3478"},
		TURNURLs: []string{"turn:turn.example.com:3478"},
		Secret:   "s3cret",
		TTL:      time.Hour,
	}
	now := time.Unix(1733000000, 0)
	resp := cfg.Build(now)

	if resp.TTL != 3600 {
		t.Fatalf("ttl = %d, want 3600", resp.TTL)
	}
	if len(resp.ICEServers) != 2 {
		t.Fatalf("want STUN + TURN, got %+v", resp.ICEServers)
	}
	turnServer := resp.ICEServers[1]
	if !strings.HasPrefix(turnServer.Username, "1733003600:velt-") {
		t.Fatalf("username must carry now+TTL as expiry, got %q", turnServer.Username)
	}
	if turnServer.Credential == "" {
		t.Fatal("credential missing")
	}
	if again := cfg.Build(now).ICEServers[1].Username; again == turnServer.Username {
		t.Fatal("each call must use a fresh random label")
	}
}

func TestBuildWithoutSecretHasNoTURN(t *testing.T) {
	cfg := Config{STUNURLs: []string{"stun:stun.example.com:3478"}, TURNURLs: []string{"turn:x:3478"}}
	resp := cfg.Build(time.Now())
	if len(resp.ICEServers) != 1 || resp.ICEServers[0].Username != "" || resp.TTL != 0 {
		t.Fatalf("without secret only STUN is returned, got %+v", resp)
	}
}

func TestBuildEmptyIsNotNull(t *testing.T) {
	resp := Config{}.Build(time.Now())
	if resp.ICEServers == nil {
		t.Fatal("iceServers must encode as [] not null")
	}
}

func TestBuildWithStaticTURN(t *testing.T) {
	cfg := Config{
		STUNURLs:   []string{"stun:stun.example.com:3478"},
		TURNURLs:   []string{"turn:global.relay.metered.ca:80"},
		Username:   "user1",
		Credential: "pass1",
	}
	if !cfg.Enabled() {
		t.Fatal("expected Enabled() to be true for static TURN")
	}
	resp := cfg.Build(time.Now())
	if len(resp.ICEServers) != 2 {
		t.Fatalf("want STUN + TURN, got %+v", resp.ICEServers)
	}
	if resp.ICEServers[1].Username != "user1" || resp.ICEServers[1].Credential != "pass1" {
		t.Fatalf("unexpected static TURN server: %+v", resp.ICEServers[1])
	}
}

func TestBuildWithCloudflareTURN(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/turn/keys/key-123/credentials/generate-ice-servers" {
			t.Fatalf("unexpected path: %s", r.URL.Path)
		}
		if r.Header.Get("Authorization") != "Bearer tok-abc" {
			t.Fatalf("unexpected auth header: %s", r.Header.Get("Authorization"))
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"iceServers":{"urls":["turn:turn.cloudflare.com:3478?transport=udp"],"username":"cf-u","credential":"cf-p"}}`))
	}))
	defer srv.Close()

	cfg := Config{
		STUNURLs:           []string{"stun:stun.l.google.com:19302"},
		CloudflareKeyID:    "key-123",
		CloudflareAPIToken: "tok-abc",
		CloudflareBaseURL:  srv.URL,
		HTTPClient:         srv.Client(),
		TTL:                2 * time.Hour,
	}
	if !cfg.Enabled() {
		t.Fatal("expected Enabled() to be true for Cloudflare TURN")
	}
	resp := cfg.BuildContext(context.Background(), time.Now())
	if resp.TTL != 7200 {
		t.Fatalf("ttl = %d, want 7200", resp.TTL)
	}
	if len(resp.ICEServers) != 2 || resp.ICEServers[1].Username != "cf-u" {
		t.Fatalf("unexpected cloudflare response: %+v", resp.ICEServers)
	}
}
