// server/internal/config/config.go
//
// Package config reads the server settings from environment variables and
// validates them at startup, so a bad deploy fails loudly instead of running
// with insecure defaults. See server/.env.example for every variable.
package config

import (
	"errors"
	"fmt"
	"math"
	"net/url"
	"strconv"
	"strings"
	"time"
)

// Config is the full server configuration.
type Config struct {
	Port string

	// Production enables the strict checks (VELT_ENV=production).
	Production bool

	// AllowedOrigins are exact Origin values accepted on /ws and /ice-servers.
	// Empty accepts any origin (development only).
	AllowedOrigins []string
	// TrustProxy reads the client IP from X-Forwarded-For (set by our proxy).
	TrustProxy bool

	MaxConnections      int // total open WebSockets (0 = unlimited)
	MaxConnectionsPerIP int // open WebSockets per client IP (0 = unlimited)
	MaxRooms            int // rooms that can exist at once (0 = unlimited)

	MessageRate  float64 // messages per second per connection (0 = unlimited)
	MessageBurst int
	ChatRate     float64 // chat messages per second per connection (0 = unlimited)
	ChatBurst    int
	JoinRate     float64 // new connections + /ice-servers requests per second per IP (0 = unlimited)
	JoinBurst    int

	STUNURLs               []string
	TURNURLs               []string
	TURNSecret             string
	TURNUsername           string
	TURNCredential         string
	TURNTTL                time.Duration
	CloudflareTURNKeyID    string
	CloudflareTURNAPIToken string
}

// Defaults sized for a mesh of at most 6 people per room. One join produces
// roughly 10-20 ICE candidates per peer, so the message burst is generous.
const (
	defaultPort                = "8080"
	defaultMaxConnections      = 1000
	defaultMaxConnectionsPerIP = 20 // a household or office shares one IP
	defaultMaxRooms            = 500
	defaultMessageRate         = 50
	defaultMessageBurst        = 200
	defaultChatRate            = 2
	defaultChatBurst           = 10
	defaultJoinRate            = 2
	defaultJoinBurst           = 30
	defaultTURNTTL             = 12 * time.Hour
	defaultSTUN                = "stun:stun.l.google.com:19302"
)

// Load reads the configuration through getenv (os.Getenv in production,
// a map in tests). It returns every problem found, joined.
func Load(getenv func(string) string) (Config, error) {
	p := parser{getenv: getenv}
	cfg := Config{
		Port:                p.str("PORT", defaultPort),
		Production:          strings.EqualFold(p.str("VELT_ENV", "development"), "production"),
		AllowedOrigins:      p.list("ALLOWED_ORIGINS"),
		TrustProxy:          p.boolean("TRUST_PROXY", false),
		MaxConnections:      p.integer("MAX_CONNECTIONS", defaultMaxConnections),
		MaxConnectionsPerIP: p.integer("MAX_CONNECTIONS_PER_IP", defaultMaxConnectionsPerIP),
		MaxRooms:            p.integer("MAX_ROOMS", defaultMaxRooms),
		MessageRate:         p.number("MESSAGE_RATE", defaultMessageRate),
		MessageBurst:        p.integer("MESSAGE_BURST", defaultMessageBurst),
		ChatRate:            p.number("CHAT_RATE", defaultChatRate),
		ChatBurst:           p.integer("CHAT_BURST", defaultChatBurst),
		JoinRate:            p.number("JOIN_RATE", defaultJoinRate),
		JoinBurst:           p.integer("JOIN_BURST", defaultJoinBurst),
		STUNURLs:               p.listDefault("STUN_URLS", []string{defaultSTUN}),
		TURNURLs:               p.list("TURN_URLS"),
		TURNSecret:             strings.TrimSpace(getenv("TURN_SECRET")),
		TURNUsername:           strings.TrimSpace(getenv("TURN_USERNAME")),
		TURNCredential:         strings.TrimSpace(getenv("TURN_CREDENTIAL")),
		TURNTTL:                p.duration("TURN_TTL", defaultTURNTTL),
		CloudflareTURNKeyID:    strings.TrimSpace(getenv("CLOUDFLARE_TURN_KEY_ID")),
		CloudflareTURNAPIToken: strings.TrimSpace(getenv("CLOUDFLARE_TURN_API_TOKEN")),
	}

	for _, origin := range cfg.AllowedOrigins {
		if err := checkOrigin(origin); err != nil {
			p.fail("ALLOWED_ORIGINS: %v", err)
		}
	}
	if cfg.Production && len(cfg.AllowedOrigins) == 0 {
		p.fail("ALLOWED_ORIGINS is required when VELT_ENV=production (list the web origin and the Tauri origins)")
	}
	checkSchemes(&p, "STUN_URLS", cfg.STUNURLs, "stun:", "stuns:")
	checkSchemes(&p, "TURN_URLS", cfg.TURNURLs, "turn:", "turns:")
	hasStaticTURN := cfg.TURNUsername != "" && cfg.TURNCredential != ""
	if (cfg.TURNUsername == "") != (cfg.TURNCredential == "") {
		p.fail("TURN_USERNAME and TURN_CREDENTIAL must both be set")
	}
	if len(cfg.TURNURLs) > 0 && cfg.TURNSecret == "" && !hasStaticTURN {
		p.fail("TURN_URLS is set but TURN_SECRET is empty (or set TURN_USERNAME and TURN_CREDENTIAL): TURN would be unusable")
	}
	if cfg.TURNSecret != "" && len(cfg.TURNSecret) < 16 {
		p.fail("TURN_SECRET must have at least 16 characters")
	}
	if (cfg.CloudflareTURNKeyID == "") != (cfg.CloudflareTURNAPIToken == "") {
		p.fail("CLOUDFLARE_TURN_KEY_ID and CLOUDFLARE_TURN_API_TOKEN must both be set")
	}
	return cfg, errors.Join(p.errs...)
}

