// server/internal/models/message_test.go
package models

import (
	"errors"
	"testing"
)

func TestParseChatValid(t *testing.T) {
	m, err := ParseMessage([]byte(`{"type":"chat","room":"r","sender":"a","payload":{"message":"oi","timestamp":1733000000000}}`))
	if err != nil {
		t.Fatalf("valid chat rejected: %v", err)
	}
	want := `{"message":"oi","timestamp":1733000000000}`
	if string(m.Payload) != want {
		t.Fatalf("payload = %s, want %s", m.Payload, want)
	}
}

func TestParseChatDropsExtraFields(t *testing.T) {
	m, err := ParseMessage([]byte(`{"type":"chat","room":"r","sender":"a","payload":{"message":"oi","timestamp":1,"html":"<img>"}}`))
	if err != nil {
		t.Fatalf("chat with extra field rejected: %v", err)
	}
	if want := `{"message":"oi","timestamp":1}`; string(m.Payload) != want {
		t.Fatalf("payload = %s, want %s", m.Payload, want)
	}
}

func TestParseChatInvalid(t *testing.T) {
	cases := map[string]string{
		"no payload":         `{"type":"chat","room":"r","sender":"a"}`,
		"null payload":       `{"type":"chat","room":"r","sender":"a","payload":null}`,
		"missing message":    `{"type":"chat","room":"r","sender":"a","payload":{"timestamp":1}}`,
		"missing timestamp":  `{"type":"chat","room":"r","sender":"a","payload":{"message":"oi"}}`,
		"message not text":   `{"type":"chat","room":"r","sender":"a","payload":{"message":5,"timestamp":1}}`,
		"timestamp as text":  `{"type":"chat","room":"r","sender":"a","payload":{"message":"oi","timestamp":"1"}}`,
		"payload not object": `{"type":"chat","room":"r","sender":"a","payload":"oi"}`,
	}
	for name, raw := range cases {
		if _, err := ParseMessage([]byte(raw)); !errors.Is(err, ErrInvalidChat) {
			t.Errorf("%s: want ErrInvalidChat, got %v", name, err)
		}
	}
}

func TestParseSignalingPayloadUntouched(t *testing.T) {
	raw := `{"type":"offer","room":"r","sender":"a","target":"b","payload":{"sdp":"v=0","extra":true}}`
	m, err := ParseMessage([]byte(raw))
	if err != nil {
		t.Fatal(err)
	}
	if want := `{"sdp":"v=0","extra":true}`; string(m.Payload) != want {
		t.Fatalf("signaling payload changed: %s", m.Payload)
	}
}
