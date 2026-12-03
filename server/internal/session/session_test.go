// server/internal/session/session_test.go
//
// T33 security rules of the refresh tokens, on the in-memory repo (the same
// Manager code runs on PostgreSQL).
package session

import (
	"context"
	"errors"
	"strings"
	"sync"
	"testing"
	"time"
)

type clock struct {
	mu  sync.Mutex
	now time.Time
}

func (c *clock) Now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.now
}

func (c *clock) Add(d time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.now = c.now.Add(d)
}

func newTestManager() (*Manager, *MemRepo, *clock) {
	repo := NewMemRepo()
	clk := &clock{now: time.Date(2026, 12, 1, 12, 0, 0, 0, time.UTC)}
	return NewManager(repo).WithClock(clk.Now), repo, clk
}

var ctx = context.Background()

func TestRotationGivesANewTokenAndSpendsTheOld(t *testing.T) {
	m, _, _ := newTestManager()
	first, err := m.Start(ctx, "acct")
	if err != nil {
		t.Fatal(err)
	}
	second, err := m.Rotate(ctx, first.Token)
	if err != nil {
		t.Fatal(err)
	}
	if second.Token == first.Token || second.FamilyID != first.FamilyID || second.UserID != "acct" {
		t.Fatalf("rotation: %+v -> %+v", first, second)
	}
	third, err := m.Rotate(ctx, second.Token)
	if err != nil || third.FamilyID != first.FamilyID {
		t.Fatalf("second rotation: %+v %v", third, err)
	}
}

// Reuse of a spent token revokes the whole family, including the newest
// token: no grace window (lead decision).
func TestReuseRevokesTheWholeFamily(t *testing.T) {
	m, _, _ := newTestManager()
	first, _ := m.Start(ctx, "acct")
	second, _ := m.Rotate(ctx, first.Token)

	got, err := m.Rotate(ctx, first.Token) // replay of the spent token
	if !errors.Is(err, ErrReused) {
		t.Fatalf("replay: err = %v, want ErrReused", err)
	}
	if got.FamilyID != first.FamilyID || got.UserID != "acct" || got.Token != "" {
		t.Fatalf("reuse grant = %+v (must carry family and user, never a token)", got)
	}
	if _, err := m.Rotate(ctx, second.Token); !errors.Is(err, ErrInvalid) {
		t.Fatalf("legitimate newest token after reuse: err = %v, want ErrInvalid", err)
	}
	// A second replay is just invalid now.
	if _, err := m.Rotate(ctx, first.Token); !errors.Is(err, ErrInvalid) {
		t.Fatalf("replay after revocation: %v", err)
	}
}

// Two tabs renewing with the same token at once: exactly one wins and the
// other trips reuse detection, which kills the session (no tolerance).
func TestConcurrentRotationsOfTheSameToken(t *testing.T) {
	m, _, _ := newTestManager()
	start, _ := m.Start(ctx, "acct")
	const n = 8
	var wg sync.WaitGroup
	results := make(chan error, n)
	tokens := make(chan string, n)
	for i := 0; i < n; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			g, err := m.Rotate(ctx, start.Token)
			results <- err
			if err == nil {
				tokens <- g.Token
			}
		}()
	}
	wg.Wait()
	close(results)
	close(tokens)
	ok, reused := 0, 0
	for err := range results {
		switch {
		case err == nil:
			ok++
		case errors.Is(err, ErrReused), errors.Is(err, ErrInvalid):
			reused++
		default:
			t.Fatalf("unexpected error: %v", err)
		}
	}
	if ok != 1 || reused != n-1 {
		t.Fatalf("ok=%d refused=%d, want exactly one winner", ok, reused)
	}
	for tok := range tokens {
		if _, err := m.Rotate(ctx, tok); !errors.Is(err, ErrInvalid) {
			t.Fatalf("winner's token must die with the family: %v", err)
		}
	}
}

