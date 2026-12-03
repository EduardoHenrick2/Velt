// server/internal/handler/voice_test.go
//
// T10 end to end: a join on /ws becomes a voice_state on presence for the
// members of the server that owns the voice channel.
package handler

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"velt/server/internal/hub"
	"velt/server/internal/presence"
)

// fakeVoiceChannels maps room -> server; "boom" fails like a database error.
type fakeVoiceChannels map[string]string

func (f fakeVoiceChannels) VoiceChannelServer(_ context.Context, channelID string) (string, bool, error) {
	if channelID == "boom" {
		return "", false, errors.New("db down")
	}
	serverID, ok := f[channelID]
	return serverID, ok, nil
}

func newVoiceServer(t *testing.T) (*httptest.Server, *presence.Hub) {
	t.Helper()
	p := presence.New()
	h := hub.New(hub.WithRoomObserver(VoiceStateObserver(p)))
	mux := http.NewServeMux()
	mux.Handle("/ws", NewWebSocket(h, nil, WithVoiceChannels(fakeVoiceChannels{"voz": "srv", "voz2": "srv"})))
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	return srv, p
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

func TestJoinAndLeaveBecomeVoiceState(t *testing.T) {
	srv, p := newVoiceServer(t)
	w := watch(p, "srv")

	a := dial(t, srv, q("voz", "a"))
	e := nextVoice(t, w)
	if e == nil || e.ServerID != "srv" || e.ChannelID != "voz" || len(e.Participants) != 1 ||
		e.Participants[0].UserID != "a" || e.Participants[0].Username != "n-a" {
		t.Fatalf("join: got %+v", e)
	}

	a.Close()
	e = nextVoice(t, w)
	if e == nil || e.ChannelID != "voz" || len(e.Participants) != 0 {
		t.Fatalf("leave: got %+v", e)
	}
}

func TestSnapshotForALateWatcher(t *testing.T) {
	srv, p := newVoiceServer(t)
	dial(t, srv, q("voz", "a"))
	dial(t, srv, q("voz", "b"))
	waitFor(t, func() bool { return len(p.VoiceParticipants("srv", "voz")) == 2 })

	w := watch(p, "srv")
	e := nextVoice(t, w)
	if e == nil || !e.Snapshot || len(e.Participants) != 2 {
		t.Fatalf("snapshot: got %+v", e)
	}
}

func TestChannelSwitchUpdatesBothRooms(t *testing.T) {
	srv, p := newVoiceServer(t)
	w := watch(p, "srv")
	a := dial(t, srv, q("voz", "a"))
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

// Occupancy is best effort: a failed lookup or a room that is not a voice
// channel never blocks the call, it only goes without voice_state.
func TestRoomsWithoutAServerStillWork(t *testing.T) {
	srv, p := newVoiceServer(t)
	w := watch(p, "srv")
	for _, room := range []string{"boom", "sala-solta"} {
		a := dial(t, srv, q(room, "a-"+room))
		b := dial(t, srv, q(room, "b-"+room))
		if m := readMsg(t, b); m.Type != "user-joined" || !strings.HasPrefix(m.Sender, "a-") {
			t.Fatalf("%s: call did not work: %+v", room, m)
		}
		a.Close()
	}
	if e := nextVoice(t, w); e != nil {
		t.Fatalf("unexpected voice_state: %+v", e)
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
