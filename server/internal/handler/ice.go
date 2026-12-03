// server/internal/handler/ice.go
package handler

import (
	"encoding/json"
	"net/http"
	"time"

	"velt/server/internal/limit"
	"velt/server/internal/turn"
)

// ICEServers serves GET /ice-servers (protocol.md, "HTTP: GET /ice-servers"):
// the STUN servers plus a short-lived TURN credential, so the client never
// ships a TURN password.
//
// The response is CORS-enabled for the allowed origins, because the web app
// and the Tauri app (http://tauri.localhost, tauri://localhost) call it from a
// different origin than the server's. Requests are rate limited per IP.
func ICEServers(cfg turn.Config, origins OriginPolicy, rate *limit.IPRate, trustProxy bool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		origin := r.Header.Get("Origin")
		if origin != "" && origins.Allows(origin) {
			w.Header().Set("Access-Control-Allow-Origin", origin)
			w.Header().Add("Vary", "Origin")
		}

		switch r.Method {
		case http.MethodGet:
		case http.MethodOptions:
			w.Header().Set("Access-Control-Allow-Methods", "GET, OPTIONS")
			w.Header().Set("Access-Control-Max-Age", "600")
			w.WriteHeader(http.StatusNoContent)
			return
		default:
			w.Header().Set("Allow", "GET, OPTIONS")
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}

		if !origins.Allows(origin) {
			http.Error(w, "origin not allowed", http.StatusForbidden)
			return
		}
		if ok, wait := rate.AllowAt(limit.ClientIP(r, trustProxy), time.Now()); !ok {
			limit.TooManyRequests(w, wait, "too many requests")
			return
		}

		w.Header().Set("Content-Type", "application/json")
		// Credentials are per request: never cache them in a proxy or browser.
		w.Header().Set("Cache-Control", "no-store")
		_ = json.NewEncoder(w).Encode(cfg.BuildContext(r.Context(), time.Now()))
	}
}
