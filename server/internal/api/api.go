// server/internal/api/api.go
//
// Package api serves the REST endpoints under /api (accounts, servers,
// channels). Contract: docs/protocol.md ("HTTP: API REST").
package api

import (
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"strconv"
	"strings"
	"time"

	"gorm.io/gorm"

	"velt/server/internal/auth"
	"velt/server/internal/chat"
	"velt/server/internal/handler"
	"velt/server/internal/limit"
	"velt/server/internal/livekit"
	"velt/server/internal/presence"
	"velt/server/internal/session"
)

// maxBodyBytes bounds every JSON request body.
const maxBodyBytes = 8 << 10

// allowedMethods is what the CORS preflight allows (PUT: avatar; PATCH: edit a server).
const allowedMethods = "GET, POST, PUT, PATCH, DELETE, OPTIONS"

// API wires the REST handlers to the database and the token issuer.
type API struct {
	db          *gorm.DB
	tokens      *auth.Tokens
	origins     handler.OriginPolicy
	authRate    *limit.IPRate
	inviteRate  *limit.IPRate // keyed by account id, not by IP
	presence    *presence.Hub
	messages    *chat.Store
	chat        *chat.Hub
	messageRate *limit.IPRate // keyed by account id, not by IP
	appURL      string
	trustProxy  bool
	google      *auth.GoogleVerifier
	voice       VoiceRooms // nil = no calls to end
	avatars     avatarStore
	avatarRate  *limit.IPRate // keyed by account id, not by IP
	avatarSlots chan struct{} // bounds concurrent image decoding

	// Per-account limits (keyed by account id; loginEmailRate by e-mail).
	loginEmailRate   *limit.IPRate
	serverCreateRate *limit.IPRate
	serverEditRate   *limit.IPRate
	inviteAcceptRate *limit.IPRate
	exportRate       *limit.IPRate
	restRate         *limit.IPRate

	// exports reads channels for the chat export; nil = the chat store.
	exports exportStore

	// Login sessions (refresh tokens) and the sockets to close on revocation.
	sessions       sessionManager
	sessionClosers []SessionCloser

	livekit     *livekit.Generator
	voiceAccess voiceChannelAccess
}

// VoiceRooms ends the calls of a deleted server. *hub.Hub implements it.
type VoiceRooms interface {
	// CloseScope disconnects everyone in the voice rooms of the server (4007).
	CloseScope(serverID string) int
}

// Options configures New.
type Options struct {
	DB     *gorm.DB
	Tokens *auth.Tokens
	// AllowedOrigins are the exact Origin values allowed to call the API
	// (same list as /ws). Empty accepts any origin (development only).
	AllowedOrigins []string
	// AuthRate limits /api/auth/* per client IP. nil = unlimited.
	AuthRate *limit.IPRate
	// InviteRate limits invite creation per account. nil = unlimited.
	InviteRate *limit.IPRate
	// Presence knows who is online (member list) and is told about new members.
	Presence *presence.Hub
	// Chat fans new messages out to the clients connected on /ws/chat. nil =
	// messages are saved but nobody is notified live.
	Chat *chat.Hub
	// MessageRate limits message posting per account (keyed by account id). nil = unlimited.
	MessageRate *limit.IPRate
	// AppURL is the public web address used in invite links, without trailing slash.
	AppURL     string
	TrustProxy bool
	// Google verifica os ID tokens do login com Google. nil = login com Google desligado.
	Google *auth.GoogleVerifier
	// Voice ends the calls of a deleted server. nil = nothing to end.
	Voice VoiceRooms
	// AvatarRate limits profile photo uploads and removals per account. nil = unlimited.
	AvatarRate *limit.IPRate
	// LoginEmailRate limits failed logins per e-mail. nil = unlimited.
	LoginEmailRate *limit.IPRate
	// ServerCreateRate limits server creation per account. nil = unlimited.
	ServerCreateRate *limit.IPRate
	// ServerEditRate limits server renames per account. nil = unlimited.
	ServerEditRate *limit.IPRate
	// InviteAcceptRate limits accepted invites per account. nil = unlimited.
	InviteAcceptRate *limit.IPRate
	// ExportRate limits chat exports per account. nil = unlimited.
	ExportRate *limit.IPRate
	// RestRate limits REST endpoints per IP + User-Agent. nil = unlimited.
	RestRate *limit.IPRate
	// Sessions keeps the refresh tokens. nil = PostgreSQL (DB).
	Sessions *session.Manager
	// SessionClosers close the sockets of a revoked session (signaling,
	// presence and chat hubs).
	SessionClosers []SessionCloser
	// LiveKit issues SFU room tokens when configured. nil = 503 on token endpoint.
	LiveKit *livekit.Generator
}