// Warnings lists settings that are allowed but risky, for logging at startup.
func (c Config) Warnings() []string {
	var out []string
	if len(c.AllowedOrigins) == 0 {
		out = append(out, "ALLOWED_ORIGINS is empty: any origin is accepted (development only)")
	}
	if len(c.TURNURLs) == 0 && c.CloudflareTURNKeyID == "" {
		out = append(out, "TURN_URLS is empty (and CLOUDFLARE_TURN_KEY_ID is empty): users behind symmetric NAT/CGNAT will not connect")
	}
	if c.Production && !c.TrustProxy {
		out = append(out, "TRUST_PROXY is false: behind a reverse proxy every client shares the proxy IP for per-IP limits")
	}
	return out
}

// checkOrigin accepts exactly "scheme://host[:port]", which is what browsers
// send in the Origin header. A trailing slash or path would never match.
func checkOrigin(origin string) error {
	u, err := url.Parse(origin)
	if err != nil || u.Scheme == "" || u.Host == "" {
		return fmt.Errorf("%q is not an origin like https://app.example.com", origin)
	}
	if u.Path != "" || u.RawQuery != "" || u.Fragment != "" || u.User != nil {
		return fmt.Errorf("%q must not have a path, query or trailing slash", origin)
	}
	return nil
}

func checkSchemes(p *parser, key string, urls []string, schemes ...string) {
	for _, u := range urls {
		ok := false
		for _, s := range schemes {
			if strings.HasPrefix(u, s) {
				ok = true
				break
			}
		}
		if !ok {
			p.fail("%s: %q must start with %s", key, u, strings.Join(schemes, " or "))
		}
	}
}

type parser struct {
	getenv func(string) string
	errs   []error
}

func (p *parser) fail(format string, args ...any) {
	p.errs = append(p.errs, fmt.Errorf(format, args...))
}

func (p *parser) str(key, def string) string {
	if v := strings.TrimSpace(p.getenv(key)); v != "" {
		return v
	}
	return def
}

func (p *parser) list(key string) []string {
	var out []string
	for _, item := range strings.Split(p.getenv(key), ",") {
		if item = strings.TrimSpace(item); item != "" {
			out = append(out, item)
		}
	}
	return out
}

func (p *parser) listDefault(key string, def []string) []string {
	if out := p.list(key); len(out) > 0 {
		return out
	}
	return def
}

func (p *parser) integer(key string, def int) int {
	v := strings.TrimSpace(p.getenv(key))
	if v == "" {
		return def
	}
	n, err := strconv.Atoi(v)
	if err != nil || n < 0 {
		p.fail("%s: want a non-negative integer, got %q", key, v)
		return def
	}
	return n
}

func (p *parser) number(key string, def float64) float64 {
	v := strings.TrimSpace(p.getenv(key))
	if v == "" {
		return def
	}
	n, err := strconv.ParseFloat(v, 64)
	if err != nil || n < 0 || math.IsNaN(n) || math.IsInf(n, 0) {
		p.fail("%s: want a non-negative number, got %q", key, v)
		return def
	}
	return n
}

func (p *parser) boolean(key string, def bool) bool {
	v := strings.TrimSpace(p.getenv(key))
	if v == "" {
		return def
	}
	b, err := strconv.ParseBool(v)
	if err != nil {
		p.fail("%s: want true or false, got %q", key, v)
		return def
	}
	return b
}

func (p *parser) duration(key string, def time.Duration) time.Duration {
	v := strings.TrimSpace(p.getenv(key))
	if v == "" {
		return def
	}
	d, err := time.ParseDuration(v)
	if err != nil || d <= 0 {
		p.fail("%s: want a positive duration like 12h, got %q", key, v)
		return def
	}
	return d
}
