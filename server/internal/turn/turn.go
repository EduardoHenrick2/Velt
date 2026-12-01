// server/internal/turn/turn.go
//
// Package turn issues short-lived TURN credentials so that no long-term TURN
// password ever ships inside the client.
//
// It implements the "TURN REST API" scheme used by coturn's use-auth-secret
// (static-auth-secret): the username is "<unix expiry>:<label>" and the
// password is base64(HMAC-SHA1(secret, username)). coturn recomputes the HMAC
// with the same secret and rejects usernames whose expiry has passed. The
// secret is shared only between this server and the TURN server.
package turn

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha1"
	"encoding/base64"
	"encoding/hex"
	"strconv"
	"time"
)

// Config describes the ICE servers handed to clients.
type Config struct {
	// STUNURLs are public STUN servers, e.g. "stun:stun.l.google.com:19302".
	STUNURLs []string
	// TURNURLs are the TURN endpoints, e.g. "turn:turn.example.com:3478?transport=udp".
	TURNURLs []string
	// Secret is coturn's static-auth-secret. Empty disables TURN.
	Secret string
	// TTL is how long each issued credential stays valid.
	TTL time.Duration
}

// Enabled reports whether TURN credentials are issued.
func (c Config) Enabled() bool {
	return len(c.TURNURLs) > 0 && c.Secret != ""
}

// ICEServer mirrors the browser's RTCIceServer.
type ICEServer struct {
	URLs       []string `json:"urls"`
	Username   string   `json:"username,omitempty"`
	Credential string   `json:"credential,omitempty"`
}

// Response is the JSON body of GET /ice-servers (protocol.md).
type Response struct {
	ICEServers []ICEServer `json:"iceServers"`
	// TTL is the credential lifetime in seconds; 0 when no TURN is configured.
	TTL int64 `json:"ttl"`
}

// Credentials returns a TURN username/password valid until expiry.
func Credentials(secret, label string, expiry time.Time) (username, password string) {
	username = strconv.FormatInt(expiry.Unix(), 10) + ":" + label
	mac := hmac.New(sha1.New, []byte(secret))
	mac.Write([]byte(username))
	password = base64.StdEncoding.EncodeToString(mac.Sum(nil))
	return username, password
}

// Build returns the ICE servers for one client at time now. Every call gets
// its own random label, so credentials cannot be linked to a user.
func (c Config) Build(now time.Time) Response {
	resp := Response{ICEServers: []ICEServer{}}
	if len(c.STUNURLs) > 0 {
		resp.ICEServers = append(resp.ICEServers, ICEServer{URLs: c.STUNURLs})
	}
	if c.Enabled() {
		username, password := Credentials(c.Secret, randomLabel(), now.Add(c.TTL))
		resp.ICEServers = append(resp.ICEServers, ICEServer{
			URLs:       c.TURNURLs,
			Username:   username,
			Credential: password,
		})
		resp.TTL = int64(c.TTL / time.Second)
	}
	return resp
}

func randomLabel() string {
	var b [8]byte
	if _, err := rand.Read(b[:]); err != nil {
		// crypto/rand does not fail on supported platforms. A fixed label still
		// yields a valid credential; it is only less private.
		return "velt"
	}
	return "velt-" + hex.EncodeToString(b[:])
}
