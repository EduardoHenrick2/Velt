// server/internal/auth/password.go
package auth

import (
	"errors"
	"sync"

	"golang.org/x/crypto/bcrypt"
)

// MinPasswordLength and MaxPasswordBytes bound account passwords. bcrypt
// ignores everything past 72 bytes (and x/crypto rejects longer input), so a
// longer password would be silently weaker than the user thinks.
const (
	MinPasswordLength = 8
	MaxPasswordBytes  = 72
)

// ErrPasswordLength is returned for a password outside the allowed size.
var ErrPasswordLength = errors.New("password length out of range")

// bcryptCost is the work factor. 12 is about 250 ms on a modern core: slow for
// an attacker, acceptable for a login. Tests lower it through SetBcryptCost.
var bcryptCost = 12

// SetBcryptCost changes the work factor. Only tests should call it.
func SetBcryptCost(cost int) { bcryptCost = cost }

// HashPassword returns the bcrypt hash of password.
func HashPassword(password string) (string, error) {
	if len(password) < MinPasswordLength || len(password) > MaxPasswordBytes {
		return "", ErrPasswordLength
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(password), bcryptCost)
	if err != nil {
		return "", err
	}
	return string(hash), nil
}

// CheckPassword reports whether password matches the bcrypt hash.
func CheckPassword(hash, password string) bool {
	return bcrypt.CompareHashAndPassword([]byte(hash), []byte(password)) == nil
}

var (
	dummyOnce sync.Once
	dummyHash string
)

// BurnPasswordCheck spends the same time as a real CheckPassword. Login calls it
// when the account does not exist, so the response time does not reveal which
// e-mails are registered.
func BurnPasswordCheck(password string) {
	dummyOnce.Do(func() {
		h, err := bcrypt.GenerateFromPassword([]byte("velt-timing-equalizer"), bcryptCost)
		if err == nil {
			dummyHash = string(h)
		}
	})
	if dummyHash != "" {
		_ = bcrypt.CompareHashAndPassword([]byte(dummyHash), []byte(password))
	}
}
