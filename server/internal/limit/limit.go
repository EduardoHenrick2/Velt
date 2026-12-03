// server/internal/limit/limit.go
//
// Package limit holds the abuse limits of the signaling server: token buckets
// for message and request rates, and counters for open connections.
package limit

import (
	"math"
	"net"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Bucket is a token bucket: it allows bursts up to Burst and refills at Rate
// tokens per second. It is not safe for concurrent use. Each WebSocket
// connection owns its buckets and only its read loop touches them.
type Bucket struct {
	rate   float64
	burst  float64
	tokens float64
	last   time.Time
}

// NewBucket returns a full bucket. A rate <= 0 disables the limit.
func NewBucket(rate float64, burst int) *Bucket {
	if burst < 1 {
		burst = 1
	}
	return &Bucket{rate: rate, burst: float64(burst), tokens: float64(burst)}
}

// Allow takes one token at time now and reports whether one was available.
func (b *Bucket) Allow(now time.Time) bool {
	if b.rate <= 0 {
		return true
	}
	if !b.last.IsZero() {
		if elapsed := now.Sub(b.last).Seconds(); elapsed > 0 {
			b.tokens = math.Min(b.burst, b.tokens+elapsed*b.rate)
		}
	}
	b.last = now
	if b.tokens < 1 {
		return false
	}
	b.tokens--
	return true
}

// wait is how long until the next token, right after an Allow at now that
// found none. 0 when a token is available or the limit is off.
func (b *Bucket) wait() time.Duration {
	if b.rate <= 0 || b.tokens >= 1 {
		return 0
	}
	return time.Duration((1 - b.tokens) / b.rate * float64(time.Second))
}

// fullAfter is how long an untouched bucket takes to refill completely.
func (b *Bucket) fullAfter() time.Duration {
	if b.rate <= 0 {
		return 0
	}
	return time.Duration(b.burst / b.rate * float64(time.Second))
}

// Refund gives back one token taken by Allow, never above the burst.
func (b *Bucket) Refund() {
	b.tokens = math.Min(b.burst, b.tokens+1)
}

// IPRate applies one token bucket per client IP. It is safe for concurrent use.
type IPRate struct {
	mu        sync.Mutex
	rate      float64
	burst     int
	buckets   map[string]*Bucket
	lastSweep time.Time
}

// idleBucketTTL is how long an unused per-IP bucket is kept. By then it has
// refilled completely, so forgetting it changes nothing.
const idleBucketTTL = 10 * time.Minute

// NewIPRate returns a per-IP limiter. A rate <= 0 disables it.
func NewIPRate(rate float64, burst int) *IPRate {
	return &IPRate{rate: rate, burst: burst, buckets: make(map[string]*Bucket)}
}

// Allow takes one token from the bucket of ip.
func (r *IPRate) Allow(ip string, now time.Time) bool {
	ok, _ := r.AllowAt(ip, now)
	return ok
}

// AllowAt is Allow that also says, when refused, how long until the key gets
// a token back (for Retry-After). The key is an IP or, for per-account
// limits, an account id or e-mail.
func (r *IPRate) AllowAt(key string, now time.Time) (bool, time.Duration) {
	if r == nil || r.rate <= 0 {
		return true, 0
	}
	r.mu.Lock()
	defer r.mu.Unlock()

	if now.Sub(r.lastSweep) > time.Minute {
		for k, b := range r.buckets {
			// Forget a bucket only once it has refilled completely: for slow
			// limits (10 per hour) that takes longer than idleBucketTTL, and
			// forgetting it earlier would hand out a fresh burst.
			ttl := idleBucketTTL
			if full := b.fullAfter(); full > ttl {
				ttl = full
			}
			if now.Sub(b.last) > ttl {
				delete(r.buckets, k)
			}
		}
		r.lastSweep = now
	}

	b := r.buckets[key]
	if b == nil {
		b = NewBucket(r.rate, r.burst)
		r.buckets[key] = b
	}
	if b.Allow(now) {
		return true, 0
	}
	return false, b.wait()
}

// TooManyRequests answers a plain-text 429 with Retry-After (for the
// WebSocket handshakes and /ice-servers; the REST API answers JSON).
func TooManyRequests(w http.ResponseWriter, wait time.Duration, message string) {
	w.Header().Set("Retry-After", strconv.Itoa(RetryAfterSeconds(wait)))
	http.Error(w, message, http.StatusTooManyRequests)
}

// RetryAfterSeconds rounds a wait up to whole seconds, at least 1, for the
// Retry-After header.
func RetryAfterSeconds(d time.Duration) int {
	s := int(math.Ceil(d.Seconds()))
	if s < 1 {
		return 1
	}
	return s
}

// Refund gives back a token that Allow took from ip. It makes "count only
// failures" atomic: take a token before the attempt (so concurrent attempts
// cannot all slip through), refund it when the attempt did not fail.
func (r *IPRate) Refund(ip string) {
	if r == nil || r.rate <= 0 {
		return
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if b := r.buckets[ip]; b != nil {
		b.Refund()
	}
}

// Conns counts open connections, in total and per client IP. It is safe for
// concurrent use. A limit of 0 means unlimited.
type Conns struct {
	mu       sync.Mutex
	maxTotal int
	maxPerIP int
	total    int
	perIP    map[string]int
}

// NewConns returns a counter with the given limits (0 = unlimited).
func NewConns(maxTotal, maxPerIP int) *Conns {
	return &Conns{maxTotal: maxTotal, maxPerIP: maxPerIP, perIP: make(map[string]int)}
}

// Acquire reserves a connection slot for ip. It returns false, reserving
// nothing, when a limit is reached. Every true result needs one Release.
func (c *Conns) Acquire(ip string) bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.maxTotal > 0 && c.total >= c.maxTotal {
		return false
	}
	if c.maxPerIP > 0 && c.perIP[ip] >= c.maxPerIP {
		return false
	}
	c.total++
	c.perIP[ip]++
	return true
}

// Release frees a slot reserved by Acquire.
func (c *Conns) Release(ip string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if n := c.perIP[ip]; n <= 1 {
		delete(c.perIP, ip)
	} else {
		c.perIP[ip] = n - 1
	}
	if c.total > 0 {
		c.total--
	}
}

// Open returns the number of open connections.
func (c *Conns) Open() int {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.total
}

// ClientIP returns the IP of the caller.
//
// With trustProxy, it uses the last X-Forwarded-For entry, which is the one
// appended by our own reverse proxy (entries before it come from the client
// and can be forged). Enable trustProxy only when the server is reachable
// exclusively through that proxy; otherwise anyone could pick their own IP and
// dodge the per-IP limits.
func ClientIP(r *http.Request, trustProxy bool) string {
	if trustProxy {
		if values := r.Header.Values("X-Forwarded-For"); len(values) > 0 {
			parts := strings.Split(values[len(values)-1], ",")
			if ip := strings.TrimSpace(parts[len(parts)-1]); net.ParseIP(ip) != nil {
				return ip
			}
		}
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

const maxUserAgentKeyBytes = 256

// ClientIPUserAgentKey returns a rate-limit key combining the caller's IP and
// User-Agent header, bounding User-Agent length to avoid unbounded map keys.
func ClientIPUserAgentKey(r *http.Request, trustProxy bool) string {
	ua := r.UserAgent()
	if len(ua) > maxUserAgentKeyBytes {
		ua = ua[:maxUserAgentKeyBytes]
	}
	return ClientIP(r, trustProxy) + "|" + ua
}
