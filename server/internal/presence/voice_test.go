// server/internal/presence/voice_test.go
//
// T10: voice_state (protocol.md): full participant lists per voice channel,
// pushed to the members of the owning server, with a snapshot on subscribe.
package presence

import (
	"encoding/json"
	"strings"
	"testing"
)

// recvRaw returns the next queued message, or nil if there is none.
func recvRaw(c *Client) []byte {
	select {
	case data := <-c.Send:
		return data
	default:
		return nil
	}
}

func recvVoice(t *testing.T, c *Client) *VoiceEvent {
	t.Helper()
	for {
		data := recvRaw(c)
		if data == nil {
			return nil
		}
		var probe struct{ Type string }
		if err := json.Unmarshal(data, &probe); err != nil {
			t.Fatalf("bad json: %v", err)
		}
		if probe.Type != VoiceEventType {
			continue // member_update: not what this test looks at
		}
		var e VoiceEvent
		if err := json.Unmarshal(data, &e); err != nil {
			t.Fatalf("bad json: %v", err)
		}
		return &e
	}
}

func userIDs(ps []VoiceParticipant) string {
	ids := make([]string, len(ps))
	for i, p := range ps {
		ids[i] = p.UserID
	}
	return strings.Join(ids, ",")
}

func TestVoiceStateGoesToTheServerMembersOnly(t *testing.T) {
	h := New()
	a := connect(h, "a", map[string]string{"s1": "owner"})
	other := connect(h, "z", map[string]string{"s2": "owner"})

	h.SetVoiceRoom("s1", "voz", []VoiceParticipant{{UserID: "b", Username: "beto"}, {UserID: "a", Username: "ana"}})
	e := recvVoice(t, a)
	if e == nil || e.ServerID != "s1" || e.ChannelID != "voz" || userIDs(e.Participants) != "a,b" || e.Snapshot {
		t.Fatalf("a: want live s1/voz [a,b], got %+v", e)
	}
	if e := recvVoice(t, other); e != nil {
		t.Fatalf("member of another server got %+v", e)
	}
	if got := userIDs(h.VoiceParticipants("s1", "voz")); got != "a,b" {
		t.Fatalf("state = %s", got)
	}
}

func TestEmptyRoomIsSentAsEmptyListAndForgotten(t *testing.T) {
	h := New()
	a := connect(h, "a", map[string]string{"s1": "owner"})
	h.SetVoiceRoom("s1", "voz", []VoiceParticipant{{UserID: "a"}})
	recvVoice(t, a)

	h.SetVoiceRoom("s1", "voz", nil)
	data := recvRaw(a)
	if !strings.Contains(string(data), `"participants":[]`) {
		t.Fatalf("empty room must be an empty JSON list, got %s", data)
	}
	if len(h.voice) != 0 {
		t.Fatalf("empty rooms must not be kept: %+v", h.voice)
	}
	// A later subscriber gets no snapshot for it.
	b := connect(h, "b", map[string]string{"s1": "member"})
	if e := recvVoice(t, b); e != nil {
		t.Fatalf("snapshot of an empty room: %+v", e)
	}
}

func TestSubscribeSendsASnapshotOfOccupiedRooms(t *testing.T) {
	h := New()
	h.SetVoiceRoom("s1", "v2", []VoiceParticipant{{UserID: "c"}})
	h.SetVoiceRoom("s1", "v1", []VoiceParticipant{{UserID: "a"}, {UserID: "b"}})
	h.SetVoiceRoom("s2", "x", []VoiceParticipant{{UserID: "d"}})

	c := connect(h, "late", map[string]string{"s1": "member"})
	first, second := recvVoice(t, c), recvVoice(t, c)
	if first == nil || second == nil || !first.Snapshot || !second.Snapshot {
		t.Fatalf("want two snapshot events, got %+v %+v", first, second)
	}
	if first.ChannelID != "v1" || userIDs(first.Participants) != "a,b" || second.ChannelID != "v2" {
		t.Fatalf("snapshot order/content: %+v %+v", first, second)
	}
	if e := recvVoice(t, c); e != nil {
		t.Fatalf("snapshot leaked another server: %+v", e)
	}

	// Live events after the snapshot carry no snapshot flag.
	h.SetVoiceRoom("s1", "v2", nil)
	if e := recvVoice(t, c); e == nil || e.Snapshot || e.ChannelID != "v2" || len(e.Participants) != 0 {
		t.Fatalf("live event: %+v", e)
	}
}

func TestNewMembershipGetsTheSnapshot(t *testing.T) {
	h := New()
	h.SetVoiceRoom("s9", "voz", []VoiceParticipant{{UserID: "x"}})
	a := connect(h, "a", map[string]string{"s1": "owner"})
	if e := recvVoice(t, a); e != nil {
		t.Fatalf("not a member of s9 yet: %+v", e)
	}
	h.AddMembership("a", "s9", "member")
	if e := recvVoice(t, a); e == nil || !e.Snapshot || e.ServerID != "s9" {
		t.Fatalf("invite accepted: want s9 snapshot, got %+v", e)
	}
}

func TestVoiceStateKeepsTheListPrivate(t *testing.T) {
	h := New()
	in := []VoiceParticipant{{UserID: "b"}, {UserID: "a"}}
	h.SetVoiceRoom("s1", "voz", in)
	if in[0].UserID != "b" {
		t.Fatal("SetVoiceRoom sorted the caller's slice")
	}
	out := h.VoiceParticipants("s1", "voz")
	out[0].UserID = "mutated"
	if got := userIDs(h.VoiceParticipants("s1", "voz")); got != "a,b" {
		t.Fatalf("VoiceParticipants exposed internal state: %s", got)
	}
}

func TestVoiceStateIgnoresBlankIDs(t *testing.T) {
	h := New()
	h.SetVoiceRoom("", "voz", []VoiceParticipant{{UserID: "a"}})
	h.SetVoiceRoom("s1", "", []VoiceParticipant{{UserID: "a"}})
	if len(h.voice) != 0 {
		t.Fatalf("blank ids stored: %+v", h.voice)
	}
}

func TestUnregisteredClientGetsNoVoiceState(t *testing.T) {
	h := New()
	a := connect(h, "a", map[string]string{"s1": "owner"})
	h.Unregister(a) // closes Send: a send now would panic
	h.SetVoiceRoom("s1", "voz", []VoiceParticipant{{UserID: "b"}})
}

func TestIsUUID(t *testing.T) {
	for s, want := range map[string]bool{
		"1f2e3d4c-5b6a-7980-1f2e-3d4c5b6a7980": true,
		"1F2E3D4C-5B6A-7980-1F2E-3D4C5B6A7980": true,
		"1f2e3d4c05b6a0798001f2e03d4c5b6a7980": false, // no dashes
		"1f2e3d4c-5b6a-7980-1f2e-3d4c5b6a798g": false,
		"sala-qualquer":                        false,
		"":                                     false,
	} {
		if got := isUUID(s); got != want {
			t.Errorf("isUUID(%q) = %t, want %t", s, got, want)
		}
	}
}