// New returns the handler for everything under /api/.
func New(o Options) http.Handler {
	a := &API{
		db:          o.DB,
		tokens:      o.Tokens,
		origins:     handler.NewOriginPolicy(o.AllowedOrigins),
		authRate:    o.AuthRate,
		inviteRate:  o.InviteRate,
		presence:    o.Presence,
		messages:    chat.NewStore(o.DB),
		chat:        o.Chat,
		messageRate: o.MessageRate,
		appURL:      strings.TrimRight(o.AppURL, "/"),
		trustProxy:  o.TrustProxy,
		google:      o.Google,
		voice:       o.Voice,
		avatars:     gormAvatarStore{db: o.DB},
		avatarRate:  o.AvatarRate,
		avatarSlots: make(chan struct{}, avatarProcessSlots),

		loginEmailRate:   o.LoginEmailRate,
		serverCreateRate: o.ServerCreateRate,
		serverEditRate:   o.ServerEditRate,
		inviteAcceptRate: o.InviteAcceptRate,
		exportRate:       o.ExportRate,
		restRate:         o.RestRate,

		sessionClosers: o.SessionClosers,
		livekit:        o.LiveKit,
		voiceAccess:    gormVoiceChannelStore{db: o.DB},
	}
	if o.Sessions != nil {
		a.sessions = o.Sessions
	} else {
		a.sessions = session.NewManager(session.GormRepo{DB: o.DB})
	}
	if a.presence == nil {
		a.presence = presence.New() // nobody online; keeps handlers free of nil checks
	}
	protected := a.tokens.Middleware

	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/terms", a.terms)
	mux.HandleFunc("POST /api/auth/register", a.limited(a.register))
	mux.HandleFunc("POST /api/auth/login", a.limited(a.login))
	mux.HandleFunc("POST /api/auth/refresh", a.limited(a.refresh))
	mux.HandleFunc("POST /api/auth/logout", a.limited(a.logout))
	if a.google != nil {
		mux.HandleFunc("POST /api/auth/google", a.limited(a.googleLogin))
	}
	mux.Handle("GET /api/me", protected(http.HandlerFunc(a.me)))
	mux.Handle("PUT /api/me/avatar", protected(http.HandlerFunc(a.uploadAvatar)))
	mux.Handle("DELETE /api/me/avatar", protected(http.HandlerFunc(a.deleteAvatar)))
	mux.HandleFunc("GET /api/users/{id}/avatar", a.getAvatar)
	mux.Handle("GET /api/servers", protected(http.HandlerFunc(a.listServers)))
	mux.Handle("POST /api/servers", protected(http.HandlerFunc(a.createServer)))
	mux.Handle("PATCH /api/servers/{id}", protected(http.HandlerFunc(a.updateServer)))
	mux.Handle("DELETE /api/servers/{id}", protected(http.HandlerFunc(a.deleteServer)))
	mux.Handle("GET /api/servers/{id}/channels", protected(http.HandlerFunc(a.listChannels)))
	mux.Handle("GET /api/servers/{id}/members", protected(http.HandlerFunc(a.listMembers)))
	mux.Handle("POST /api/servers/{id}/invite", protected(http.HandlerFunc(a.createInvite)))
	mux.Handle("GET /api/servers/{id}/invites", protected(http.HandlerFunc(a.listInvites)))
	mux.HandleFunc("GET /api/invites/{code}", a.limited(a.previewInvite))
	mux.Handle("POST /api/invites/{code}/accept", protected(a.limited(a.acceptInvite)))
	mux.Handle("DELETE /api/invites/{code}", protected(http.HandlerFunc(a.revokeInvite)))
	mux.Handle("POST /api/channels/{id}/messages", protected(http.HandlerFunc(a.postMessage)))
	mux.Handle("GET /api/channels/{id}/messages", protected(http.HandlerFunc(a.listMessages)))
	mux.Handle("GET /api/channels/{id}/messages/export", protected(http.HandlerFunc(a.exportMessages)))
	mux.Handle("POST /api/channels/{id}/livekit-token", protected(http.HandlerFunc(a.livekitToken)))
	return a.cors(a.rateLimitByIPAndUA(mux))
}

