// server/internal/limit/retry_test.go
//
// T31: AllowAt tells how long until the next token (Retry-After).
package limit

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestAllowAtReportsTheWait(t *testing.T) {
	r := NewIPRate(10.0/3600, 10) // 10 per hour
	now := time.Unix(1000, 0)
	for i := 0; i < 10; i++ {
		if ok, wait := r.AllowAt("acct", now); !ok || wait != 0 {
			t.Fatalf("token %d: ok=%t wait=%v", i+1, ok, wait)
		}
	}
	ok, wait := r.AllowAt("acct", now)
	if ok {
		t.Fatal("11th in the same hour must be refused")
	}
	// One token every 6 minutes.
	if wait < 5*time.Minute+59*time.Second || wait > 6*time.Minute+time.Second {
		t.Fatalf("wait = %v, want ~6m", wait)
	}
	// Half way there, the wait shrinks accordingly.
	if _, wait = r.AllowAt("acct", now.Add(3*time.Minute)); wait < 2*time.Minute+59*time.Second || wait > 3*time.Minute+time.Second {
		t.Fatalf("wait after 3m = %v, want ~3m", wait)
	}
	if ok, _ := r.AllowAt("acct", now.Add(6*time.Minute+time.Second)); !ok {
		t.Fatal("a token must be back after 6 minutes")
	}
}

func TestAllowAtKeysAreIndependent(t *testing.T) {
	r := NewIPRate(0.001, 1)
	now := time.Unix(1000, 0)
	r.AllowAt("acct-a", now)
	if ok, _ := r.AllowAt("acct-a", now); ok {
		t.Fatal("acct-a should be limited")
	}
	if ok, _ := r.AllowAt("acct-b", now); !ok {
		t.Fatal("another account on the same IP must not share the budget")
	}
}

func TestAllowAtDisabledAndNil(t *testing.T) {
	var nilRate *IPRate
	if ok, wait := nilRate.AllowAt("x", time.Now()); !ok || wait != 0 {
		t.Fatal("nil limiter allows everything")
	}
	if ok, _ := NewIPRate(0, 1).AllowAt("x", time.Now()); !ok {
		t.Fatal("rate 0 allows everything")
	}
}

// A slow limit must not be reset by the idle sweep before it refills: a
// 10-per-hour bucket idle for 11 minutes is still mostly empty.
func TestSweepKeepsSlowBucketsUntilFull(t *testing.T) {
	r := NewIPRate(10.0/3600, 10)
	now := time.Unix(1000, 0)
	for i := 0; i < 10; i++ {
		r.AllowAt("acct", now)
	}
	// Past idleBucketTTL, well before the hour it takes to refill.
	later := now.Add(11 * time.Minute)
	// Any call after a minute runs the sweep.
	r.AllowAt("other", later)
	allowed := 0
	for i := 0; i < 10; i++ {
		if ok, _ := r.AllowAt("acct", later); ok {
			allowed++
		}
	}
	if allowed > 2 {
		t.Fatalf("after 11 min only ~1 token refilled, got %d: the sweep handed out a fresh burst", allowed)
	}
}

func TestRetryAfterSeconds(t *testing.T) {
	for d, want := range map[time.Duration]int{
		0:                       1,
		time.Millisecond:        1,
		time.Second:             1,
		1500 * time.Millisecond: 2,
		6 * time.Minute:         360,
	} {
		if got := RetryAfterSeconds(d); got != want {
			t.Errorf("RetryAfterSeconds(%v) = %d, want %d", d, got, want)
		}
	}
}

func TestTooManyRequestsSetsRetryAfter(t *testing.T) {
	rec := httptest.NewRecorder()
	TooManyRequests(rec, 2500*time.Millisecond, "too many")
	if rec.Code != http.StatusTooManyRequests || rec.Header().Get("Retry-After") != "3" {
		t.Fatalf("got %d Retry-After=%q", rec.Code, rec.Header().Get("Retry-After"))
	}
}
