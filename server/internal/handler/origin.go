// server/internal/handler/origin.go
package handler

// OriginPolicy decides which browser origins may use the server (/ws and
// /ice-servers). Origins are compared exactly, as browsers send them:
// "https://velt.example.com", "http://tauri.localhost" (Tauri on Windows),
// "tauri://localhost" (Tauri on macOS/Linux).
type OriginPolicy struct {
	allowed map[string]struct{}
}

// NewOriginPolicy builds a policy from exact origins. An empty list accepts
// any origin, which is only meant for local development.
func NewOriginPolicy(origins []string) OriginPolicy {
	allowed := make(map[string]struct{}, len(origins))
	for _, o := range origins {
		allowed[o] = struct{}{}
	}
	return OriginPolicy{allowed: allowed}
}

// Allows reports whether a request with this Origin header is accepted. With a
// non-empty list, a missing Origin is refused too: browsers always send it on
// WebSocket and cross-origin requests.
func (p OriginPolicy) Allows(origin string) bool {
	if len(p.allowed) == 0 {
		return true
	}
	_, ok := p.allowed[origin]
	return ok
}
