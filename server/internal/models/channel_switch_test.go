// server/internal/models/channel_switch_test.go
package models

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"
)

func switchFrame(payload string) []byte {
	return []byte(`{"type":"channel_switch","room":"r","sender":"a","payload":` + payload + `}`)
}

func TestChannelSwitchIsAKnownType(t *testing.T) {
	if !TypeChannelSwitch.IsKnown() {
		t.Fatal("channel_switch must be a known type")
	}
	if TypeChannelSwitch.IsSignaling() {
		t.Fatal("channel_switch is not directed signaling: it has no target")
	}
}

func TestParseChannelSwitchNormalizesThePayload(t *testing.T) {
	m, err := ParseMessage(switchFrame(`{"to":"  sala-2 ","password":"s3nha","extra":1}`))
	if err != nil {
		t.Fatal(err)
	}
	var req ChannelSwitchRequest
	if err := json.Unmarshal(m.Payload, &req); err != nil {
		t.Fatal(err)
	}
	if req.To != "sala-2" || req.Password != "s3nha" {
		t.Fatalf("got %+v", req)
	}
	if strings.Contains(string(m.Payload), "extra") {
		t.Fatalf("unknown fields must be dropped: %s", m.Payload)
	}
}

func TestParseChannelSwitchRejectsBadPayloads(t *testing.T) {
	long := strings.Repeat("x", MaxIDLength+1)
	longPassword := strings.Repeat("p", MaxPasswordLength+1)
	for name, payload := range map[string]string{
		"missing":          ``,
		"null":             `null`,
		"empty object":     `{}`,
		"blank to":         `{"to":" "}`,
		"to too long":      `{"to":"` + long + `"}`,
		"password too big": `{"to":"r2","password":"` + longPassword + `"}`,
		"not an object":    `"r2"`,
		"wrong field type": `{"to":5}`,
	} {
		t.Run(name, func(t *testing.T) {
			frame := switchFrame(payload)
			if payload == "" {
				frame = []byte(`{"type":"channel_switch","room":"r","sender":"a"}`)
			}
			if _, err := ParseMessage(frame); !errors.Is(err, ErrInvalidSwitch) {
				t.Fatalf("got %v, want ErrInvalidSwitch", err)
			}
		})
	}
}

func TestChannelSwitchBuilders(t *testing.T) {
	done, err := NewChannelSwitchDone("new", "u1", "Ana")
	if err != nil {
		t.Fatal(err)
	}
	if done.Type != TypeChannelSwitch || done.Room != "new" || done.Sender != "u1" ||
		string(done.Payload) != `{"userId":"u1","nickname":"Ana","to":"new"}` {
		t.Fatalf("done = %+v %s", done, done.Payload)
	}

	left, err := NewChannelSwitchLeft("old", "u1", "Ana")
	if err != nil {
		t.Fatal(err)
	}
	if left.Room != "old" || strings.Contains(string(left.Payload), `"to"`) {
		t.Fatalf("the notice to the old room must not carry a destination: %s", left.Payload)
	}
}
