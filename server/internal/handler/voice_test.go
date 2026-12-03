// server/internal/handler/voice_test.go
//
// Voice rooms of servers, with accounts on: only members of the channel's
// server get in (T25), and a join on /ws becomes a voice_state on presence
// for the server's members (T10).
package handler

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"

	"velt/server/internal/auth"
	"velt/server/internal/hub"
	"velt/server/internal/models"
	"velt/server/internal/presence"
)

// fakeVoiceChannels: channels maps voice room -> server, members maps
// server -> account ids. Room "boom" fails like a database error.
type fakeVoiceChannels struct {
	channels map[string]string
	members  map[string]map[string]bool
}

func (f fakeVoiceChannels) VoiceChannelAccess(_ context.Context, channelID, userID string) (string, bool, bool, error) {
	if channelID == "boom" {
		return "", false, false, errors.New("db down")
	}
	serverID, ok := f.channels[channelID]
	if !ok {
		return "", false, false, nil
	}
	return serverID, true, f.members[serverID][userID], nil
}

// Two servers: srv (voz, voz2) with ana and beto; outro (alheia) with eva only.
func newVoiceServer(t *testing.T) (*httptest.Server, *presence.Hub, *hub.Hub, *auth.Tokens) {
	t.Helper()
	tokens := auth.NewTokens(authTestSecret, time.Hour)
	p := presence.New()
	h := hub.New(hub.WithRoomObserver(VoiceStateObserver(p)))
	voice := fakeVoiceChannels{
		channels: map[string]string{"voz": "srv", "voz2": "srv", "alheia": "outro"},
		members: map[string]map[string]bool{
			"srv":   {"acct-ana": true, "acct-beto": true},
			"outro": {"acct-eva": true},
		},
	}
	mux := http.NewServeMux()
	mux.Handle("/ws", NewWebSocket(h, nil, WithTokens(tokens), WithVoiceChannels(voice)))
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	return srv, p, h, tokens
}

// dialAs connects to room as the account and returns the connection, or the
// HTTP status of a refused upgrade.
func dialAs(t *testing.T, srv *httptest.Server, tokens *auth.Tokens, room, id, name string) (*websocket.Conn, int) {
	t.Helper()
	return dialStatus(t, srv, authQuery(room, mustIssue(t, tokens, id, name), url.Values{}), nil)
}

// watch opens a presence "connection" (no socket: the client's Send is read
// directly) subscribed to the server.
func watch(p *presence.Hub, serverID string) *presence.Client {
	c := presence.NewClient("watcher", "watcher", nil)
	p.Register(c)
	p.Subscribe(c, serverID, "member")
	return c
}

// nextVoice waits for the next voice_state on c, skipping member_update.
func nextVoice(t *testing.T, c *presence.Client) *presence.VoiceEvent {
	t.Helper()
	deadline := time.After(2 * time.Second)
	for {
		select {
		case data := <-c.Send:
			var e presence.VoiceEvent
			if err := json.Unmarshal(data, &e); err != nil {
				t.Fatalf("bad json: %v", err)
			}
			if e.Type == presence.VoiceEventType {
				return &e
			}
		case <-deadline:
			return nil
		}
	}
}

// noVoice fails if a voice_state arrives within a short wait.
func noVoice(t *testing.T, c *presence.Client) {
	t.Helper()
	deadline := time.After(200 * time.Millisecond)
	for {
		select {
		case data := <-c.Send:
			var e presence.VoiceEvent
			_ = json.Unmarshal(data, &e)
			if e.Type == presence.VoiceEventType {
				t.Fatalf("unexpected voice_state: %+v", e)
			}
		case <-deadline:
			return
		}
	}
}

func TestMemberJoinAndLeaveBecomeVoiceState(t *testing.T) {
	srv, p, _, tokens := newVoiceServer(t)
	w := watch(p, "srv")

	a, status := dialAs(t, srv, tokens, "voz", "acct-ana", "ana")
	if status != 0 {
		t.Fatalf("member refused with %d", status)
	}
	e := nextVoice(t, w)
	if e == nil || e.ServerID != "srv" || e.ChannelID != "voz" || len(e.Participants) != 1 ||
		e.Participants[0].UserID != "acct-ana" || e.Participants[0].Username != "ana" {
		t.Fatalf("join: got %+v", e)
	}

	a.Close()
	e = nextVoice(t, w)
	if e == nil || e.ChannelID != "voz" || len(e.Participants) != 0 {
		t.Fatalf("leave: got %+v", e)
	}
}

