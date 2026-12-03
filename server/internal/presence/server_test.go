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

func TestUpdateProfileReannouncesOncePerServer(t *testing.T) {
	h := New()
	// Two tabs of the same account, both in s1 and s2.
	tab1 := connect(h, "a", map[string]string{"s1": "owner", "s2": "member"})
	tab2 := connect(h, "a", map[string]string{"s1": "owner", "s2": "member"})
	watcher := connect(h, "w", map[string]string{"s1": "member"})
	for recvRaw(tab1) != nil {
	}
	for recvRaw(tab2) != nil {
	}
	for recvRaw(watcher) != nil {
	}

	url := "/api/users/a/avatar?v=1"
	h.UpdateProfile("a", &url)
	e := recv(t, watcher)
	if e == nil || e.UserID != "a" || e.Status != StatusOnline || e.AvatarURL == nil || *e.AvatarURL != url {
		t.Fatalf("watcher: %+v", e)
	}
	if extra := recv(t, watcher); extra != nil {
		t.Fatalf("announced twice in s1: %+v", extra)
	}
	// Later events about the account carry the new photo too.
	h.Unregister(tab1)
	h.Unregister(tab2)
	if e := recv(t, watcher); e == nil || e.Status != StatusOffline || e.AvatarURL == nil || *e.AvatarURL != url {
		t.Fatalf("offline event: %+v", e)
	}
	h.UpdateProfile("nobody", &url) // no connection: nothing happens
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
