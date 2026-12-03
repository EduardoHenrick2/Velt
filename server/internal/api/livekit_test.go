// server/internal/api/livekit_test.go
package api

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"velt/server/internal/auth"
	"velt/server/internal/limit"
	"velt/server/internal/livekit"
)

const (
	lkVoiceChannelID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
	lkTextChannelID  = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
	lkMemberUserID   = "11111111-1111-4111-8111-111111111111"
	lkOutsiderUserID = "22222222-2222-4222-8222-222222222222"
)

type fakeVoiceAccess struct {
	errByChannel map[string]error
	memberID     string
	calls        int
}

func (f *fakeVoiceAccess) CheckVoiceAccess(_ context.Context, userID, channelID string) error {
	f.calls++
	if err, ok := f.errByChannel[channelID]; ok {
		return err
	}
	if userID != f.memberID || channelID != lkVoiceChannelID {
		return errVoiceChannelNotFound
	}
	return nil
}

func newLiveKitTestAPI(t *testing.T, lk *livekit.Generator, access voiceChannelAccess, restRate *limit.IPRate) (*httptest.Server, *auth.Tokens) {
	t.Helper()
	tokens := auth.NewTokens("0123456789abcdef0123456789abcdef", time.Hour)
	h := New(Options{
		Tokens:   tokens,
		LiveKit:  lk,
		RestRate: restRate,
	})
	// Replace voiceAccess on the inner API via a small helper or test-only field:
	// New sets gormVoiceChannelStore, so we wrap/build directly when testing with mock.
	_ = h
	a := &API{
		tokens:      tokens,
		livekit:     lk,
		voiceAccess: access,
		restRate:    restRate,
	}
	protected := a.tokens.Middleware
	mux := http.NewServeMux()
	mux.Handle("POST /api/channels/{id}/livekit-token", protected(http.HandlerFunc(a.livekitToken)))
	srv := httptest.NewServer(a.cors(a.rateLimitByIPAndUA(mux)))
	t.Cleanup(srv.Close)
	return srv, tokens
}

func postLiveKitToken(t *testing.T, srv *httptest.Server, channelID, bearer string) (int, map[string]string) {
	t.Helper()
	req, err := http.NewRequest(http.MethodPost, srv.URL+"/api/channels/"+channelID+"/livekit-token", nil)
	if err != nil {
		t.Fatal(err)
	}
	if bearer != "" {
		req.Header.Set("Authorization", "Bearer "+bearer)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	var body map[string]string
	_ = json.NewDecoder(resp.Body).Decode(&body)
	return resp.StatusCode, body
}

func TestLiveKitTokenEndpointAuthAndValidation(t *testing.T) {
	lk := livekit.NewGenerator("wss://livekit.velt.example.com", "lk-key", "lk-secret", time.Hour)
	access := &fakeVoiceAccess{
		memberID: lkMemberUserID,
		errByChannel: map[string]error{
			lkTextChannelID: errNotVoiceChannel,
		},
	}
	srv, tokens := newLiveKitTestAPI(t, lk, access, nil)

	memberJWT, err := tokens.Issue(lkMemberUserID, "Alice")
	if err != nil {
		t.Fatal(err)
	}
	outsiderJWT, err := tokens.Issue(lkOutsiderUserID, "Bob")
	if err != nil {
		t.Fatal(err)
	}

	// 1. Unauthenticated -> 401
	status, _ := postLiveKitToken(t, srv, lkVoiceChannelID, "")
	if status != http.StatusUnauthorized {
		t.Fatalf("unauthenticated status = %d, want 401", status)
	}

	// 2. Malformed UUID -> 404 without hitting membership store
	status, _ = postLiveKitToken(t, srv, "not-a-uuid", memberJWT)
	if status != http.StatusNotFound {
		t.Fatalf("malformed id status = %d, want 404", status)
	}
	if access.calls != 0 {
		t.Fatalf("expected 0 store calls for malformed id, got %d", access.calls)
	}

	// 3. Non-member -> 404
	status, _ = postLiveKitToken(t, srv, lkVoiceChannelID, outsiderJWT)
	if status != http.StatusNotFound {
		t.Fatalf("non-member status = %d, want 404", status)
	}

	// 4. Text channel (not voice) -> 403
	status, _ = postLiveKitToken(t, srv, lkTextChannelID, memberJWT)
	if status != http.StatusForbidden {
		t.Fatalf("text channel status = %d, want 403", status)
	}

	// 5. Member of voice channel -> 200 with valid LiveKit JWT
	status, body := postLiveKitToken(t, srv, strings.ToUpper(lkVoiceChannelID), memberJWT)
	if status != http.StatusOK {
		t.Fatalf("member voice channel status = %d, want 200 (body=%v)", status, body)
	}
	if body["url"] != "wss://livekit.velt.example.com" {
		t.Errorf("url = %q, want wss://livekit.velt.example.com", body["url"])
	}
	if body["room"] != lkVoiceChannelID {
		t.Errorf("room = %q, want %q", body["room"], lkVoiceChannelID)
	}

	parts := strings.Split(body["token"], ".")
	if len(parts) != 3 {
		t.Fatalf("invalid JWT format: %q", body["token"])
	}
	mac := hmac.New(sha256.New, []byte("lk-secret"))
	_, _ = mac.Write([]byte(parts[0] + "." + parts[1]))
	expectedSig := base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
	if !hmac.Equal([]byte(parts[2]), []byte(expectedSig)) {
		t.Fatal("invalid LiveKit JWT signature")
	}
	payloadBytes, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		t.Fatal(err)
	}
	var lkClaims livekit.Claims
	if err := json.Unmarshal(payloadBytes, &lkClaims); err != nil {
		t.Fatal(err)
	}
	if lkClaims.Issuer != "lk-key" || lkClaims.Subject != lkMemberUserID || lkClaims.Name != "Alice" {
		t.Errorf("unexpected claims: %+v", lkClaims)
	}
	if !lkClaims.Video.RoomJoin || lkClaims.Video.Room != lkVoiceChannelID || !lkClaims.Video.CanPublish || !lkClaims.Video.CanSubscribe {
		t.Errorf("unexpected video grant: %+v", lkClaims.Video)
	}
}

