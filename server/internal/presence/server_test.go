// server/internal/presence/server_test.go
//
// T11: server_update (protocol.md) when a server is renamed or deleted.
package presence

import (
	"encoding/json"
	"testing"
)

// recvServer returns the next server_update queued for c, skipping other types.
func recvServer(t *testing.T, c *Client) *ServerEvent {
	t.Helper()
	for {
		data := recvRaw(c)
		if data == nil {
			return nil
		}
		var e ServerEvent
		if err := json.Unmarshal(data, &e); err != nil {
			t.Fatalf("bad json: %v", err)
		}
		if e.Type == ServerEventType {
			return &e
		}
	}
}

func TestUpdateServerReachesTheMembersOnly(t *testing.T) {
	h := New()
	a := connect(h, "a", map[string]string{"s1": "owner"})
	b := connect(h, "b", map[string]string{"s1": "member"})
	other := connect(h, "z", map[string]string{"s2": "owner"})

	h.UpdateServer("s1", "Novo nome")
	for _, c := range []*Client{a, b} {
		e := recvServer(t, c)
		if e == nil || e.ServerID != "s1" || e.Action != ServerUpdated || e.Name != "Novo nome" {
			t.Fatalf("%s: got %+v", c.UserID, e)
		}
	}
	if e := recvServer(t, other); e != nil {
		t.Fatalf("other server's member got %+v", e)
	}
}

func TestRemoveServerTellsThenForgets(t *testing.T) {
	h := New()
	a := connect(h, "a", map[string]string{"s1": "owner", "s2": "owner"})
	b := connect(h, "b", map[string]string{"s1": "member"})
	h.SetVoiceRoom("s1", "voz", []VoiceParticipant{{UserID: "a"}})

	h.RemoveServer("s1")
	for _, c := range []*Client{a, b} {
		e := recvServer(t, c)
		if e == nil || e.Action != ServerDeleted || e.ServerID != "s1" || e.Name != "" {
			t.Fatalf("%s: got %+v", c.UserID, e)
		}
	}
	if ids := h.OnlineUserIDs("s1"); len(ids) != 0 {
		t.Fatalf("still online in a deleted server: %v", ids)
	}
	if got := h.VoiceParticipants("s1", "voz"); len(got) != 0 {
		t.Fatalf("voice rooms kept: %v", got)
	}

	// Nothing about s1 reaches anyone anymore.
	h.UpdateServer("s1", "x")
	h.SetVoiceRoom("s1", "voz", []VoiceParticipant{{UserID: "b"}})
	if data := recvRaw(b); data != nil {
		t.Fatalf("b still hears s1: %s", data)
	}

	// Other servers are untouched, and disconnecting later does not announce
	// anyone offline in the deleted server (nor panic).
	if ids := h.OnlineUserIDs("s2"); len(ids) != 1 {
		t.Fatalf("s2 online = %v", ids)
	}
	h.Unregister(b)
	h.Unregister(a)
	if users, conns := h.Stats(); users != 0 || conns != 0 {
		t.Fatalf("stats: %d %d", users, conns)
	}
}
