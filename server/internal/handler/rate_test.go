// server/internal/handler/rate_test.go
//
// T31: the 429 of the WebSocket handshake carries Retry-After.
package handler

import (
	"net/http"
	"strconv"
	"strings"
	"testing"

	"github.com/gorilla/websocket"

	"velt/server/internal/hub"
	"velt/server/internal/limit"
)

func TestJoinRate429HasRetryAfter(t *testing.T) {
	srv := newLimitedServer(t, hub.New(), nil, Limits{JoinRate: limit.NewIPRate(1.0/30, 1)})
	dialStatus(t, srv, q("r", "a"), nil)

	u := "ws" + strings.TrimPrefix(srv.URL, "http") + "/ws?" + q("r", "b")
	_, resp, err := websocket.DefaultDialer.Dial(u, nil)
	if err == nil || resp == nil || resp.StatusCode != http.StatusTooManyRequests {
		t.Fatalf("want 429, got %v", resp)
	}
	secs, convErr := strconv.Atoi(resp.Header.Get("Retry-After"))
	if convErr != nil || secs < 1 || secs > 30 {
		t.Fatalf("Retry-After = %q", resp.Header.Get("Retry-After"))
	}
}