func TestLiveKitTokenReturns503WhenNotConfigured(t *testing.T) {
	access := &fakeVoiceAccess{memberID: lkMemberUserID}
	srv, tokens := newLiveKitTestAPI(t, nil, access, nil)

	memberJWT, err := tokens.Issue(lkMemberUserID, "Alice")
	if err != nil {
		t.Fatal(err)
	}
	status, _ := postLiveKitToken(t, srv, lkVoiceChannelID, memberJWT)
	if status != http.StatusServiceUnavailable {
		t.Fatalf("status = %d, want 503", status)
	}
}

func TestLiveKitTokenReturns500OnStoreError(t *testing.T) {
	lk := livekit.NewGenerator("wss://livekit.velt.example.com", "lk-key", "lk-secret", time.Hour)
	access := &fakeVoiceAccess{
		memberID: lkMemberUserID,
		errByChannel: map[string]error{
			lkVoiceChannelID: errors.New("db unavailable"),
		},
	}
	srv, tokens := newLiveKitTestAPI(t, lk, access, nil)

	memberJWT, err := tokens.Issue(lkMemberUserID, "Alice")
	if err != nil {
		t.Fatal(err)
	}
	status, _ := postLiveKitToken(t, srv, lkVoiceChannelID, memberJWT)
	if status != http.StatusInternalServerError {
		t.Fatalf("status = %d, want 500", status)
	}
}

func TestLiveKitTokenRateLimited(t *testing.T) {
	lk := livekit.NewGenerator("wss://livekit.velt.example.com", "lk-key", "lk-secret", time.Hour)
	access := &fakeVoiceAccess{memberID: lkMemberUserID}
	rate := limit.NewIPRate(0.01, 1)
	srv, tokens := newLiveKitTestAPI(t, lk, access, rate)

	memberJWT, err := tokens.Issue(lkMemberUserID, "Alice")
	if err != nil {
		t.Fatal(err)
	}
	status, _ := postLiveKitToken(t, srv, lkVoiceChannelID, memberJWT)
	if status != http.StatusOK {
		t.Fatalf("first status = %d, want 200", status)
	}
	status, _ = postLiveKitToken(t, srv, lkVoiceChannelID, memberJWT)
	if status != http.StatusTooManyRequests {
		t.Fatalf("second status = %d, want 429", status)
	}
}

func TestLiveKitTokenIntegration(t *testing.T) {
	lk := livekit.NewGenerator("wss://livekit.velt.example.com", "lk-key", "lk-secret", time.Hour)
	env := newEnvWith(t, func(o *Options) {
		o.LiveKit = lk
	})

	ownerToken, _ := env.register(t, "lkowner")
	outsiderToken, _ := env.register(t, "lkoutsider")

	status, srvBody := env.do(t, http.MethodPost, "/api/servers", ownerToken, map[string]string{"name": "LK Server"})
	if status != http.StatusCreated {
		t.Fatalf("create server: %d %v", status, srvBody)
	}
	serverMap := srvBody["server"].(map[string]any)
	serverID := serverMap["id"].(string)

	status, chBody := env.do(t, http.MethodGet, "/api/servers/"+serverID+"/channels", ownerToken, nil)
	if status != http.StatusOK {
		t.Fatalf("list channels: %d %v", status, chBody)
	}
	channels := chBody["channels"].([]any)
	var voiceID, textID string
	for _, raw := range channels {
		ch := raw.(map[string]any)
		if ch["type"] == "voice" {
			voiceID = ch["id"].(string)
		} else if ch["type"] == "text" {
			textID = ch["id"].(string)
		}
	}
	if voiceID == "" || textID == "" {
		t.Fatalf("missing default voice/text channels: %v", channels)
	}

	// Owner (member) on voice channel -> 200
	status, tokBody := env.do(t, http.MethodPost, "/api/channels/"+voiceID+"/livekit-token", ownerToken, nil)
	if status != http.StatusOK {
		t.Fatalf("owner voice token: %d %v", status, tokBody)
	}
	if tokBody["room"] != voiceID || tokBody["token"] == "" {
		t.Fatalf("unexpected token response: %v", tokBody)
	}

	// Outsider (non-member) on voice channel -> 404
	status, _ = env.do(t, http.MethodPost, "/api/channels/"+voiceID+"/livekit-token", outsiderToken, nil)
	if status != http.StatusNotFound {
		t.Fatalf("outsider voice token: %d, want 404", status)
	}

	// Owner on text channel -> 403
	status, _ = env.do(t, http.MethodPost, "/api/channels/"+textID+"/livekit-token", ownerToken, nil)
	if status != http.StatusForbidden {
		t.Fatalf("owner text token: %d, want 403", status)
	}
}
