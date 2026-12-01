// server/internal/roompass/roompass_test.go
package roompass

import (
	"bytes"
	"context"
	"encoding/hex"
	"errors"
	"testing"
	"time"
)

// RFC 7914, section 11 (PBKDF2-HMAC-SHA256). The same values come out of
// Node's crypto.pbkdf2Sync, used as an independent reference.
func TestPBKDF2RFC7914Vectors(t *testing.T) {
	cases := []struct {
		password, salt string
		iterations     int
		want           string
	}{
		{"passwd", "salt", 1,
			"55ac046e56e3089fec1691c22544b605f94185216dde0465e68b9d57c20dacbc" +
				"49ca9cccf179b645991664b39d77ef317c71b845b1e30bd509112041d3a19783"},
		{"Password", "NaCl", 80000,
			"4ddcd8f60b98be21830cee5ef22701f9641a4418d04c0414aeff08876b34ab56" +
				"a1d425a1225833549adb841b51c9b3176a272bdebba1d078478f62b397f33c8d"},
	}
	for _, tc := range cases {
		want, _ := hex.DecodeString(tc.want)
		got := pbkdf2SHA256([]byte(tc.password), []byte(tc.salt), tc.iterations, len(want))
		if !bytes.Equal(got, want) {
			t.Errorf("pbkdf2(%q, %q, %d) = %x, want %x", tc.password, tc.salt, tc.iterations, got, want)
		}
	}
}

// Output shorter than one hash block (the size the hub stores), checked
// against Node: crypto.pbkdf2Sync('senha-secreta','0123456789abcdef',2,32,'sha256').
func TestPBKDF2ShortKey(t *testing.T) {
	want, _ := hex.DecodeString("d03a090c235a1bd1c7443104f5a49cd06123fc5bd0c14c3f3285792d7772ee26")
	got := pbkdf2SHA256([]byte("senha-secreta"), []byte("0123456789abcdef"), 2, 32)
	if !bytes.Equal(got, want) {
		t.Fatalf("got %x, want %x", got, want)
	}
}

func TestHashAndVerify(t *testing.T) {
	h := NewHasher(10, 1)
	ctx := context.Background()

	d, err := h.Hash(ctx, "correta")
	if err != nil {
		t.Fatal(err)
	}
	if bytes.Contains(d.key, []byte("correta")) || bytes.Contains(d.salt, []byte("correta")) {
		t.Fatal("digest must not contain the password")
	}
	for _, tc := range []struct {
		password string
		want     bool
	}{
		{"correta", true},
		{"errada", false},
		{"", false},
		{"Correta", false},
		{"correta ", false},
	} {
		ok, err := h.Verify(ctx, d, tc.password)
		if err != nil || ok != tc.want {
			t.Errorf("Verify(%q) = %v, %v; want %v", tc.password, ok, err, tc.want)
		}
	}
}

func TestSaltIsRandom(t *testing.T) {
	h := NewHasher(10, 1)
	a, _ := h.Hash(context.Background(), "mesma")
	b, _ := h.Hash(context.Background(), "mesma")
	if bytes.Equal(a.salt, b.salt) || bytes.Equal(a.key, b.key) {
		t.Fatal("two digests of the same password must differ")
	}
}

func TestVerifyUsesStoredIterations(t *testing.T) {
	d, _ := NewHasher(10, 1).Hash(context.Background(), "x")
	ok, err := NewHasher(20, 1).Verify(context.Background(), d, "x")
	if err != nil || !ok {
		t.Fatalf("a hasher with another iteration count must still verify old digests: %v %v", ok, err)
	}
}

func TestBusyWhenSlotsTaken(t *testing.T) {
	h := NewHasher(10, 1)
	h.slots <- struct{}{} // occupy the only slot
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Millisecond)
	defer cancel()
	if _, err := h.Hash(ctx, "x"); !errors.Is(err, ErrBusy) {
		t.Fatalf("Hash: want ErrBusy, got %v", err)
	}
	if _, err := h.Verify(ctx, &Digest{salt: []byte("s"), key: []byte("k"), iterations: 1}, "x"); !errors.Is(err, ErrBusy) {
		t.Fatalf("Verify: want ErrBusy, got %v", err)
	}
	<-h.slots
	if _, err := h.Hash(context.Background(), "x"); err != nil {
		t.Fatalf("slot released, Hash should work: %v", err)
	}
}
