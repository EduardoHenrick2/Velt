// server/internal/api/server_unit_test.go
//
// T11 rules that need no database: name validation, CORS preflight with
// PATCH, and malformed ids answered as "not found" before any query.
package api

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"velt/server/internal/handler"
)

func TestNormalizeServerName(t *testing.T) {
	cases := []struct {
		in   string
		want string
		ok   bool
	}{
		{"Squad", "Squad", true},
		{"  Meu Servidor  ", "Meu Servidor", true},
		{strings.Repeat("x", 64), strings.Repeat("x", 64), true},
		{strings.Repeat("é", 64), strings.Repeat("é", 64), true},
		{"", "", false},
		{"   ", "", false},
		{strings.Repeat("x", 65), "", false},
	}
	for _, tc := range cases {
		got, ok := normalizeServerName(tc.in)
		if got != tc.want || ok != tc.ok {
			t.Errorf("normalizeServerName(%q) = (%q, %t), want (%q, %t)", tc.in, got, ok, tc.want, tc.ok)
		}
	}
}

func TestPreflightAllowsPatch(t *testing.T) {
	a := &API{origins: handler.NewOriginPolicy([]string{"https://velt.example.com"})}
	srv := httptest.NewServer(a.cors(http.NotFoundHandler()))
	t.Cleanup(srv.Close)

	req, _ := http.NewRequest(http.MethodOptions, srv.URL+"/api/servers/x", nil)
	req.Header.Set("Origin", "https://velt.example.com")
	req.Header.Set("Access-Control-Request-Method", "PATCH")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusNoContent {
		t.Fatalf("preflight status %d", resp.StatusCode)
	}
	methods := resp.Header.Get("Access-Control-Allow-Methods")
	for _, m := range []string{"GET", "POST", "PUT", "PATCH", "DELETE"} {
		if !strings.Contains(methods, m) {
			t.Fatalf("Allow-Methods %q lacks %s", methods, m)
		}
	}
}

// A malformed id never reaches the database (a.db is nil here).
func TestCheckOwnerRejectsMalformedIDsWithoutQuerying(t *testing.T) {
	a := &API{}
	req := httptest.NewRequest(http.MethodDelete, "/api/servers/x", nil)
	for _, id := range []string{"", "not-a-uuid", "1' OR '1'='1"} {
		check, err := a.checkOwner(req, id, "user")
		if check != notMember || err != nil {
			t.Errorf("id %q: got (%v, %v), want notMember", id, check, err)
		}
	}
}