// Security (T25): an account that is not a member of the channel's server is
// refused before the upgrade, is never seated and never shows in voice_state.
func TestNonMemberCannotEnterAVoiceChannel(t *testing.T) {
	srv, p, h, tokens := newVoiceServer(t)
	w := watch(p, "srv")
	member, _ := dialAs(t, srv, tokens, "voz", "acct-ana", "ana")
	nextVoice(t, w)

	c, status := dialAs(t, srv, tokens, "voz", "acct-eva", "eva")
	if c != nil || status != http.StatusNotFound {
		t.Fatalf("non-member: want HTTP 404 before the upgrade, got conn=%v status=%d", c != nil, status)
	}
	if _, clients := h.Stats(); clients != 1 {
		t.Fatalf("non-member was seated: clients=%d", clients)
	}
	noVoice(t, w)
	_ = member.SetReadDeadline(time.Now().Add(200 * time.Millisecond))
	if _, data, err := member.ReadMessage(); err == nil {
		t.Fatalf("the room heard about the refused join: %s", data)
	}
	if got := p.VoiceParticipants("srv", "voz"); len(got) != 1 {
		t.Fatalf("occupancy = %+v", got)
	}
}

// A failed membership check never lets the entry through: 503, temporary.
func TestFailedMembershipCheckRefusesTemporarily(t *testing.T) {
	srv, _, h, tokens := newVoiceServer(t)
	if c, status := dialAs(t, srv, tokens, "boom", "acct-ana", "ana"); c != nil || status != http.StatusServiceUnavailable {
		t.Fatalf("lookup failure: want 503, got conn=%v status=%d", c != nil, status)
	}
	if _, clients := h.Stats(); clients != 0 {
		t.Fatalf("clients = %d", clients)
	}
}

func TestSnapshotForALateWatcher(t *testing.T) {
	srv, p, _, tokens := newVoiceServer(t)
	dialAs(t, srv, tokens, "voz", "acct-ana", "ana")
	dialAs(t, srv, tokens, "voz", "acct-beto", "beto")
	waitFor(t, func() bool { return len(p.VoiceParticipants("srv", "voz")) == 2 })

	w := watch(p, "srv")
	e := nextVoice(t, w)
	if e == nil || !e.Snapshot || len(e.Participants) != 2 {
		t.Fatalf("snapshot: got %+v", e)
	}
}

func TestChannelSwitchUpdatesBothRooms(t *testing.T) {
	srv, p, _, tokens := newVoiceServer(t)
	w := watch(p, "srv")
	a, _ := dialAs(t, srv, tokens, "voz", "acct-ana", "ana")
	nextVoice(t, w)

	sendSwitch(t, a, `{"to":"voz2"}`)
	first, second := nextVoice(t, w), nextVoice(t, w)
	if first == nil || first.ChannelID != "voz" || len(first.Participants) != 0 {
		t.Fatalf("old room: got %+v", first)
	}
	if second == nil || second.ChannelID != "voz2" || len(second.Participants) != 1 {
		t.Fatalf("new room: got %+v", second)
	}
}

// Security (T25): switching into a channel of a server the account does not
// belong to closes with 4004 (like a wrong password) and changes nothing.
func TestChannelSwitchToAnotherServersChannelIsRefused(t *testing.T) {
	srv, p, h, tokens := newVoiceServer(t)
	other := watch(p, "outro")
	a, _ := dialAs(t, srv, tokens, "voz", "acct-ana", "ana")

	sendSwitch(t, a, `{"to":"alheia"}`)
	expectCloseEventually(t, a, models.CloseWrongPassword)
	noVoice(t, other)
	waitFor(t, func() bool { _, clients := h.Stats(); return clients == 0 })
	if got := p.VoiceParticipants("outro", "alheia"); len(got) != 0 {
		t.Fatalf("non-member shows in the other server: %+v", got)
	}
}

// Rooms that are not voice channels stay open (no check, no voice_state).
func TestRoomsThatAreNotVoiceChannelsStillWork(t *testing.T) {
	srv, p, _, tokens := newVoiceServer(t)
	w := watch(p, "srv")
	dialAs(t, srv, tokens, "sala-solta", "acct-ana", "ana")
	b, status := dialAs(t, srv, tokens, "sala-solta", "acct-eva", "eva")
	if status != 0 {
		t.Fatalf("free room refused with %d", status)
	}
	if m := readMsg(t, b); m.Type != "user-joined" || !strings.HasPrefix(m.Sender, "acct-ana") {
		t.Fatalf("call did not work: %+v", m)
	}
	noVoice(t, w)
}

// Anonymous mode (no accounts, no database) is unchanged: nothing is checked.
func TestAnonymousModeSkipsTheCheck(t *testing.T) {
	voice := fakeVoiceChannels{channels: map[string]string{"voz": "srv"}}
	mux := http.NewServeMux()
	mux.Handle("/ws", NewWebSocket(hub.New(), nil, WithVoiceChannels(voice)))
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	if _, status := dialStatus(t, srv, q("voz", "anon"), nil); status != 0 {
		t.Fatalf("anonymous join refused with %d", status)
	}
}

func waitFor(t *testing.T, cond func() bool) {
	t.Helper()
	deadline := time.Now().Add(2 * time.Second)
	for !cond() {
		if time.Now().After(deadline) {
			t.Fatal("condition not met in time")
		}
		time.Sleep(5 * time.Millisecond)
	}
}
