// server/internal/auth/google.go
//
// Verificação de ID token do Google ("Entrar com Google"). SÓ PREPARAÇÃO: nada
// aqui está ligado a rotas, configuração ou credenciais. Para ativar falta
// decidir o fluxo (vincular conta por e-mail? aceite dos termos?), criar o
// endpoint, registrar o contrato no .kiro/specs/protocol.md e configurar o
// client ID do Google Cloud (o client ID é público; não há segredo aqui).
//
// Regras do Google para validar o ID token:
// https://developers.google.com/identity/gsi/web/guides/verify-google-id-token
//   - assinatura RS256 com uma das chaves públicas de GoogleCertsURL (pelo kid);
//   - aud igual a um dos client IDs do app;
//   - iss igual a accounts.google.com ou https://accounts.google.com;
//   - exp no futuro.
package auth

import (
	"context"
	"crypto/rsa"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math/big"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

// GoogleCertsURL publica as chaves públicas (JWKS) que assinam os ID tokens.
const GoogleCertsURL = "https://www.googleapis.com/oauth2/v3/certs"

// ErrInvalidGoogleToken cobre qualquer problema do ID token (formato,
// assinatura, emissor, audiência, validade, e-mail não verificado). Não diga ao
// cliente qual foi.
var ErrInvalidGoogleToken = errors.New("invalid google id token")

var googleIssuers = []string{"accounts.google.com", "https://accounts.google.com"}

// googleClockSkew tolera relógios um pouco desencontrados no exp/iat.
const googleClockSkew = time.Minute

// GoogleIdentity é o que o servidor aproveita de um ID token válido.
type GoogleIdentity struct {
	// Subject é o id estável da conta Google ("sub"). Use-o para vincular a
	// conta, não o e-mail, que pode mudar.
	Subject string
	Email   string // em minúsculas; sempre verificado pelo Google
	Name    string
	Picture string
}

// GoogleKeySource devolve a chave pública RSA pelo "kid" do cabeçalho do token.
type GoogleKeySource interface {
	PublicKey(ctx context.Context, kid string) (*rsa.PublicKey, error)
}

// StaticGoogleKeys é uma fonte fixa de chaves, para testes.
type StaticGoogleKeys map[string]*rsa.PublicKey

// PublicKey implementa GoogleKeySource.
func (s StaticGoogleKeys) PublicKey(_ context.Context, kid string) (*rsa.PublicKey, error) {
	if key, ok := s[kid]; ok {
		return key, nil
	}
	return nil, fmt.Errorf("unknown key id %q", kid)
}

// GoogleVerifier valida ID tokens emitidos para os client IDs do app.
type GoogleVerifier struct {
	clientIDs []string
	keys      GoogleKeySource
	now       func() time.Time // trocado nos testes
}

// NewGoogleVerifier exige ao menos um client ID (web, desktop...) e a fonte de chaves.
func NewGoogleVerifier(clientIDs []string, keys GoogleKeySource) (*GoogleVerifier, error) {
	ids := make([]string, 0, len(clientIDs))
	for _, id := range clientIDs {
		if id = strings.TrimSpace(id); id != "" {
			ids = append(ids, id)
		}
	}
	if len(ids) == 0 {
		return nil, errors.New("google verifier: at least one client id is required")
	}
	if keys == nil {
		return nil, errors.New("google verifier: key source is required")
	}
	return &GoogleVerifier{clientIDs: ids, keys: keys, now: time.Now}, nil
}

type googleClaims struct {
	Email string `json:"email"`
	// email_verified vem como bool, mas tokens antigos já trouxeram "true".
	EmailVerified any    `json:"email_verified"`
	Name          string `json:"name"`
	Picture       string `json:"picture"`
	jwt.RegisteredClaims
}

// Verify confere o ID token e devolve a identidade. Qualquer falha vira
// ErrInvalidGoogleToken (o detalhe vai embrulhado, só para log).
func (v *GoogleVerifier) Verify(ctx context.Context, raw string) (GoogleIdentity, error) {
	var claims googleClaims
	token, err := jwt.ParseWithClaims(raw, &claims,
		func(t *jwt.Token) (any, error) {
			kid, _ := t.Header["kid"].(string)
			if kid == "" {
				return nil, errors.New("missing kid")
			}
			return v.keys.PublicKey(ctx, kid)
		},
		// Só RS256: bloqueia "alg: none" e a confusão RSA/HMAC.
		jwt.WithValidMethods([]string{jwt.SigningMethodRS256.Alg()}),
		jwt.WithExpirationRequired(),
		jwt.WithIssuedAt(),
		jwt.WithLeeway(googleClockSkew),
		jwt.WithTimeFunc(v.now),
	)
	if err != nil || !token.Valid {
		return GoogleIdentity{}, fmt.Errorf("%w: %v", ErrInvalidGoogleToken, err)
	}
	if !contains(googleIssuers, claims.Issuer) {
		return GoogleIdentity{}, fmt.Errorf("%w: issuer %q", ErrInvalidGoogleToken, claims.Issuer)
	}
	if !audienceMatches(claims.Audience, v.clientIDs) {
		return GoogleIdentity{}, fmt.Errorf("%w: audience %v", ErrInvalidGoogleToken, claims.Audience)
	}
	if claims.Subject == "" {
		return GoogleIdentity{}, fmt.Errorf("%w: missing sub", ErrInvalidGoogleToken)
	}
	email := strings.ToLower(strings.TrimSpace(claims.Email))
	// Sem e-mail verificado não dá para confiar no endereço (nem vincular conta).
	if email == "" || !isTrue(claims.EmailVerified) {
		return GoogleIdentity{}, fmt.Errorf("%w: e-mail missing or not verified", ErrInvalidGoogleToken)
	}
	return GoogleIdentity{Subject: claims.Subject, Email: email, Name: claims.Name, Picture: claims.Picture}, nil
}

func contains(list []string, s string) bool {
	for _, item := range list {
		if item == s {
			return true
		}
	}
	return false
}

func audienceMatches(aud jwt.ClaimStrings, clientIDs []string) bool {
	for _, a := range aud {
		if contains(clientIDs, a) {
			return true
		}
	}
	return false
}

func isTrue(v any) bool {
	switch x := v.(type) {
	case bool:
		return x
	case string:
		return x == "true"
	}
	return false
}

// JWKSGoogleKeys busca as chaves públicas do Google (GoogleCertsURL) e as guarda
// pelo tempo do Cache-Control. Um kid desconhecido força uma nova busca, no
// máximo uma por jwksMinRefetch, para um token forjado não virar enxurrada de GETs.
type JWKSGoogleKeys struct {
	URL    string       // vazio = GoogleCertsURL
	Client *http.Client // nil = cliente com timeout de 10 s

	mu        sync.Mutex
	keys      map[string]*rsa.PublicKey
	expires   time.Time
	lastFetch time.Time
	now       func() time.Time // nil = time.Now (trocado nos testes)
}

const (
	jwksDefaultMaxAge = time.Hour
	jwksMinRefetch    = time.Minute
	jwksMaxBodyBytes  = 64 << 10
)

// PublicKey implementa GoogleKeySource.
func (j *JWKSGoogleKeys) PublicKey(ctx context.Context, kid string) (*rsa.PublicKey, error) {
	j.mu.Lock()
	defer j.mu.Unlock()
	now := time.Now()
	if j.now != nil {
		now = j.now()
	}
	if key, ok := j.keys[kid]; ok && now.Before(j.expires) {
		return key, nil
	}
	// Cache vencido, ou kid novo (o Google troca as chaves de tempos em tempos).
	if j.keys == nil || !now.Before(j.expires) || now.Sub(j.lastFetch) >= jwksMinRefetch {
		if err := j.fetch(ctx, now); err != nil {
			return nil, err
		}
	}
	if key, ok := j.keys[kid]; ok {
		return key, nil
	}
	return nil, fmt.Errorf("unknown key id %q", kid)
}

// fetch baixa e troca o conjunto de chaves. Chamado com j.mu travado.
func (j *JWKSGoogleKeys) fetch(ctx context.Context, now time.Time) error {
	j.lastFetch = now
	url := j.URL
	if url == "" {
		url = GoogleCertsURL
	}
	client := j.Client
	if client == nil {
		client = &http.Client{Timeout: 10 * time.Second}
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return err
	}
	resp, err := client.Do(req)
	if err != nil {
		return fmt.Errorf("fetch google keys: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("fetch google keys: status %d", resp.StatusCode)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, jwksMaxBodyBytes))
	if err != nil {
		return fmt.Errorf("read google keys: %w", err)
	}
	keys, err := ParseJWKS(body)
	if err != nil {
		return err
	}
	j.keys = keys
	j.expires = now.Add(cacheMaxAge(resp.Header.Get("Cache-Control"), jwksDefaultMaxAge))
	return nil
}

// cacheMaxAge lê o max-age do Cache-Control, ou devolve fallback.
func cacheMaxAge(header string, fallback time.Duration) time.Duration {
	for _, part := range strings.Split(header, ",") {
		name, value, ok := strings.Cut(strings.TrimSpace(part), "=")
		if !ok || !strings.EqualFold(name, "max-age") {
			continue
		}
		if secs, err := strconv.Atoi(value); err == nil && secs > 0 {
			return time.Duration(secs) * time.Second
		}
	}
	return fallback
}

// ParseJWKS lê um JWKS e devolve as chaves RSA pelo kid. Chaves de outro tipo
// são ignoradas; um conjunto sem nenhuma chave RSA utilizável é erro.
func ParseJWKS(body []byte) (map[string]*rsa.PublicKey, error) {
	var set struct {
		Keys []struct {
			Kid string `json:"kid"`
			Kty string `json:"kty"`
			N   string `json:"n"`
			E   string `json:"e"`
		} `json:"keys"`
	}
	if err := json.Unmarshal(body, &set); err != nil {
		return nil, fmt.Errorf("parse jwks: %w", err)
	}
	keys := make(map[string]*rsa.PublicKey, len(set.Keys))
	for _, k := range set.Keys {
		if k.Kty != "RSA" || k.Kid == "" {
			continue
		}
		n, errN := base64.RawURLEncoding.DecodeString(k.N)
		e, errE := base64.RawURLEncoding.DecodeString(k.E)
		if errN != nil || errE != nil || len(n) == 0 || len(e) == 0 || len(e) > 4 {
			continue
		}
		exp := int(new(big.Int).SetBytes(e).Int64())
		if exp < 3 {
			continue
		}
		keys[k.Kid] = &rsa.PublicKey{N: new(big.Int).SetBytes(n), E: exp}
	}
	if len(keys) == 0 {
		return nil, errors.New("parse jwks: no usable RSA key")
	}
	return keys, nil
}
