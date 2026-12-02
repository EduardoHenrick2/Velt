// server/internal/turn/turn.go
//
// Package turn issues short-lived TURN credentials so that no long-term TURN
// password ever ships inside the client.
//
// Supported TURN modes:
//  1. Cloudflare Realtime TURN API (CloudflareKeyID + CloudflareAPIToken)
//  2. coturn TURN REST API HMAC-SHA1 (TURNURLs + Secret)
//  3. Static TURN credentials (TURNURLs + Username + Credential, e.g. Metered)
package turn

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha1"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"strconv"
	"time"
)

const defaultCloudflareBaseURL = "https://rtc.live.cloudflare.com"

// Config describes the ICE servers handed to clients.
type Config struct {
	// STUNURLs are public STUN servers, e.g. "stun:stun.l.google.com:19302".
	STUNURLs []string
	// TURNURLs are the TURN endpoints, e.g. "turn:turn.example.com:3478?transport=udp".
	TURNURLs []string
	// Secret is coturn's static-auth-secret.
	Secret string
	// Username and Credential support external TURN providers with static credentials.
	Username   string
	Credential string
	// TTL is how long each issued credential stays valid.
	TTL time.Duration

	// Cloudflare Realtime TURN API (free 1 TB/month tier).
	CloudflareKeyID    string
	CloudflareAPIToken string
	// CloudflareBaseURL overrides the API base URL in tests.
	CloudflareBaseURL string
	// HTTPClient overrides the HTTP client used for Cloudflare requests.
	HTTPClient *http.Client
}

// Enabled reports whether TURN credentials are issued.
func (c Config) Enabled() bool {
	if c.CloudflareKeyID != "" && c.CloudflareAPIToken != "" {
		return true
	}
	if len(c.TURNURLs) > 0 && (c.Secret != "" || (c.Username != "" && c.Credential != "")) {
		return true
	}
	return false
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

// Build returns the ICE servers for one client at time now.
func (c Config) Build(now time.Time) Response {
	return c.BuildContext(context.Background(), now)
}

// BuildContext returns the ICE servers for one client, querying Cloudflare TURN
// if configured and falling back cleanly to STUN/local TURN on transient errors.
func (c Config) BuildContext(ctx context.Context, now time.Time) Response {
	resp := Response{ICEServers: []ICEServer{}}
	if len(c.STUNURLs) > 0 {
		resp.ICEServers = append(resp.ICEServers, ICEServer{URLs: c.STUNURLs})
	}

	if c.CloudflareKeyID != "" && c.CloudflareAPIToken != "" {
		ttlSec := int64(c.TTL / time.Second)
		if ttlSec <= 0 {
			ttlSec = 12 * 3600
		}
		servers, err := c.fetchCloudflareICE(ctx, ttlSec)
		if err != nil {
			log.Printf("turn: cloudflare credentials failed: %v", err)
		} else if len(servers) > 0 {
			resp.ICEServers = append(resp.ICEServers, servers...)
			resp.TTL = ttlSec
			return resp
		}
	}

	if len(c.TURNURLs) > 0 && c.Secret != "" {
		username, password := Credentials(c.Secret, randomLabel(), now.Add(c.TTL))
		resp.ICEServers = append(resp.ICEServers, ICEServer{
			URLs:       c.TURNURLs,
			Username:   username,
			Credential: password,
		})
		resp.TTL = int64(c.TTL / time.Second)
		return resp
	}

	if len(c.TURNURLs) > 0 && c.Username != "" && c.Credential != "" {
		resp.ICEServers = append(resp.ICEServers, ICEServer{
			URLs:       c.TURNURLs,
			Username:   c.Username,
			Credential: c.Credential,
		})
	}
	return resp
}

func (c Config) fetchCloudflareICE(ctx context.Context, ttlSec int64) ([]ICEServer, error) {
	base := c.CloudflareBaseURL
	if base == "" {
		base = defaultCloudflareBaseURL
	}
	endpoint := fmt.Sprintf("%s/v1/turn/keys/%s/credentials/generate-ice-servers", base, c.CloudflareKeyID)

	body, err := json.Marshal(struct {
		TTL int64 `json:"ttl"`
	}{TTL: ttlSec})
	if err != nil {
		return nil, err
	}

	reqCtx, cancel := context.WithTimeout(ctx, 4*time.Second)
	defer cancel()

	req, err := http.NewRequestWithContext(reqCtx, http.MethodPost, endpoint, bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+c.CloudflareAPIToken)
	req.Header.Set("Content-Type", "application/json")

	client := c.HTTPClient
	if client == nil {
		client = &http.Client{Timeout: 4 * time.Second}
	}
	res, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()

	if res.StatusCode < 200 || res.StatusCode >= 300 {
		return nil, fmt.Errorf("HTTP %d", res.StatusCode)
	}

	var raw struct {
		ICEServers json.RawMessage `json:"iceServers"`
	}
	if err := json.NewDecoder(res.Body).Decode(&raw); err != nil {
		return nil, err
	}
	if len(raw.ICEServers) == 0 {
		return nil, fmt.Errorf("empty iceServers")
	}

	// Cloudflare may return either an array or a single iceServer object.
	var list []ICEServer
	if err := json.Unmarshal(raw.ICEServers, &list); err == nil {
		return list, nil
	}
	var single ICEServer
	if err := json.Unmarshal(raw.ICEServers, &single); err == nil && len(single.URLs) > 0 {
		return []ICEServer{single}, nil
	}
	return nil, fmt.Errorf("invalid iceServers format")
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
