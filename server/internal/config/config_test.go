// server/internal/config/config_test.go
package config

import (
	"strings"
	"testing"
	"time"
)

func env(vars map[string]string) func(string) string {
	return func(key string) string { return vars[key] }
}

func TestDefaults(t *testing.T) {
	cfg, err := Load(env(nil))
	if err != nil {
		t.Fatalf("empty env must be valid in development: %v", err)
	}
	if cfg.Port != "8080" || cfg.Production || cfg.TrustProxy {
		t.Fatalf("unexpected defaults: %+v", cfg)
	}
	if cfg.MaxConnections != defaultMaxConnections || cfg.MaxRooms != defaultMaxRooms {
		t.Fatalf("limit defaults not applied: %+v", cfg)
	}
	if len(cfg.STUNURLs) != 1 || cfg.STUNURLs[0] != defaultSTUN {
		t.Fatalf("default STUN missing: %v", cfg.STUNURLs)
	}
	if cfg.TURNTTL != 12*time.Hour {
		t.Fatalf("TURN TTL default = %v", cfg.TURNTTL)
	}
}

func TestProductionRequiresOrigins(t *testing.T) {
	_, err := Load(env(map[string]string{"VELT_ENV": "production"}))
	if err == nil || !strings.Contains(err.Error(), "ALLOWED_ORIGINS is required") {
		t.Fatalf("want ALLOWED_ORIGINS error, got %v", err)
	}
}

func TestProductionWithWebAndTauriOrigins(t *testing.T) {
	cfg, err := Load(env(map[string]string{
		"VELT_ENV":        "production",
		"ALLOWED_ORIGINS": "https://velt.example.com, http://tauri.localhost, https://tauri.localhost, tauri://localhost",
		"TRUST_PROXY":     "true",
	}))
	if err != nil {
		t.Fatalf("valid production config rejected: %v", err)
	}
	if len(cfg.AllowedOrigins) != 4 || cfg.AllowedOrigins[3] != "tauri://localhost" {
		t.Fatalf("origins = %v", cfg.AllowedOrigins)
	}
}

func TestBadOrigins(t *testing.T) {
	for _, origin := range []string{"https://velt.example.com/", "velt.example.com", "https://x.com/app"} {
		if _, err := Load(env(map[string]string{"ALLOWED_ORIGINS": origin})); err == nil {
			t.Errorf("origin %q should be rejected", origin)
		}
	}
}

func TestTURNNeedsSecret(t *testing.T) {
	_, err := Load(env(map[string]string{"TURN_URLS": "turn:turn.example.com:3478"}))
	if err == nil || !strings.Contains(err.Error(), "TURN_SECRET is empty") {
		t.Fatalf("want missing secret error, got %v", err)
	}
	_, err = Load(env(map[string]string{"TURN_URLS": "turn:turn.example.com:3478", "TURN_SECRET": "short"}))
	if err == nil || !strings.Contains(err.Error(), "at least 16") {
		t.Fatalf("want short secret error, got %v", err)
	}
	_, err = Load(env(map[string]string{"TURN_URLS": "http://turn.example.com", "TURN_SECRET": "0123456789abcdef"}))
	if err == nil || !strings.Contains(err.Error(), "must start with turn:") {
		t.Fatalf("want scheme error, got %v", err)
	}
}

func TestInvalidNumbersAreReported(t *testing.T) {
	_, err := Load(env(map[string]string{"MAX_ROOMS": "-1", "MESSAGE_RATE": "abc", "TURN_TTL": "0s", "TRUST_PROXY": "sim"}))
	if err == nil {
		t.Fatal("invalid values must fail")
	}
	for _, key := range []string{"MAX_ROOMS", "MESSAGE_RATE", "TURN_TTL", "TRUST_PROXY"} {
		if !strings.Contains(err.Error(), key) {
			t.Errorf("error should mention %s: %v", key, err)
		}
	}
}

func TestWarnings(t *testing.T) {
	cfg, err := Load(env(nil))
	if err != nil {
		t.Fatal(err)
	}
	joined := strings.Join(cfg.Warnings(), "\n")
	if !strings.Contains(joined, "ALLOWED_ORIGINS is empty") || !strings.Contains(joined, "TURN_URLS is empty") {
		t.Fatalf("missing warnings: %s", joined)
	}
}
