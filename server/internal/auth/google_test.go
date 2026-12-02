// server/internal/auth/google_test.go
//
// Verificação de ID token do Google com tokens FALSOS: as chaves RSA são geradas
// aqui e as chaves "do Google" vêm de um httptest. Nada acessa a rede nem usa
// credencial real.
package auth

import (
	"context"
	"crypto/rand"
	"crypto/rsa"
	"encoding/base64"
	"encoding/json"
	"errors"
	"math/big"
	"net/http"
	"net/http/httptest"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

const testClientID = "velt-teste.apps.googleusercontent.com"

var (
	keysOnce          sync.Once
	googleKey, rogueK *rsa.PrivateKey
)

// testKeys gera uma vez a chave "do Google" e uma chave de impostor.
func testKeys(t *testing.T) (*rsa.PrivateKey, *rsa.PrivateKey) {
	t.Helper()
	keysOnce.Do(func() {
		var err error
		if googleKey, err = rsa.GenerateKey(rand.Reader, 2048); err != nil {
			panic(err)
		}
		if rogueK, err = rsa.GenerateKey(rand.Reader, 2048); err != nil {
			panic(err)
		}
	})
	return googleKey, rogueK
}

var fixedNow = time.Date(2026, 12, 2, 12, 0, 0, 0, time.UTC)

// fakeClaims monta as claims de um ID token válido; cada caso altera o que testa.
func fakeClaims() jwt.MapClaims {
	return jwt.MapClaims{
		"iss":            "https://accounts.google.com",
		"aud":            testClientID,
		"sub":            "1234567890",
		"email":          "Ana@Example.com",
		"email_verified": true,
		"name":           "Ana",
		"picture":        "https://example.com/ana.png",
		"iat":            fixedNow.Add(-time.Minute).Unix(),
		"exp":            fixedNow.Add(time.Hour).Unix(),
	}
}

func signRS256(t *testing.T, key *rsa.PrivateKey, kid string, claims jwt.MapClaims) string {
	t.Helper()
	tok := jwt.NewWithClaims(jwt.SigningMethodRS256, claims)
	if kid != "" {
		tok.Header["kid"] = kid
	}
	s, err := tok.SignedString(key)
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func newTestVerifier(t *testing.T) *GoogleVerifier {
	t.Helper()
	key, _ := testKeys(t)
	v, err := NewGoogleVerifier([]string{" ", testClientID}, StaticGoogleKeys{"k1": &key.PublicKey})
	if err != nil {
		t.Fatal(err)
	}
	v.now = func() time.Time { return fixedNow }
	return v
}

func TestGoogleVerifierAcceptsValidToken(t *testing.T) {
	key, _ := testKeys(t)
	v := newTestVerifier(t)

	id, err := v.Verify(context.Background(), signRS256(t, key, "k1", fakeClaims()))
	if err != nil {
		t.Fatalf("valid token refused: %v", err)
	}
	want := GoogleIdentity{Subject: "1234567890", Email: "ana@example.com", Name: "Ana", Picture: "https://example.com/ana.png"}
	if id != want {
		t.Fatalf("identity = %+v, want %+v", id, want)
	}

	// Variações aceitas: iss sem https, aud em lista, email_verified como texto.
	c := fakeClaims()
	c["iss"] = "accounts.google.com"
	c["aud"] = []string{"outro-app", testClientID}
	c["email_verified"] = "true"
	if _, err := v.Verify(context.Background(), signRS256(t, key, "k1", c)); err != nil {
		t.Fatalf("accepted variants refused: %v", err)
	}

	// Vencido há 30 s: dentro da tolerância de relógio (1 min).
	c = fakeClaims()
	c["exp"] = fixedNow.Add(-30 * time.Second).Unix()
	if _, err := v.Verify(context.Background(), signRS256(t, key, "k1", c)); err != nil {
		t.Fatalf("token within clock skew refused: %v", err)
	}
}

func TestGoogleVerifierRejectsBadTokens(t *testing.T) {
	key, rogue := testKeys(t)
	v := newTestVerifier(t)

	with := func(change func(jwt.MapClaims)) jwt.MapClaims {
		c := fakeClaims()
		change(c)
		return c
	}
	hs256, err := jwt.NewWithClaims(jwt.SigningMethodHS256, fakeClaims()).SignedString([]byte("segredo-qualquer"))
	if err != nil {
		t.Fatal(err)
	}
	none, err := jwt.NewWithClaims(jwt.SigningMethodNone, fakeClaims()).SignedString(jwt.UnsafeAllowNoneSignatureType)
	if err != nil {
		t.Fatal(err)
	}

	cases := []struct{ name, raw string }{
		{"empty", ""},
		{"garbage", "nao.e.jwt"},
		{"other app (aud)", signRS256(t, key, "k1", with(func(c jwt.MapClaims) { c["aud"] = "outro-app" }))},
		{"no aud", signRS256(t, key, "k1", with(func(c jwt.MapClaims) { delete(c, "aud") }))},
		{"other issuer", signRS256(t, key, "k1", with(func(c jwt.MapClaims) { c["iss"] = "https://evil.example.com" }))},
		{"expired", signRS256(t, key, "k1", with(func(c jwt.MapClaims) { c["exp"] = fixedNow.Add(-time.Hour).Unix() }))},
		{"no exp", signRS256(t, key, "k1", with(func(c jwt.MapClaims) { delete(c, "exp") }))},
		{"issued in the future", signRS256(t, key, "k1", with(func(c jwt.MapClaims) { c["iat"] = fixedNow.Add(time.Hour).Unix() }))},
		{"no sub", signRS256(t, key, "k1", with(func(c jwt.MapClaims) { delete(c, "sub") }))},
		{"no e-mail", signRS256(t, key, "k1", with(func(c jwt.MapClaims) { delete(c, "email") }))},
		{"e-mail not verified", signRS256(t, key, "k1", with(func(c jwt.MapClaims) { c["email_verified"] = false }))},
		{"verified as text false", signRS256(t, key, "k1", with(func(c jwt.MapClaims) { c["email_verified"] = "false" }))},
		{"verified missing", signRS256(t, key, "k1", with(func(c jwt.MapClaims) { delete(c, "email_verified") }))},
		{"signed by other key", signRS256(t, rogue, "k1", fakeClaims())},
		{"unknown kid", signRS256(t, key, "k9", fakeClaims())},
		{"no kid", signRS256(t, key, "", fakeClaims())},
		{"HS256 (alg confusion)", hs256},
		{"alg none", none},
	}
	for _, tc := range cases {
		if _, err := v.Verify(context.Background(), tc.raw); !errors.Is(err, ErrInvalidGoogleToken) {
			t.Errorf("%s: err = %v, want ErrInvalidGoogleToken", tc.name, err)
		}
	}
}

func TestNewGoogleVerifierRequiresClientIDAndKeys(t *testing.T) {
	if _, err := NewGoogleVerifier(nil, StaticGoogleKeys{}); err == nil {
		t.Error("no client id accepted")
	}
	if _, err := NewGoogleVerifier([]string{"  "}, StaticGoogleKeys{}); err == nil {
		t.Error("blank client id accepted")
	}
	if _, err := NewGoogleVerifier([]string{testClientID}, nil); err == nil {
		t.Error("nil key source accepted")
	}
}

// jwksJSON monta um JWKS como o do Google, mais uma chave EC que deve ser ignorada.
func jwksJSON(t *testing.T, keys map[string]*rsa.PublicKey) []byte {
	t.Helper()
	type jwk struct {
		Kid string `json:"kid"`
		Kty string `json:"kty"`
		Alg string `json:"alg,omitempty"`
		Use string `json:"use,omitempty"`
		N   string `json:"n,omitempty"`
		E   string `json:"e,omitempty"`
	}
	var set struct {
		Keys []jwk `json:"keys"`
	}
	for kid, k := range keys {
		set.Keys = append(set.Keys, jwk{
			Kid: kid, Kty: "RSA", Alg: "RS256", Use: "sig",
			N: base64.RawURLEncoding.EncodeToString(k.N.Bytes()),
			E: base64.RawURLEncoding.EncodeToString(big.NewInt(int64(k.E)).Bytes()),
		})
	}
	set.Keys = append(set.Keys, jwk{Kid: "ec", Kty: "EC"})
	raw, err := json.Marshal(set)
	if err != nil {
		t.Fatal(err)
	}
	return raw
}

func TestParseJWKS(t *testing.T) {
	key, _ := testKeys(t)
	keys, err := ParseJWKS(jwksJSON(t, map[string]*rsa.PublicKey{"k1": &key.PublicKey}))
	if err != nil {
		t.Fatal(err)
	}
	if len(keys) != 1 || !keys["k1"].Equal(&key.PublicKey) {
		t.Fatalf("parsed keys = %v", keys)
	}
	for _, bad := range []string{`lixo`, `{"keys":[]}`, `{"keys":[{"kid":"x","kty":"RSA","n":"!!","e":"AQAB"}]}`} {
		if _, err := ParseJWKS([]byte(bad)); err == nil {
			t.Errorf("ParseJWKS(%s) accepted", bad)
		}
	}
}

func TestJWKSGoogleKeysCachesAndRefetches(t *testing.T) {
	key, rogue := testKeys(t)
	var current atomic.Value
	current.Store(jwksJSON(t, map[string]*rsa.PublicKey{"k1": &key.PublicKey}))
	var hits atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		hits.Add(1)
		w.Header().Set("Cache-Control", "public, max-age=600, must-revalidate")
		_, _ = w.Write(current.Load().([]byte))
	}))
	defer srv.Close()

	now := fixedNow
	src := &JWKSGoogleKeys{URL: srv.URL, Client: srv.Client(), now: func() time.Time { return now }}
	ctx := context.Background()

	if k, err := src.PublicKey(ctx, "k1"); err != nil || !k.Equal(&key.PublicKey) {
		t.Fatalf("first lookup: %v %v", k, err)
	}
	if _, err := src.PublicKey(ctx, "k1"); err != nil || hits.Load() != 1 {
		t.Fatalf("cached lookup fetched again: hits=%d err=%v", hits.Load(), err)
	}

	// kid desconhecido logo depois: não busca de novo (protege contra token forjado).
	if _, err := src.PublicKey(ctx, "k2"); err == nil || hits.Load() != 1 {
		t.Fatalf("unknown kid: hits=%d err=%v", hits.Load(), err)
	}

	// O Google trocou as chaves; passado o intervalo mínimo, o kid novo é buscado.
	current.Store(jwksJSON(t, map[string]*rsa.PublicKey{"k1": &key.PublicKey, "k2": &rogue.PublicKey}))
	now = now.Add(2 * time.Minute)
	if k, err := src.PublicKey(ctx, "k2"); err != nil || !k.Equal(&rogue.PublicKey) || hits.Load() != 2 {
		t.Fatalf("rotated kid: hits=%d err=%v", hits.Load(), err)
	}

	// Cache vencido (max-age=600): busca de novo mesmo para kid conhecido.
	now = now.Add(11 * time.Minute)
	if _, err := src.PublicKey(ctx, "k1"); err != nil || hits.Load() != 3 {
		t.Fatalf("expired cache: hits=%d err=%v", hits.Load(), err)
	}
}

func TestCacheMaxAge(t *testing.T) {
	cases := []struct {
		header string
		want   time.Duration
	}{
		{"", time.Hour},
		{"no-cache", time.Hour},
		{"public, max-age=19800, must-revalidate", 19800 * time.Second},
		{"Max-Age=60", time.Minute},
		{"max-age=abc", time.Hour},
		{"max-age=0", time.Hour},
	}
	for _, tc := range cases {
		if got := cacheMaxAge(tc.header, time.Hour); got != tc.want {
			t.Errorf("cacheMaxAge(%q) = %v, want %v", tc.header, got, tc.want)
		}
	}
}
