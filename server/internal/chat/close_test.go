// server/internal/chat/close_test.go
//
// T11: when a server is deleted, subscribers of its channels get error
// not_found and lose the subscription.
package chat

import (
	"encoding/json"
	"testing"
)

func TestCloseChannelsTellsAndUnsubscribes(t *testing.T) {
	h := New()
	a, b, other := NewClient("a", "ana"), NewClient("b", "bia"), NewClient("c", "caio")
	mustSubscribe(t, h, a, chanA)
	mustSubscribe(t, h, b, chanA)
	mustSubscribe(t, h, b, chanB)
	mustSubscribe(t, h, other, chanB)

	h.CloseChannels([]string{chanA})

	for _, c := range []*Client{a, b} {
		raw, ok := received(c)
		if !ok {
			t.Fatalf("%s got nothing", c.UserID)
		}
		var e errorEvent
		if err := json.Unmarshal([]byte(raw), &e); err != nil {
			t.Fatal(err)
		}
		if e.Type != eventError || e.ChannelID != chanA || e.Code != codeNotFound || e.Message == "" {
			t.Fatalf("%s: unexpected event %+v", c.UserID, e)
		}
		if h.IsSubscribed(c, chanA) {
			t.Fatalf("%s still follows the deleted channel", c.UserID)
		}
	}
	if !h.IsSubscribed(b, chanB) || !h.IsSubscribed(other, chanB) {
		t.Fatal("subscriptions to other channels must stay")
	}
	if _, ok := received(other); ok {
		t.Fatal("subscriber of another channel was told")
	}
	if channels, subs := h.Stats(); channels != 1 || subs != 2 {
		t.Fatalf("stats after close: channels=%d subs=%d", channels, subs)
	}

	// Later publishes to the deleted channel reach nobody.
	h.Publish(chanA, []byte("x"))
	if _, ok := received(a); ok {
		t.Fatal("publish after close reached an old subscriber")
	}
}

func TestCloseChannelsWithoutSubscribersIsHarmless(t *testing.T) {
	h := New()
	h.CloseChannels(nil)
	h.CloseChannels([]string{chanA, chanB})
	if channels, subs := h.Stats(); channels != 0 || subs != 0 {
		t.Fatalf("stats: %d %d", channels, subs)
	}
}
