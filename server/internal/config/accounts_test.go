// server/internal/config/accounts_test.go
package config

import (
	"strings"
	"testing"
	"time"
)

const (
	testDB     = "postgres://velt:pw@localhost:5432/velt?sslmode=disable"
	testSecret = "0123456789abcdef0123456789abcdef"
)

func TestAccountsDisabledByDefault(t *testing.T) {
	cfg, err := Load(env(nil))
	if err != nil {
		t.Fatal(err)
	}
	if cfg.AccountsEnabled() {
		t.Fatal("accounts must be off without DATABASE_URL and JWT_SECRET")
	}
	if cfg.JWTTTL != 15*time.Minute {
		t.Fatalf("JWT TTL default = %v", cfg.JWTTTL)
	}
}

func TestAccountsEnabledWithBoth(t *testing.T) {
	cfg, err := Load(env(map[string]string{"DATABASE_URL": testDB, "JWT_SECRET": testSecret, "JWT_TTL": "24h"}))
	if err != nil {
		t.Fatal(err)
	}
	if !cfg.AccountsEnabled() || cfg.JWTTTL != 24*time.Hour {
		t.Fatalf("unexpected config: %+v", cfg)
	}
}

func TestAccountsNeedBothVariables(t *testing.T) {
	for name, vars := range map[string]map[string]string{
		"only database": {"DATABASE_URL": testDB},
		"only secret":   {"JWT_SECRET": testSecret},
	} {
		if _, err := Load(env(vars)); err == nil || !strings.Contains(err.Error(), "must both be set") {
			t.Errorf("%s: want pairing error, got %v", name, err)
		}
	}
}

func TestShortJWTSecretIsRejected(t *testing.T) {
	_, err := Load(env(map[string]string{"DATABASE_URL": testDB, "JWT_SECRET": "too-short"}))
	if err == nil || !strings.Contains(err.Error(), "at least 32") {
		t.Fatalf("want short secret error, got %v", err)
	}
}

func TestBadDatabaseURLDoesNotEchoThePassword(t *testing.T) {
	_, err := Load(env(map[string]string{"DATABASE_URL": "mysql://user:hunter2@host/db", "JWT_SECRET": testSecret}))
	if err == nil || !strings.Contains(err.Error(), "DATABASE_URL") {
		t.Fatalf("want DATABASE_URL error, got %v", err)
	}
	if strings.Contains(err.Error(), "hunter2") {
		t.Fatalf("error leaks the password: %v", err)
	}
}

func TestAppURL(t *testing.T) {
	cfg, err := Load(env(nil))
	if err != nil || cfg.AppURL != "http://localhost:5173" {
		t.Fatalf("default AppURL = %q, %v", cfg.AppURL, err)
	}
	cfg, err = Load(env(map[string]string{"APP_URL": "https://velt.example.com/"}))
	if err != nil || cfg.AppURL != "https://velt.example.com" {
		t.Fatalf("trailing slash must go: %q, %v", cfg.AppURL, err)
	}
	if _, err = Load(env(map[string]string{"APP_URL": "velt.example.com"})); err == nil {
		t.Fatal("APP_URL without scheme accepted")
	}
	prod := map[string]string{
		"VELT_ENV": "production", "ALLOWED_ORIGINS": "https://velt.example.com",
		"DATABASE_URL": testDB, "JWT_SECRET": testSecret,
	}
	if _, err = Load(env(prod)); err == nil || !strings.Contains(err.Error(), "APP_URL is required") {
		t.Fatalf("production with accounts must require APP_URL, got %v", err)
	}
	prod["APP_URL"] = "https://velt.example.com"
	if _, err = Load(env(prod)); err != nil {
		t.Fatalf("valid production config rejected: %v", err)
	}
}
