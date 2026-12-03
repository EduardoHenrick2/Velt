// server/internal/api/rate_integration_test.go
//
// T31 against a real database (VELT_TEST_DATABASE_URL, like api_test.go):
// the per-e-mail login budget counts only failures and behaves the same for
// existing and unknown e-mails.
package api

import (
	"bytes"
	"encoding/json"
	"net/http"
	"testing"

	"velt/server/internal/limit"
)

// rawLogin posts to /api/auth/login and returns status, Retry-After and body.
func (e *testEnv) rawLogin(t *testing.T, email, password string) (int, string, string) {
	t.Helper()
	body, _ := json.Marshal(map[string]string{"email": email, "password": password})
	resp, err := http.Post(e.srv.URL+"/api/auth/login", "application/json", bytes.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	var buf bytes.Buffer
	_, _ = buf.ReadFrom(resp.Body)
	return resp.StatusCode, resp.Header.Get("Retry-After"), buf.String()
}

func TestLoginEmailBudgetDoesNotRevealAccounts(t *testing.T) {
	e := newEnvWith(t, func(o *Options) { o.LoginEmailRate = limit.NewIPRate(0.001, 2) })
	name := "ana_" + randomSuffix()
	e.register(t, name)
	existing, unknown := name+"@example.com", "ninguem_"+randomSuffix()+"@example.com"

	var refusals []string
	for _, email := range []string{existing, unknown} {
		for i := 0; i < 2; i++ {
			if status, _, _ := e.rawLogin(t, email, "senha-errada-1"); status != http.StatusUnauthorized {
				t.Fatalf("%s attempt %d: %d", email, i+1, status)
			}
		}
		status, retry, body := e.rawLogin(t, email, "senha-errada-1")
		if status != http.StatusTooManyRequests || retry == "" {
			t.Fatalf("%s: 3rd failure: %d Retry-After=%q", email, status, retry)
		}
		refusals = append(refusals, body)
	}
	if refusals[0] != refusals[1] {
		t.Fatalf("429 differs between existing and unknown e-mail:\n%s\n%s", refusals[0], refusals[1])
	}
	// Even the right password is refused while the e-mail is limited.
	if status, _, _ := e.rawLogin(t, existing, "senha-forte-1"); status != http.StatusTooManyRequests {
		t.Fatalf("right password while limited: %d", status)
	}
}

func TestSuccessfulLoginsDoNotSpendTheEmailBudget(t *testing.T) {
	e := newEnvWith(t, func(o *Options) { o.LoginEmailRate = limit.NewIPRate(0.001, 1) })
	name := "bia_" + randomSuffix()
	e.register(t, name)
	for i := 0; i < 3; i++ {
		if status, _, _ := e.rawLogin(t, name+"@example.com", "senha-forte-1"); status != http.StatusOK {
			t.Fatalf("login %d: %d", i+1, status)
		}
	}
}
