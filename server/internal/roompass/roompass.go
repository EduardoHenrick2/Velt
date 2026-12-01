// server/internal/roompass/roompass.go
//
// Package roompass protects room passwords (protocol.md, "Senha da sala").
//
// A room keeps only a Digest: a random salt and PBKDF2-HMAC-SHA256 of the
// password (NIST SP 800-132; OWASP recommends 600,000 iterations for SHA-256).
// The password itself is never stored or logged. The digest lives in memory
// and disappears with the room.
//
// PBKDF2 is implemented here on top of crypto/hmac because the module targets
// Go 1.22 (crypto/pbkdf2 is in the standard library only from Go 1.24) and a
// new dependency would need a go.sum update. The tests check it against the
// RFC 7914 vectors.
//
// Hashing is deliberately slow, so the Hasher bounds how many derivations run
// at once: a flood of joins to protected rooms cannot take every CPU.
package roompass

import (
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"errors"
	"runtime"
)

const (
	// DefaultIterations follows the OWASP recommendation for PBKDF2-HMAC-SHA256.
	DefaultIterations = 600_000
	saltSize          = 16
	keySize           = 32
)

// ErrBusy means every hashing slot stayed taken until ctx ended.
var ErrBusy = errors.New("roompass: hashing capacity exhausted")

// Digest is the stored form of a room password. It is immutable: rooms share
// pointers to it, and the hub compares pointers to detect a recreated room.
type Digest struct {
	salt       []byte
	key        []byte
	iterations int
}

// Hasher derives and checks digests with a bounded number of concurrent
// derivations. It is safe for concurrent use.
type Hasher struct {
	iterations int
	slots      chan struct{}
}

// NewHasher returns a hasher. iterations <= 0 uses DefaultIterations;
// concurrency <= 0 uses half the CPUs (at least one).
func NewHasher(iterations, concurrency int) *Hasher {
	if iterations <= 0 {
		iterations = DefaultIterations
	}
	if concurrency <= 0 {
		concurrency = runtime.NumCPU() / 2
		if concurrency < 1 {
			concurrency = 1
		}
	}
	return &Hasher{iterations: iterations, slots: make(chan struct{}, concurrency)}
}

// Hash creates a digest of password with a fresh random salt.
func (h *Hasher) Hash(ctx context.Context, password string) (*Digest, error) {
	salt := make([]byte, saltSize)
	if _, err := rand.Read(salt); err != nil {
		return nil, err
	}
	if err := h.acquire(ctx); err != nil {
		return nil, err
	}
	defer h.release()
	return &Digest{
		salt:       salt,
		key:        pbkdf2SHA256([]byte(password), salt, h.iterations, keySize),
		iterations: h.iterations,
	}, nil
}

// Verify reports whether password matches d, comparing in constant time. It
// uses the iteration count stored in d, not the hasher's.
func (h *Hasher) Verify(ctx context.Context, d *Digest, password string) (bool, error) {
	if d == nil {
		return false, errors.New("roompass: nil digest")
	}
	if err := h.acquire(ctx); err != nil {
		return false, err
	}
	defer h.release()
	got := pbkdf2SHA256([]byte(password), d.salt, d.iterations, len(d.key))
	return subtle.ConstantTimeCompare(got, d.key) == 1, nil
}

func (h *Hasher) acquire(ctx context.Context) error {
	// Checked first: select picks at random when both cases are ready.
	if ctx.Err() != nil {
		return ErrBusy
	}
	select {
	case h.slots <- struct{}{}:
		return nil
	case <-ctx.Done():
		return ErrBusy
	}
}

func (h *Hasher) release() { <-h.slots }

// pbkdf2SHA256 is PBKDF2 (RFC 8018, section 5.2) with HMAC-SHA256 as the PRF.
func pbkdf2SHA256(password, salt []byte, iterations, keyLen int) []byte {
	prf := hmac.New(sha256.New, password)
	hashLen := prf.Size()
	blocks := (keyLen + hashLen - 1) / hashLen

	dk := make([]byte, 0, blocks*hashLen)
	u := make([]byte, hashLen)
	var counter [4]byte
	for block := 1; block <= blocks; block++ {
		// U1 = PRF(password, salt || INT(block))
		counter[0] = byte(block >> 24)
		counter[1] = byte(block >> 16)
		counter[2] = byte(block >> 8)
		counter[3] = byte(block)
		prf.Reset()
		prf.Write(salt)
		prf.Write(counter[:])
		dk = prf.Sum(dk)
		t := dk[len(dk)-hashLen:]
		copy(u, t)

		// T = U1 xor U2 xor ... xor Uc, with Un = PRF(password, Un-1)
		for n := 2; n <= iterations; n++ {
			prf.Reset()
			prf.Write(u)
			u = prf.Sum(u[:0])
			for i := range u {
				t[i] ^= u[i]
			}
		}
	}
	return dk[:keyLen]
}