func TestIdleAndAbsoluteExpiry(t *testing.T) {
	m, _, clk := newTestManager()
	g, _ := m.Start(ctx, "acct")
	clk.Add(IdleTTL)
	if _, err := m.Rotate(ctx, g.Token); !errors.Is(err, ErrInvalid) {
		t.Fatalf("idle-expired token: %v", err)
	}

	m, _, clk = newTestManager()
	login := clk.Now()
	g, _ = m.Start(ctx, "acct")
	// Renew every 6 days: never idle, but the session ends 30 days after login.
	for i := 0; i < 4; i++ {
		clk.Add(6 * 24 * time.Hour)
		var err error
		if g, err = m.Rotate(ctx, g.Token); err != nil {
			t.Fatalf("renewal %d: %v", i+1, err)
		}
	}
	// Day 24 + 7 idle days = day 31, capped at the absolute limit (day 30).
	if want := login.Add(AbsoluteTTL); !g.ExpiresAt.Equal(want) {
		t.Fatalf("expiry %v, want the absolute limit %v", g.ExpiresAt, want)
	}
	// Day 30 + 1 s.
	clk.Add(6*24*time.Hour + time.Second)
	if _, err := m.Rotate(ctx, g.Token); !errors.Is(err, ErrInvalid) {
		t.Fatalf("past the absolute limit: %v", err)
	}
}

func TestRevokeEndsTheSession(t *testing.T) {
	m, _, _ := newTestManager()
	g, _ := m.Start(ctx, "acct")
	fam, ok, err := m.Revoke(ctx, g.Token)
	if err != nil || !ok || fam != g.FamilyID {
		t.Fatalf("revoke: %q %t %v", fam, ok, err)
	}
	if _, err := m.Rotate(ctx, g.Token); !errors.Is(err, ErrInvalid) {
		t.Fatalf("after logout: %v", err)
	}
	if _, ok, _ := m.Revoke(ctx, "nao-existe"); ok {
		t.Fatal("unknown token must not be found")
	}
}

func TestOnlyTheHashIsStored(t *testing.T) {
	m, repo, _ := newTestManager()
	g, _ := m.Start(ctx, "acct")
	for _, rec := range repo.Records() {
		if strings.Contains(rec.TokenHash, g.Token) || rec.TokenHash != Hash(g.Token) || len(rec.TokenHash) != 64 {
			t.Fatalf("stored %+v for token %q", rec, g.Token)
		}
	}
}

func TestTokensAreOpaqueAndUnique(t *testing.T) {
	m, _, _ := newTestManager()
	seen := map[string]bool{}
	for i := 0; i < 50; i++ {
		g, _ := m.Start(ctx, "acct")
		if seen[g.Token] || strings.Count(g.Token, ".") == 2 || len(g.Token) < 40 {
			t.Fatalf("token %q: duplicate or JWT-shaped or short", g.Token)
		}
		seen[g.Token] = true
	}
}

func TestMalformedInputIsInvalid(t *testing.T) {
	m, _, _ := newTestManager()
	for _, raw := range []string{"", strings.Repeat("a", MaxTokenLength+1), "eyJhbGciOiJIUzI1NiJ9.e30.x"} {
		if _, err := m.Rotate(ctx, raw); !errors.Is(err, ErrInvalid) {
			t.Errorf("%.20q: %v", raw, err)
		}
	}
}

// A failed transaction leaves nothing behind (MemRepo rollback mirrors SQL).
func TestFailedTransactionRollsBack(t *testing.T) {
	repo := NewMemRepo()
	boom := errors.New("boom")
	err := repo.InTx(ctx, func(tx Tx) error {
		_ = tx.Insert(Record{ID: "x", TokenHash: "h"})
		return boom
	})
	if !errors.Is(err, boom) || len(repo.Records()) != 0 {
		t.Fatalf("err=%v records=%d", err, len(repo.Records()))
	}
}
