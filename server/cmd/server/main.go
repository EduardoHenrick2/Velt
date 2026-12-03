// server/cmd/server/main.go
package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"gorm.io/gorm"

	"velt/server/internal/api"
	"velt/server/internal/auth"
	"velt/server/internal/chat"
	"velt/server/internal/config"
	"velt/server/internal/database"
	"velt/server/internal/handler"
	"velt/server/internal/hub"
	"velt/server/internal/limit"
	"velt/server/internal/livekit"
	"velt/server/internal/models"
	"velt/server/internal/presence"
	"velt/server/internal/turn"
)

// version is set at build time: -ldflags "-X main.version=...".
var version = "dev"

func main() {
	healthCheck := flag.Bool("health", false, "query the local /health endpoint and exit (for Docker HEALTHCHECK)")
	flag.Parse()

	if *healthCheck {
		port := os.Getenv("PORT")
		if port == "" {
			port = "8080"
		}
		os.Exit(runHealthCheck(port))
	}

	// Every variable is documented in server/.env.example.
	cfg, err := config.Load(os.Getenv)
	if err != nil {
		log.Fatalf("invalid configuration:\n%v", err)
	}
	for _, warning := range cfg.Warnings() {
		log.Printf("warning: %s", warning)
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	// Accounts, servers and channels need PostgreSQL. Without DATABASE_URL the
	// process only does signaling, exactly as before.
	var (
		tokens *auth.Tokens
		gdb    *gorm.DB
	)
	if cfg.AccountsEnabled() {
		tokens = auth.NewTokens(cfg.JWTSecret, cfg.JWTTTL)
		gdb, err = database.Open(ctx, cfg.DatabaseURL)
		if err != nil {
			log.Fatalf("database: %v", err)
		}
		if err := database.Migrate(ctx, gdb); err != nil {
			log.Fatalf("database migration: %v", err)
		}
		log.Print("database ready (schema applied)")
	}

	// The signaling hub is the single source of truth for who is in which voice
	// room; with accounts, presence fans that out as voice_state.
	var presenceHub *presence.Hub
	hubOpts := []hub.Option{hub.WithMaxRooms(cfg.MaxRooms)}
	wsOpts := []handler.Option{handler.WithTokens(tokens)}
	if tokens != nil {
		presenceHub = presence.New()
		hubOpts = append(hubOpts, hub.WithRoomObserver(handler.VoiceStateObserver(presenceHub)))
		wsOpts = append(wsOpts, handler.WithVoiceChannels(presence.GormStore{DB: gdb}))
	}
	h := hub.New(hubOpts...)
	// One per-IP budget for new connections and ICE requests: a join costs one
	// of each, and the burst covers a group arriving from the same network.
	joinRate := limit.NewIPRate(cfg.JoinRate, cfg.JoinBurst)
	turnCfg := turn.Config{
		STUNURLs:           cfg.STUNURLs,
		TURNURLs:           cfg.TURNURLs,
		Secret:             cfg.TURNSecret,
		Username:           cfg.TURNUsername,
		Credential:         cfg.TURNCredential,
		TTL:                cfg.TURNTTL,
		CloudflareKeyID:    cfg.CloudflareTURNKeyID,
		CloudflareAPIToken: cfg.CloudflareTURNAPIToken,
	}

	mux := http.NewServeMux()
	if tokens != nil {
		chatHub := chat.New()
		var google *auth.GoogleVerifier
		if len(cfg.GoogleClientIDs) > 0 {
			v, err := auth.NewGoogleVerifier(cfg.GoogleClientIDs, &auth.JWKSGoogleKeys{})
			if err != nil {
				log.Fatalf("login com Google: %v", err)
			}
			google = v
		}
		mux.Handle("/api/", api.New(api.Options{
			DB:             gdb,
			Tokens:         tokens,
			AllowedOrigins: cfg.AllowedOrigins,
			AuthRate:       limit.NewIPRate(cfg.AuthRate, cfg.AuthBurst),
			InviteRate:     limit.NewIPRate(cfg.InviteRate, cfg.InviteBurst),
			Presence:       presenceHub,
			Chat:           chatHub,
			MessageRate:    limit.NewIPRate(cfg.ChannelMessageRate, cfg.ChannelMessageBurst),
			AppURL:         cfg.AppURL,
			TrustProxy:     cfg.TrustProxy,
			Google:         google,
			Voice:          h,
			// Per-account (and per-e-mail) limits: protocol.md, "Limites de taxa".
			AvatarRate:       limit.NewIPRate(cfg.AvatarRate, cfg.AvatarBurst),
			LoginEmailRate:   limit.NewIPRate(cfg.LoginEmailRate, cfg.LoginEmailBurst),
			ServerCreateRate: limit.NewIPRate(cfg.ServerCreateRate, cfg.ServerCreateBurst),
			ServerEditRate:   limit.NewIPRate(cfg.ServerEditRate, cfg.ServerEditBurst),
			InviteAcceptRate: limit.NewIPRate(cfg.InviteAcceptRate, cfg.InviteAcceptBurst),
			ExportRate:       limit.NewIPRate(cfg.ExportRate, cfg.ExportBurst),
			RestRate:         limit.NewIPRate(cfg.RestRate, cfg.RestBurst),
			LiveKit:          livekit.NewGenerator(cfg.LiveKitURL, cfg.LiveKitAPIKey, cfg.LiveKitAPISecret, livekit.DefaultTTL),
			// Revoking a login session closes its sockets on all three.
			SessionClosers: []api.SessionCloser{h, presenceHub, chatHub},
		}))
		mux.Handle("/ws/presence", handler.NewPresence(handler.PresenceOptions{
			Hub:            presenceHub,
			Store:          presence.GormStore{DB: gdb},
			Tokens:         tokens,
			AllowedOrigins: cfg.AllowedOrigins,
			Rate:           joinRate,
			Conns:          limit.NewConns(cfg.MaxConnections, cfg.MaxConnectionsPerIP),
			TrustProxy:     cfg.TrustProxy,
		}))
		// Own connection and rate budgets: chat sockets must not eat the calls' share.
		mux.Handle("/ws/chat", chat.NewWebSocket(chat.WSOptions{
			Hub:            chatHub,
			Store:          chat.NewStore(gdb),
			Tokens:         tokens,
			AllowedOrigins: cfg.AllowedOrigins,
			Conns:          limit.NewConns(cfg.MaxConnections, cfg.MaxConnectionsPerIP),
			ConnRate:       limit.NewIPRate(cfg.JoinRate, cfg.JoinBurst),
			TrustProxy:     cfg.TrustProxy,
			FrameRate:      20,
			FrameBurst:     40,
			TypingRate:     2,
			TypingBurst:    4,
		}))
	}
	mux.Handle("/ws", handler.NewWebSocket(h, cfg.AllowedOrigins, append(wsOpts, handler.WithLimits(handler.Limits{
		Conns:      limit.NewConns(cfg.MaxConnections, cfg.MaxConnectionsPerIP),
		JoinRate:   joinRate,
		TrustProxy: cfg.TrustProxy,
		// Room passwords: 5 wrong guesses per IP, then one every 30 s.
		PasswordFailures: limit.NewIPRate(
			1/models.PasswordFailureInterval.Seconds(), models.PasswordFailureBurst),
		MessageRate:  cfg.MessageRate,
		MessageBurst: cfg.MessageBurst,
		ChatRate:     cfg.ChatRate,
		ChatBurst:    cfg.ChatBurst,
	}))...))
	mux.HandleFunc("/ice-servers", handler.ICEServers(turnCfg, handler.NewOriginPolicy(cfg.AllowedOrigins), joinRate, cfg.TrustProxy))
	mux.HandleFunc("/health", handler.Health(h))

	srv := &http.Server{
		Addr:              ":" + cfg.Port,
		Handler:           mux,
		ReadHeaderTimeout: 5 * time.Second,
	}

	go func() {
		log.Printf("velt-server %s listening on :%s (production=%t, turn=%t, accounts=%t, allowed origins=%d)",
			version, cfg.Port, cfg.Production, turnCfg.Enabled(), cfg.AccountsEnabled(), len(cfg.AllowedOrigins))
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatalf("server: %v", err)
		}
	}()

	<-ctx.Done()
	log.Print("shutting down")
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := srv.Shutdown(shutdownCtx); err != nil {
		log.Printf("shutdown: %v", err)
	}
}

// runHealthCheck returns the process exit code: 0 healthy, 1 otherwise.
func runHealthCheck(port string) int {
	client := http.Client{Timeout: 2 * time.Second}
	resp, err := client.Get("http://127.0.0.1:" + port + "/health")
	if err != nil {
		fmt.Println("unhealthy:", err)
		return 1
	}
	defer resp.Body.Close()

	var body map[string]any
	_ = json.NewDecoder(resp.Body).Decode(&body)
	if resp.StatusCode != http.StatusOK {
		fmt.Println("unhealthy: status", resp.StatusCode)
		return 1
	}
	out, _ := json.Marshal(body)
	fmt.Println("healthy:", string(out))
	return 0
}
