// server/internal/limit/limit_test.go
package limit

import (
	"net/http/httptest"
	"testing"
	"time"
)

func TestBucketBurstThenRefill(t *testing.T) {
	b := NewBucket(2, 3) // 2/s, burst 3
	now := time.Unix(1000, 0)
	for i := 0; i < 3; i++ {
		if !b.Allow(now) {
			t.Fatalf("token %d of the burst was refused", i+1)
		}
	}
	if b.Allow(now) {
		t.Fatal("4th token in the same instant should be refused")
	}
	if !b.Allow(now.Add(500 * time.Millisecond)) { // +1 token
		t.Fatal("token should refill after 500ms at 2/s")
	}
	if b.Allow(now.Add(500 * time.Millisecond)) {
		t.Fatal("only one token refilled")
	}
}

func TestBucketDisabled(t *testing.T) {
	b := NewBucket(0, 1)
	now := time.Unix(1000, 0)
	for i := 0; i < 1000; i++ {
		if !b.Allow(now) {
			t.Fatal("rate 0 must disable the limit")
		}
	}
}

func TestIPRateIsPerIP(t *testing.T) {
	r := NewIPRate(1, 1)
	now := time.Unix(1000, 0)
	if !r.Allow("1.1.1.1", now) || r.Allow("1.1.1.1", now) {
		t.Fatal("first IP: want allow then refuse")
	}
	if !r.Allow("2.2.2.2", now) {
		t.Fatal("second IP has its own bucket")
	}
}

func TestConnsLimits(t *testing.T) {
	c := NewConns(3, 2)
	if !c.Acquire("a") || !c.Acquire("a") {
		t.Fatal("two connections from a should fit")
	}
	if c.Acquire("a") {
		t.Fatal("third connection from a exceeds per-IP limit")
	}
	if !c.Acquire("b") {
		t.Fatal("b should fit (total 3)")
	}
	if c.Acquire("c") {
		t.Fatal("total limit reached")
	}
	c.Release("a")
	if !c.Acquire("c") {
		t.Fatal("slot freed by release")
	}
	if got := c.Open(); got != 3 {
		t.Fatalf("open = %d, want 3", got)
	}
}

func TestClientIP(t *testing.T) {
	r := httptest.NewRequest("GET", "/ws", nil)
	r.RemoteAddr = "10.0.0.5:4321"
	r.Header.Set("X-Forwarded-For", "6.6.6.6, 203.0.113.7")

	if got := ClientIP(r, false); got != "10.0.0.5" {
		t.Fatalf("without proxy trust, want RemoteAddr host, got %s", got)
	}
	if got := ClientIP(r, true); got != "203.0.113.7" {
		t.Fatalf("with proxy trust, want last XFF entry, got %s", got)
	}

	r.Header.Set("X-Forwarded-For", "not-an-ip")
	if got := ClientIP(r, true); got != "10.0.0.5" {
		t.Fatalf("invalid XFF must fall back to RemoteAddr, got %s", got)
	}
}

func TestRefundGivesBackOneToken(t *testing.T) {
	r := NewIPRate(1.0/30, 2) // 2 tokens, then one every 30 s
	now := time.Unix(1000, 0)

	// Taken and refunded (a right password): nothing is spent.
	for i := 0; i < 10; i++ {
		if !r.Allow("1.1.1.1", now) {
			t.Fatalf("attempt %d refused although every token was refunded", i)
		}
		r.Refund("1.1.1.1")
	}
	// Two failures (not refunded) use the burst up.
	r.Allow("1.1.1.1", now)
	r.Allow("1.1.1.1", now)
	if r.Allow("1.1.1.1", now) {
		t.Fatal("after the burst of failures the IP must be blocked")
	}
	if !r.Allow("2.2.2.2", now) {
		t.Fatal("other IPs are not affected")
	}
	if !r.Allow("1.1.1.1", now.Add(30*time.Second)) {
		t.Fatal("one token refills after 30 s")
	}

	// Refund never goes above the burst.
	r2 := NewIPRate(1.0/30, 2)
	r2.Allow("3.3.3.3", now)
	r2.Refund("3.3.3.3")
	r2.Refund("3.3.3.3")
	r2.Refund("3.3.3.3")
	r2.Allow("3.3.3.3", now)
	r2.Allow("3.3.3.3", now)
	if r2.Allow("3.3.3.3", now) {
		t.Fatal("refunds must be capped at the burst")
	}

	// Unknown IP and nil limiter: no panic.
	r.Refund("9.9.9.9")
	var disabled *IPRate
	disabled.Refund("1.1.1.1")
	if !disabled.Allow("1.1.1.1", now) {
		t.Fatal("nil limiter allows everything")
	}
}
