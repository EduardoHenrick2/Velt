// server/internal/chat/hub_test.go
package chat

import (
	"fmt"
	"testing"
	"time"
)

const (
	chanA = "11111111-1111-1111-1111-111111111111"
	chanB = "22222222-2222-2222-2222-222222222222"
)

func received(c *Client) (string, bool) {
	select {
	case data := <-c.Send():
		return string(data), true
	default:
		return "", false
	}
}

func TestPublishReachesOnlySubscribersOfTheChannel(t *testing.T) {
	h := New()
	a, b, outsider := NewClient("a", "ana"), NewClient("b", "bia"), NewClient("c", "caio")
	mustSubscribe(t, h, a, chanA)
	mustSubscribe(t, h, b, chanA)
	mustSubscribe(t, h, outsider, chanB)

	h.Publish(chanA, []byte("hello"))

	for _, c := range []*Client{a, b} {
		if got, ok := received(c); !ok || got != "hello" {
			t.Fatalf("subscriber %s got %q, %t", c.UserID, got, ok)
		}
	}
	if got, ok := received(outsider); ok {
		t.Fatalf("a subscriber of another channel received %q", got)
	}
}

func TestPublishExceptSkipsTheSender(t *testing.T) {
	h := New()
	a, b := NewClient("a", "ana"), NewClient("b", "bia")
	mustSubscribe(t, h, a, chanA)
	mustSubscribe(t, h, b, chanA)

	h.PublishExcept(chanA, a, []byte("typing"))

	if _, ok := received(a); ok {
		t.Fatal("sender got its own event")
	}
	if _, ok := received(b); !ok {
		t.Fatal("other subscriber got nothing")
	}
}

func TestUnsubscribeAndRemoveStopDelivery(t *testing.T) {
	h := New()
	a, b := NewClient("a", "ana"), NewClient("b", "bia")
	mustSubscribe(t, h, a, chanA)
	mustSubscribe(t, h, a, chanB)
	mustSubscribe(t, h, b, chanA)

	h.Unsubscribe(a, chanA)
	h.Remove(b)
	h.Publish(chanA, []byte("x"))
	if _, ok := received(a); ok {
		t.Fatal("received after unsubscribe")
	}
	if _, ok := received(b); ok {
		t.Fatal("received after remove")
	}
	if h.IsSubscribed(a, chanA) || !h.IsSubscribed(a, chanB) {
		t.Fatal("IsSubscribed disagrees with Subscribe/Unsubscribe")
	}

	h.Remove(a)
	if channels, subs := h.Stats(); channels != 0 || subs != 0 {
		t.Fatalf("hub keeps state after everyone left: channels=%d subscriptions=%d", channels, subs)
	}
}

func TestSubscribeTwiceIsHarmlessAndDeliversOnce(t *testing.T) {
	h := New()
	a := NewClient("a", "ana")
	mustSubscribe(t, h, a, chanA)
	mustSubscribe(t, h, a, chanA)
	h.Publish(chanA, []byte("once"))
	if _, ok := received(a); !ok {
		t.Fatal("nothing delivered")
	}
	if _, ok := received(a); ok {
		t.Fatal("delivered twice")
	}
}

func TestSubscriptionLimit(t *testing.T) {
	h := New()
	a := NewClient("a", "ana")
	for i := 0; i < MaxSubscriptions; i++ {
		mustSubscribe(t, h, a, fmt.Sprintf("channel-%d", i))
	}
	if err := h.Subscribe(a, chanA); err != ErrTooManySubscriptions {
		t.Fatalf("over the limit: err = %v, want ErrTooManySubscriptions", err)
	}
	// Re-subscribing to one already followed is not "one more".
	if err := h.Subscribe(a, "channel-0"); err != nil {
		t.Fatalf("resubscribe at the limit: %v", err)
	}
}

func TestSlowClientIsClosedInsteadOfLosingMessagesSilently(t *testing.T) {
	h := New()
	slow, fast := NewClient("s", "slow"), NewClient("f", "fast")
	mustSubscribe(t, h, slow, chanA)
	mustSubscribe(t, h, fast, chanA)

	for i := 0; i < SendBufferSize+1; i++ {
		h.Publish(chanA, []byte("m"))
		if _, ok := received(fast); !ok { // the fast client drains as it goes
			t.Fatalf("fast client lost message %d", i)
		}
	}

	select {
	case <-slow.Done():
	case <-time.After(time.Second):
		t.Fatal("slow client was not closed")
	}
	if !slow.Overflowed() {
		t.Fatal("Overflowed() = false for a client closed by a full queue")
	}
	select {
	case <-fast.Done():
		t.Fatal("fast client was closed")
	default:
	}
}

func TestCloseIsIdempotent(t *testing.T) {
	c := NewClient("a", "ana")
	c.Close()
	c.Close() // must not panic
	if c.Overflowed() {
		t.Fatal("a normal close is not an overflow")
	}
}

func mustSubscribe(t *testing.T, h *Hub, c *Client, channelID string) {
	t.Helper()
	if err := h.Subscribe(c, channelID); err != nil {
		t.Fatal(err)
	}
}
