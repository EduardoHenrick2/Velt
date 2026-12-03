// server/internal/chat/access_test.go
//
// T7: which channel types have a chat (no database).
package chat

import (
	"testing"

	"velt/server/internal/models"
)

func TestChatAllowed(t *testing.T) {
	for channelType, want := range map[string]bool{
		models.ChannelText:  true,
		models.ChannelVoice: true, // the call's chat panel
		"stage":             false,
		"":                  false,
		"TEXT":              false,
	} {
		if got := chatAllowed(channelType); got != want {
			t.Errorf("chatAllowed(%q) = %t, want %t", channelType, got, want)
		}
	}
}
