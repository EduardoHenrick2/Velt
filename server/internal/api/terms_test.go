// server/internal/api/terms_test.go
//
// Aceite dos termos (LGPD). Os testes de termsAcceptance não usam banco; os de
// cadastro seguem api_test.go e só rodam com VELT_TEST_DATABASE_URL.
package api

import (
	"net/http"
	"strings"
	"testing"
	"time"
)

func strPtr(s string) *string { return &s }

func TestTermsAcceptance(t *testing.T) {
	now := time.Date(2026, 12, 2, 13, 0, 0, 0, time.FixedZone("BRT", -3*3600))

	// Sem versão: nada a gravar e nenhum erro (campo opcional na transição).
	for _, sent := range []*string{nil, strPtr(""), strPtr("   ")} {
		v, at, problem := termsAcceptance(sent, now)
		if v != nil || at != nil || problem != "" {
			t.Errorf("sent %v: got %v %v %q, want nil nil \"\"", sent, v, at, problem)
		}
	}

	// Versão vigente (com espaços em volta): grava a versão e a hora do servidor em UTC.
	v, at, problem := termsAcceptance(strPtr(" "+CurrentTermsVersion+" "), now)
	if problem != "" || v == nil || *v != CurrentTermsVersion {
		t.Fatalf("current version: got %v %q", v, problem)
	}
	if at == nil || !at.Equal(now) || at.Location() != time.UTC {
		t.Fatalf("accepted at: got %v, want %v in UTC", at, now)
	}

	// Versão antiga, inventada ou gigante: recusada.
	for _, sent := range []string{"2020-01", "v1", strings.Repeat("x", 500), strings.ToUpper(CurrentTermsVersion)} {
		v, at, problem := termsAcceptance(strPtr(sent), now)
		if v != nil || at != nil || problem != termsOutdatedMessage {
			t.Errorf("sent %q: got %v %v %q, want refusal", sent, v, at, problem)
		}
	}
}

func TestCurrentTermsVersionFitsTheColumn(t *testing.T) {
	if n := len(CurrentTermsVersion); n == 0 || n > maxTermsVersionLength {
		t.Fatalf("CurrentTermsVersion has %d bytes, column holds %d", n, maxTermsVersionLength)
	}
}

func TestTermsEndpointAndRegisterWithAcceptance(t *testing.T) {
	e := newEnv(t, nil, nil)

	status, out := e.do(t, "GET", "/api/terms", "", nil)
	if status != http.StatusOK || out["version"] != CurrentTermsVersion {
		t.Fatalf("GET /api/terms: %d %v", status, out)
	}

	// Com aceite: a versão e a data voltam no user e ficam no banco.
	name := "lgpd_" + randomSuffix()
	before := time.Now().Add(-time.Second)
	status, out = e.do(t, "POST", "/api/auth/register", "", map[string]string{
		"username": name, "email": name + "@example.com", "password": "senha-forte-1",
		"termsVersion": CurrentTermsVersion,
	})
	if status != http.StatusCreated {
		t.Fatalf("register with terms: %d %v", status, out)
	}
	user := out["user"].(map[string]any)
	if user["termsVersion"] != CurrentTermsVersion {
		t.Fatalf("termsVersion in response: %v", user)
	}
	acceptedAt, err := time.Parse(time.RFC3339, user["termsAcceptedAt"].(string))
	if err != nil || acceptedAt.Before(before) || acceptedAt.After(time.Now().Add(time.Second)) {
		t.Fatalf("termsAcceptedAt %v (%v) is not the server's clock", user["termsAcceptedAt"], err)
	}
	type acceptance struct {
		TermsVersion    *string
		TermsAcceptedAt *time.Time
	}
	var stored acceptance
	e.db.Raw("SELECT terms_version, terms_accepted_at FROM users WHERE id = ?", user["id"]).Scan(&stored)
	if stored.TermsVersion == nil || *stored.TermsVersion != CurrentTermsVersion || stored.TermsAcceptedAt == nil {
		t.Fatalf("stored acceptance: %+v", stored)
	}

	// /api/me devolve o mesmo aceite.
	status, out = e.do(t, "GET", "/api/me", out["token"].(string), nil)
	if status != http.StatusOK || out["user"].(map[string]any)["termsVersion"] != CurrentTermsVersion {
		t.Fatalf("me: %d %v", status, out)
	}

	// Sem aceite (cliente atual): continua funcionando, com os campos null.
	_, plainID := e.register(t, "semtermos_"+randomSuffix())
	var plain acceptance
	e.db.Raw("SELECT terms_version, terms_accepted_at FROM users WHERE id = ?", plainID).Scan(&plain)
	if plain.TermsVersion != nil || plain.TermsAcceptedAt != nil {
		t.Fatalf("account without acceptance stored %+v", plain)
	}

	// Versão desatualizada: 400 e nenhuma conta criada.
	other := "velho_" + randomSuffix()
	status, out = e.do(t, "POST", "/api/auth/register", "", map[string]string{
		"username": other, "email": other + "@example.com", "password": "senha-forte-1",
		"termsVersion": "2020-01",
	})
	if status != http.StatusBadRequest || out["error"] != termsOutdatedMessage {
		t.Fatalf("outdated terms: %d %v", status, out)
	}
	var count int64
	e.db.Raw("SELECT count(*) FROM users WHERE username = ?", other).Scan(&count)
	if count != 0 {
		t.Fatal("account created with outdated terms")
	}

	// A constraint impede versão sem data no banco.
	if err := e.db.Exec("UPDATE users SET terms_accepted_at = NULL WHERE id = ?", user["id"]).Error; err == nil {
		t.Fatal("users_terms_acceptance_check accepted a version without a date")
	}
}
