// server/internal/api/server_crud_test.go
//
// Integration tests of PATCH and DELETE /api/servers/{id} (T11). Same setup as
// api_test.go: they need VELT_TEST_DATABASE_URL.
package api

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"velt/server/internal/models"
	"velt/server/internal/presence"
)

// fakeVoice records which servers had their calls ended.
type fakeVoice struct{ closed []string }

func (f *fakeVoice) CloseScope(serverID string) int {
	f.closed = append(f.closed, serverID)
	return 0
}

// joinAs makes the account a member of the server with the given role.
func (e *testEnv) joinAs(t *testing.T, serverID, userID, role string) {
	t.Helper()
	m := models.ServerMember{ServerID: serverID, UserID: userID, Role: role}
	if err := e.db.Create(&m).Error; err != nil {
		t.Fatal(err)
	}
}

func TestUpdateServer(t *testing.T) {
	e := newEnv(t, nil, nil)
	owner, serverID := e.ownerWithServer(t)
	admin, adminID := e.register(t, "adm_"+randomSuffix())
	member, memberID := e.register(t, "mem_"+randomSuffix())
	outsider, _ := e.register(t, "fora_"+randomSuffix())
	e.joinAs(t, serverID, adminID, models.RoleAdmin)
	e.joinAs(t, serverID, memberID, models.RoleMember)

	watcher := presence.NewClient(memberID, "mem", nil)
	e.presence.Register(watcher)
	e.presence.Subscribe(watcher, serverID, models.RoleMember)

	path := "/api/servers/" + serverID
	if status, _ := e.do(t, "PATCH", path, "", map[string]string{"name": "x"}); status != http.StatusUnauthorized {
		t.Fatalf("no token: %d", status)
	}
	for who, token := range map[string]string{"admin": admin, "member": member} {
		if status, out := e.do(t, "PATCH", path, token, map[string]string{"name": "x"}); status != http.StatusForbidden ||
			out["error"] != "só o dono pode alterar o servidor" {
			t.Errorf("%s: %d %v", who, status, out)
		}
	}
	if status, _ := e.do(t, "PATCH", path, outsider, map[string]string{"name": "x"}); status != http.StatusNotFound {
		t.Fatalf("outsider: %d", status)
	}
	for _, id := range []string{"not-a-uuid", "00000000-0000-0000-0000-000000000000"} {
		if status, _ := e.do(t, "PATCH", "/api/servers/"+id, owner, map[string]string{"name": "x"}); status != http.StatusNotFound {
			t.Errorf("id %q: %d", id, status)
		}
	}
	for _, bad := range []string{"", "   ", strings.Repeat("x", 65)} {
		if status, _ := e.do(t, "PATCH", path, owner, map[string]string{"name": bad}); status != http.StatusBadRequest {
			t.Errorf("name %q: %d", bad, status)
		}
	}

	status, out := e.do(t, "PATCH", path, owner, map[string]string{"name": "  Novo Nome  "})
	if status != http.StatusOK {
		t.Fatalf("rename: %d %v", status, out)
	}
	server := out["server"].(map[string]any)
	if server["name"] != "Novo Nome" || server["role"] != "owner" || server["id"] != serverID {
		t.Fatalf("unexpected server: %v", server)
	}

	// The online members hear about it.
	var saw bool
	for !saw {
		select {
		case data := <-watcher.Send:
			var ev presence.ServerEvent
			_ = json.Unmarshal(data, &ev)
			saw = ev.Type == presence.ServerEventType && ev.Action == presence.ServerUpdated && ev.Name == "Novo Nome"
		default:
			t.Fatal("member did not get server_update")
		}
	}
}

func TestDeleteServer(t *testing.T) {
	voice := &fakeVoice{}
	e := newEnvWith(t, func(o *Options) { o.Voice = voice })
	owner, serverID := e.ownerWithServer(t)
	member, memberID := e.register(t, "mem_"+randomSuffix())
	e.joinAs(t, serverID, memberID, models.RoleMember)
	e.newInvite(t, owner, serverID, nil)

	var channels []models.Channel
	if err := e.db.Where("server_id = ?", serverID).Find(&channels).Error; err != nil || len(channels) != 2 {
		t.Fatalf("channels: %v %v", channels, err)
	}
	var textID string
	for _, c := range channels {
		if c.Type == models.ChannelText {
			textID = c.ID
		}
	}
	if status, _ := e.do(t, "POST", "/api/channels/"+textID+"/messages", member, map[string]string{"content": "oi"}); status != http.StatusCreated {
		t.Fatalf("post message: %d", status)
	}

	path := "/api/servers/" + serverID
	if status, out := e.do(t, "DELETE", path, member, nil); status != http.StatusForbidden ||
		out["error"] != "só o dono pode excluir o servidor" {
		t.Fatalf("member delete: %d %v", status, out)
	}
	if status, _ := e.do(t, "DELETE", path, owner, nil); status != http.StatusNoContent {
		t.Fatalf("owner delete: %d", status)
	}

	// Everything hanging on the server is gone (ON DELETE CASCADE).
	for _, table := range []string{"servers", "server_members", "channels", "invites"} {
		column := "server_id"
		if table == "servers" {
			column = "id"
		}
		var n int64
		if err := e.db.Table(table).Where(column+" = ?", serverID).Count(&n).Error; err != nil || n != 0 {
			t.Errorf("%s left %d rows (%v)", table, n, err)
		}
	}
	var msgs int64
	if err := e.db.Table("messages").Where("channel_id = ?", textID).Count(&msgs).Error; err != nil || msgs != 0 {
		t.Errorf("messages left: %d (%v)", msgs, err)
	}
	if len(voice.closed) != 1 || voice.closed[0] != serverID {
		t.Fatalf("calls not ended: %v", voice.closed)
	}

	if status, _ := e.do(t, "DELETE", path, owner, nil); status != http.StatusNotFound {
		t.Fatalf("second delete: %d", status)
	}
	if status, out := e.do(t, "GET", "/api/servers", member, nil); status != http.StatusOK || len(out["servers"].([]any)) != 0 {
		t.Fatalf("member still lists the server: %d %v", status, out)
	}
}