// cors enforces ALLOWED_ORIGINS and answers preflights. Requests without an
// Origin header (curl, native clients) pass: the token is their authorization.
func (a *API) cors(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		if origin := r.Header.Get("Origin"); origin != "" {
			if !a.origins.Allows(origin) {
				writeError(w, http.StatusForbidden, "origem não permitida")
				return
			}
			w.Header().Set("Access-Control-Allow-Origin", origin)
			w.Header().Add("Vary", "Origin")
		}
		if r.Method == http.MethodOptions {
			w.Header().Set("Access-Control-Allow-Methods", allowedMethods)
			w.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type")
			w.Header().Set("Access-Control-Max-Age", "600")
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

// tooManyAttemptsMessage is the 429 text of the auth limits (per IP and per
// e-mail): the same for both, so the answer reveals nothing about accounts.
const tooManyAttemptsMessage = "muitas tentativas, aguarde um pouco"

// limited applies the per-IP budget of the auth endpoints.
func (a *API) limited(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !allowOr429(w, a.authRate, limit.ClientIP(r, a.trustProxy), tooManyAttemptsMessage) {
			return
		}
		next(w, r)
	}
}

// rateLimitByIPAndUA applies the REST rate limit keyed by IP + User-Agent.
func (a *API) rateLimitByIPAndUA(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		key := limit.ClientIPUserAgentKey(r, a.trustProxy)
		if !allowOr429(w, a.restRate, key, tooManyAttemptsMessage) {
			return
		}
		next.ServeHTTP(w, r)
	})
}

// allowOr429 takes a token from key's bucket. Without one it answers 429 with
// Retry-After (protocol.md, "Limites de taxa") and returns false.
func allowOr429(w http.ResponseWriter, rate *limit.IPRate, key, message string) bool {
	ok, wait := rate.AllowAt(key, time.Now())
	if ok {
		return true
	}
	writeTooMany(w, wait, message)
	return false
}

// writeTooMany answers 429 with Retry-After in whole seconds (at least 1).
func writeTooMany(w http.ResponseWriter, wait time.Duration, message string) {
	w.Header().Set("Retry-After", strconv.Itoa(limit.RetryAfterSeconds(wait)))
	writeError(w, http.StatusTooManyRequests, message)
}

// decodeJSON reads a bounded JSON body into dst. On failure it has already
// answered the client and returns false.
func decodeJSON(w http.ResponseWriter, r *http.Request, dst any) bool {
	r.Body = http.MaxBytesReader(w, r.Body, maxBodyBytes)
	dec := json.NewDecoder(r.Body)
	if err := dec.Decode(dst); err != nil {
		var tooBig *http.MaxBytesError
		if errors.As(err, &tooBig) {
			writeError(w, http.StatusRequestEntityTooLarge, "corpo grande demais")
			return false
		}
		writeError(w, http.StatusBadRequest, "JSON inválido")
		return false
	}
	return true
}

func writeJSON(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	if err := json.NewEncoder(w).Encode(body); err != nil {
		log.Printf("api: encode response: %v", err)
	}
}

func writeError(w http.ResponseWriter, status int, message string) {
	writeJSON(w, status, map[string]string{"error": message})
}

// serverError logs the real cause and answers with a generic message, so
// database details never reach the client.
func serverError(w http.ResponseWriter, what string, err error) {
	log.Printf("api: %s: %v", what, err)
	writeError(w, http.StatusInternalServerError, "erro interno")
}

// isUUID reports whether s looks like a canonical UUID. Checking before the
// query turns garbage ids into a 404 instead of a PostgreSQL syntax error.
func isUUID(s string) bool {
	if len(s) != 36 {
		return false
	}
	for i := 0; i < len(s); i++ {
		c := s[i]
		switch i {
		case 8, 13, 18, 23:
			if c != '-' {
				return false
			}
		default:
			if !strings.ContainsRune("0123456789abcdefABCDEF", rune(c)) {
				return false
			}
		}
	}
	return true
}
