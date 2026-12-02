// server/internal/handler/switch_test.go
package handler

import (
	"encoding/json"
	"fmt"
	"testing"
	"time"

	"github.com/gorilla/websocket"

	"velt/server/internal/models"
)

func sendSwitch(t *testing.T, c *websocket.Conn, payload string) {
	t.Helper()
	frame := fmt.Sprintf(`{"type":"channel_switch","room":"x","sender":"x","payload":%s}`, payload)
	if err := c.WriteMessage(websocket.TextMessage, []byte(frame)); err != nil {
		t.Fatal(err)
	}
}

// expectCloseEventually reads past queued messages until the close frame.
func expectCloseEventually(t *testing.T, c *websocket.Conn, code int) {
	t.Helper()
	for {
		_ = c.SetReadDeadline(time.Now().Add(2 * time.Second))
		_, _, err := c.ReadMessage()
		if err == nil {
			continue
		}
		if ce, ok := err.(*websocket.CloseError); !ok || ce.Code != code {
			t.Fatalf("want close code %d, got %v", code, err)
		}
		return
	}
}

func TestChannelSwitchOverWebSocket(t *testing.T) {
	srv, h := newServer(t)
	a := dial(t, srv, q("r1", "a"))
	b := dial(t, srv, q("r1", "b"))
	c := dial(t, srv, q("r2", "c"))
	readMsg(t, a) // user-joined(b)
	readMsg(t, b) // sync(a)
	waitClients(t, h, 3)

	sendSwitch(t, b, `{"to":"r2"}`)

	// The one who stayed: channel_switch (no destination), then user-left.
	m := readMsg(t, a)
	var left models.ChannelSwitchPayload
	if err := json.Unmarshal(m.Payload, &left); err != nil ||
		m.Type != models.TypeChannelSwitch || m.Room != "r1" || m.Sender != "b" || left.To != "" || left.Nickname != "n-b" {
		t.Fatalf("a expected channel_switch from b without a destination, got %+v (%v)", m, err)
	}
	if m := readMsg(t, a); m.Type != models.TypeUserLeft || m.Sender != "b" {
		t.Fatalf("a expected user-left from b, got %+v", m)
	}

	// The one who moved: completion notice first, then the sync of the new room.
	m = readMsg(t, b)
	var done models.ChannelSwitchPayload
	if err := json.Unmarshal(m.Payload, &done); err != nil ||
		m.Type != models.TypeChannelSwitch || m.Room != "r2" || m.Sender != "b" || done.To != "r2" {
		t.Fatalf("b expected the completion notice for r2, got %+v (%v)", m, err)
	}
	if m := readMsg(t, b); m.Type != models.TypeUserJoined || m.Sender != "c" || m.Room != "r2" {
		t.Fatalf("b expected the sync for c, got %+v", m)
	}
	if m := readMsg(t, c); m.Type != models.TypeUserJoined || m.Sender != "b" {
		t.Fatalf("c expected user-joined from b, got %+v", m)
	}

	// The room is now r2: the server overrides whatever room the client writes.
	chat := `{"type":"chat","room":"r1","sender":"b","payload":{"message":"oi","timestamp":1}}`
	if err := b.WriteMessage(websocket.TextMessage, []byte(chat)); err != nil {
		t.Fatal(err)
	}
	if m := readMsg(t, c); m.Type != models.TypeChat || m.Room != "r2" {
		t.Fatalf("c expected b's chat in r2, got %+v", m)
	}
}

func TestChannelSwitchToFullRoomClosesWith4001(t *testing.T) {
	srv, h := newServer(t)
	for i := 0; i < models.MaxRoomUsers; i++ {
		dial(t, srv, q("full", fmt.Sprintf("f%d", i)))
	}
	a := dial(t, srv, q("r1", "a"))
	waitClients(t, h, models.MaxRoomUsers+1)

	sendSwitch(t, a, `{"to":"full"}`)
	expectClose(t, a, models.CloseRoomFull)
}

func TestChannelSwitchInvalidPayloadClosesWith4003(t *testing.T) {
	for name, payload := range map[string]string{
		"no destination":     `{}`,
		"blank destination":  `{"to":"   "}`,
		"destination length": fmt.Sprintf(`{"to":%q}`, string(make([]byte, models.MaxIDLength+1))),
		"password length":    fmt.Sprintf(`{"to":"r2","password":%q}`, string(make([]byte, models.MaxPasswordLength+1))),
		"wrong shape":        `"r2"`,
	} {
		t.Run(name, func(t *testing.T) {
			srv, _ := newServer(t)
			a := dial(t, srv, q("r1", "a"))
			sendSwitch(t, a, payload)
			expectClose(t, a, models.CloseInvalidProtocol)
		})
	}
}

// Switching to the current room is acknowledged without moving anyone, so it
// exercises the limit on its own: SwitchBurst requests pass, the next one closes
// the connection with 1013. The close frame goes out at once, so acks still
// queued for the client may be lost; that is fine for a client being refused.
func TestChannelSwitchRateLimit(t *testing.T) {
	t.Run("a burst is allowed", func(t *testing.T) {
		srv, _ := newServer(t)
		a := dial(t, srv, q("r1", "a"))
		for i := 0; i < models.SwitchBurst; i++ {
			sendSwitch(t, a, `{"to":"r1"}`)
		}
		for i := 0; i < models.SwitchBurst; i++ {
			if m := readMsg(t, a); m.Type != models.TypeChannelSwitch {
				t.Fatalf("switch %d: expected the completion notice, got %+v", i, m)
			}
		}
	})
	t.Run("past the burst the connection is closed with 1013", func(t *testing.T) {
		srv, _ := newServer(t)
		a := dial(t, srv, q("r1", "a"))
		for i := 0; i < models.SwitchBurst+1; i++ {
			sendSwitch(t, a, `{"to":"r1"}`)
		}
		expectCloseEventually(t, a, websocket.CloseTryAgainLater)
	})
}

func TestChannelSwitchHonorsRoomPasswords(t *testing.T) {
	h := newPasswordHub()
	srv := newLimitedServer(t, h, nil, Limits{})
	owner, _ := dialStatus(t, srv, qp("vault", "owner", "s3nha"), nil)
	a, _ := dialStatus(t, srv, qp("lobby", "a", ""), nil)
	b, _ := dialStatus(t, srv, qp("lobby", "b", ""), nil)
	_ = owner
	waitClients(t, h, 3)

	sendSwitch(t, a, `{"to":"vault","password":"errada"}`)
	expectCloseEventually(t, a, models.CloseWrongPassword)

	// b is unaffected and gets in with the right password. Before the
	// completion notice it may still read the presence traffic of the lobby
	// (the sync for a, then a's user-left after the refused switch).
	sendSwitch(t, b, `{"to":"vault","password":"s3nha"}`)
	for {
		m := readMsg(t, b)
		if m.Type != models.TypeChannelSwitch {
			continue
		}
		if m.Room != "vault" {
			t.Fatalf("completion notice for %q, want vault", m.Room)
		}
		return
	}
}
