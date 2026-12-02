// server/internal/chat/events.go
package chat

import (
	"encoding/json"
	"log"
)

// Event types on /ws/chat (protocol.md, "WebSocket: /ws/chat").
const (
	eventSubscribed = "subscribed"
	eventNewMessage = "new_message"
	eventTyping     = "typing"
	eventError      = "error"
)

// Codes of the "error" event.
const (
	codeInvalid     = "invalid"
	codeNotFound    = "not_found"
	codeLimit       = "limit"
	codeUnavailable = "unavailable"
)

type subscribedEvent struct {
	Type      string `json:"type"`
	ChannelID string `json:"channelId"`
}

type newMessageEvent struct {
	Type      string  `json:"type"`
	ChannelID string  `json:"channelId"`
	Message   Message `json:"message"`
}

type typingEvent struct {
	Type      string `json:"type"`
	ChannelID string `json:"channelId"`
	UserID    string `json:"userId"`
	Username  string `json:"username"`
}

type errorEvent struct {
	Type      string `json:"type"`
	ChannelID string `json:"channelId"`
	Code      string `json:"code"`
	Message   string `json:"message"`
}

func encode(v any) []byte {
	data, err := json.Marshal(v)
	if err != nil {
		// Only plain strings are marshaled here, so this cannot happen.
		log.Printf("chat: encode event: %v", err)
		return nil
	}
	return data
}

// PublishMessage announces a saved message to everyone following its channel.
func (h *Hub) PublishMessage(m Message) {
	if data := encode(newMessageEvent{Type: eventNewMessage, ChannelID: m.ChannelID, Message: m}); data != nil {
		h.Publish(m.ChannelID, data)
	}
}
