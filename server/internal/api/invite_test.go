// server/internal/api/invite_test.go
//
// Integration tests of invites and the online member list. Same setup as
// api_test.go: they need VELT_TEST_DATABASE_URL.
package api

import (
	"net/http"
	"regexp"
	"strings"
	"sync"
	"testing"
	"time"

	"velt/server/internal/limit"
	"velt/server/internal/models"
	"velt/server/internal/presence"
)

var codePattern = regexp.MustCompile(`^[A-HJKMNP-Z2-9]{6}$`)

// ownerWithServer registers an owner, creates a server, and returns their token and the server id.
func (e *testEnv) ownerWithServer(t *testing.T) (token, serverID string) {
	t.Helper()
	token, _ = e.register(t, "dono_"+randomSuffix())
	status, out := e.do(t, "POST", "/api/servers", token, map[string]string{"name": "Squad"})
	if status != http.StatusCreated {
		t.Fatalf("create server: %d %v", status, out)
	}
	return token, out["server"].(map[string]any)["id"].(string)
}

func (e *testEnv) newInvite(t *testing.T, token, serverID string, body map[string]any) map[string]any {
	t.Helper()
	status, out := e.do(t, "POST", "/api/servers/"+serverID+"/invite", token, body)
	if status != http.StatusCreated {
		t.Fatalf("create invite: %d %v", status, out)
	}
	return out["invite"].(map[string]any)
}

func TestInviteLifecycle(t *testing.T) {
	e := newEnv(t, nil, nil)
	owner, serverID := e.ownerWithServer(t)
	friend, friendID := e.register(t, "amigo_"+randomSuffix())

	invite := e.newInvite(t, owner, serverID, nil) // empty body = defaults
	code := invite["code"].(string)
	if !codePattern.MatchString(code) {
		t.Fatalf("code %q is not 6 unambiguous alphanumerics", code)
	}
	if invite["url"] != "https://velt.example.com/invite/"+code || invite["maxUses"] != nil || invite["usesCount"].(float64) != 0 {
		t.Fatalf("unexpected invite: %v", invite)
	}
	expires, err := time.Parse(time.RFC3339, invite["expiresAt"].(string))
	if err != nil || time.Until(expires) < 23*time.Hour || time.Until(expires) > 25*time.Hour {
		t.Fatalf("default validity is not 24h: %v (%v)", invite["expiresAt"], err)
	}

	// The preview is public, case-insensitive and changes nothing.
	status, out := e.do(t, "GET", "/api/invites/"+strings.ToLower(code), "", nil)
	server, _ := out["server"].(map[string]any)
	if status != http.StatusOK || server["name"] != "Squad" || server["id"] != serverID {
		t.Fatalf("preview: %d %v", status, out)
	}
	if status, _ = e.do(t, "GET", "/api/servers/"+serverID+"/channels", friend, nil); status != http.StatusNotFound {
		t.Fatalf("preview must not add the friend: status %d", status)
	}

	// Accepting adds the caller as a plain member and spends a use.
	status, out = e.do(t, "POST", "/api/invites/"+code+"/accept", friend, nil)
	accepted, _ := out["server"].(map[string]any)
	if status != http.StatusOK || out["alreadyMember"] != false || accepted["role"] != "member" ||
		accepted["id"] != serverID || len(accepted["channels"].([]any)) != 2 {
		t.Fatalf("accept: %d %v", status, out)
	}
	var role string
	if err := e.db.Raw("SELECT role FROM server_members WHERE server_id = ? AND user_id = ?", serverID, friendID).Scan(&role).Error; err != nil || role != "member" {
		t.Fatalf("membership row: %q %v", role, err)
	}
	if status, _ = e.do(t, "GET", "/api/servers/"+serverID+"/channels", friend, nil); status != http.StatusOK {
		t.Fatalf("friend cannot see the channels: %d", status)
	}

	// Accepting again is harmless and does not spend another use.
	status, out = e.do(t, "POST", "/api/invites/"+code+"/accept", friend, nil)
	if status != http.StatusOK || out["alreadyMember"] != true {
		t.Fatalf("second accept: %d %v", status, out)
	}
	var uses int
	e.db.Raw("SELECT uses_count FROM invites WHERE code = ?", code).Scan(&uses)
	if uses != 1 {
		t.Fatalf("uses_count = %d, want 1", uses)
	}

	// Revoking makes the code useless.
	if status, _ = e.do(t, "DELETE", "/api/invites/"+code, owner, nil); status != http.StatusNoContent {
		t.Fatalf("revoke: status %d", status)
	}
	if status, _ = e.do(t, "GET", "/api/invites/"+code, "", nil); status != http.StatusNotFound {
		t.Fatalf("revoked preview: status %d", status)
	}
	other, _ := e.register(t, "outro_"+randomSuffix())
	if status, _ = e.do(t, "POST", "/api/invites/"+code+"/accept", other, nil); status != http.StatusNotFound {
		t.Fatalf("revoked accept: status %d", status)
	}
}

func TestInvitePermissions(t *testing.T) {
	e := newEnv(t, nil, nil)
	owner, serverID := e.ownerWithServer(t)
	member, memberID := e.register(t, "membro_"+randomSuffix())
	stranger, _ := e.register(t, "estranho_"+randomSuffix())
	code := e.newInvite(t, owner, serverID, nil)["code"].(string)
	e.do(t, "POST", "/api/invites/"+code+"/accept", member, nil)

	// Plain member: 403 on everything that manages invites. Stranger: 404.
	if status, _ := e.do(t, "POST", "/api/servers/"+serverID+"/invite", member, nil); status != http.StatusForbidden {
		t.Errorf("member creating: %d", status)
	}
	if status, _ := e.do(t, "GET", "/api/servers/"+serverID+"/invites", member, nil); status != http.StatusForbidden {
		t.Errorf("member listing: %d", status)
	}
	if status, _ := e.do(t, "DELETE", "/api/invites/"+code, member, nil); status != http.StatusForbidden {
		t.Errorf("member revoking: %d", status)
	}
	if status, _ := e.do(t, "POST", "/api/servers/"+serverID+"/invite", stranger, nil); status != http.StatusNotFound {
		t.Errorf("stranger creating: %d", status)
	}
	if status, _ := e.do(t, "GET", "/api/servers/"+serverID+"/invites", stranger, nil); status != http.StatusNotFound {
		t.Errorf("stranger listing: %d", status)
	}
	if status, _ := e.do(t, "DELETE", "/api/invites/"+code, stranger, nil); status != http.StatusNotFound {
		t.Errorf("stranger revoking: %d", status)
	}
	if status, _ := e.do(t, "POST", "/api/servers/"+serverID+"/invite", "", nil); status != http.StatusUnauthorized {
		t.Errorf("anonymous creating: %d", status)
	}
	if status, _ := e.do(t, "POST", "/api/invites/"+code+"/accept", "", nil); status != http.StatusUnauthorized {
		t.Errorf("anonymous accepting: %d", status)
	}

	// An admin can manage them.
	if err := e.db.Exec("UPDATE server_members SET role = ? WHERE server_id = ? AND user_id = ?", models.RoleAdmin, serverID, memberID).Error; err != nil {
		t.Fatal(err)
	}
	adminCode := e.newInvite(t, member, serverID, nil)["code"].(string)
	status, out := e.do(t, "GET", "/api/servers/"+serverID+"/invites", member, nil)
	if status != http.StatusOK || len(out["invites"].([]any)) != 2 {
		t.Fatalf("admin listing: %d %v", status, out)
	}
	if status, _ = e.do(t, "DELETE", "/api/invites/"+adminCode, member, nil); status != http.StatusNoContent {
		t.Errorf("admin revoking: %d", status)
	}
}

func TestInviteLimitsAndExpiry(t *testing.T) {
	e := newEnv(t, nil, nil)
	owner, serverID := e.ownerWithServer(t)

	for name, body := range map[string]map[string]any{
		"zero hours":   {"expiresInHours": 0},
		"too long":     {"expiresInHours": 721},
		"zero uses":    {"maxUses": 0},
		"too many use": {"maxUses": 1001},
	} {
		if status, out := e.do(t, "POST", "/api/servers/"+serverID+"/invite", owner, body); status != http.StatusBadRequest {
			t.Errorf("%s: status %d %v", name, status, out)
		}
	}

	// maxUses 1: the second person is refused.
	code := e.newInvite(t, owner, serverID, map[string]any{"maxUses": 1})["code"].(string)
	first, _ := e.register(t, "um_"+randomSuffix())
	second, _ := e.register(t, "dois_"+randomSuffix())
	if status, _ := e.do(t, "POST", "/api/invites/"+code+"/accept", first, nil); status != http.StatusOK {
		t.Fatalf("first use: %d", status)
	}
	if status, _ := e.do(t, "POST", "/api/invites/"+code+"/accept", second, nil); status != http.StatusNotFound {
		t.Fatalf("exhausted invite accepted: %d", status)
	}
	if status, _ := e.do(t, "GET", "/api/invites/"+code, "", nil); status != http.StatusNotFound {
		t.Fatalf("exhausted preview: %d", status)
	}

	// An expired invite is refused and not listed.
	expired := e.newInvite(t, owner, serverID, nil)["code"].(string)
	if err := e.db.Exec("UPDATE invites SET expires_at = now() - interval '1 minute' WHERE code = ?", expired).Error; err != nil {
		t.Fatal(err)
	}
	if status, _ := e.do(t, "POST", "/api/invites/"+expired+"/accept", second, nil); status != http.StatusNotFound {
		t.Fatalf("expired invite accepted: %d", status)
	}
	_, out := e.do(t, "GET", "/api/servers/"+serverID+"/invites", owner, nil)
	if n := len(out["invites"].([]any)); n != 0 {
		t.Fatalf("listing shows %d invites, want 0 (one exhausted, one expired)", n)
	}

	// Malformed codes never reach the database.
	for _, bad := range []string{"abc", "ABCDEFG", "A0O1IL", "%27%20OR%201=1"} {
		if status, _ := e.do(t, "GET", "/api/invites/"+bad, "", nil); status != http.StatusNotFound {
			t.Errorf("code %q: status %d", bad, status)
		}
	}
}

func TestInviteUsesAreNotOverspentByConcurrentAccepts(t *testing.T) {
	e := newEnv(t, nil, nil)
	owner, serverID := e.ownerWithServer(t)
	code := e.newInvite(t, owner, serverID, map[string]any{"maxUses": 2})["code"].(string)

	const people = 6
	tokens := make([]string, people)
	for i := range tokens {
		tokens[i], _ = e.register(t, "p"+string(rune('a'+i))+"_"+randomSuffix())
	}
	var wg sync.WaitGroup
	statuses := make([]int, people)
	for i := range tokens {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			statuses[i], _ = e.do(t, "POST", "/api/invites/"+code+"/accept", tokens[i], nil)
		}(i)
	}
	wg.Wait()
	ok := 0
	for _, s := range statuses {
		if s == http.StatusOK {
			ok++
		}
	}
	var members int
	e.db.Raw("SELECT count(*) FROM server_members WHERE server_id = ?", serverID).Scan(&members)
	if ok != 2 || members != 3 { // two guests + the owner
		t.Fatalf("%d accepted (want 2), %d members (want 3): %v", ok, members, statuses)
	}
}

func TestInviteCreationIsRateLimited(t *testing.T) {
	e := newEnvWith(t, func(o *Options) { o.InviteRate = limit.NewIPRate(0.001, 3) })
	owner, serverID := e.ownerWithServer(t)
	for i := 0; i < 3; i++ {
		e.newInvite(t, owner, serverID, nil)
	}
	if status, _ := e.do(t, "POST", "/api/servers/"+serverID+"/invite", owner, nil); status != http.StatusTooManyRequests {
		t.Fatalf("4th invite: status %d, want 429", status)
	}
	// A stranger's attempts are refused before they spend the owner's budget.
	stranger, _ := e.register(t, "estranho_"+randomSuffix())
	if status, _ := e.do(t, "POST", "/api/servers/"+serverID+"/invite", stranger, nil); status != http.StatusNotFound {
		t.Fatalf("stranger: status %d", status)
	}
}

func TestMemberListShowsOnlyWhoIsOnline(t *testing.T) {
	e := newEnv(t, nil, nil)
	owner, serverID := e.ownerWithServer(t)
	friend, friendID := e.register(t, "amigo_"+randomSuffix())
	stranger, _ := e.register(t, "estranho_"+randomSuffix())
	code := e.newInvite(t, owner, serverID, nil)["code"].(string)

	// Nobody has a presence connection yet.
	status, out := e.do(t, "GET", "/api/servers/"+serverID+"/members", owner, nil)
	if status != http.StatusOK || len(out["members"].([]any)) != 0 {
		t.Fatalf("members: %d %v", status, out)
	}

	// The owner is online. The friend joins through the invite while connected:
	// accepting subscribes the open connection, so they show up at once.
	ownerClient := presence.NewClient(userIDOf(t, e, owner), "dono", nil)
	friendClient := presence.NewClient(friendID, "amigo", nil)
	e.presence.Register(ownerClient)
	e.presence.Subscribe(ownerClient, serverID, models.RoleOwner)
	e.presence.Register(friendClient)
	e.do(t, "POST", "/api/invites/"+code+"/accept", friend, nil)

	status, out = e.do(t, "GET", "/api/servers/"+serverID+"/members", friend, nil)
	members, _ := out["members"].([]any)
	if status != http.StatusOK || len(members) != 2 {
		t.Fatalf("members: %d %v", status, out)
	}
	first, second := members[0].(map[string]any), members[1].(map[string]any)
	if first["role"] != "owner" || second["role"] != "member" || second["userId"] != friendID || second["status"] != "online" {
		t.Fatalf("members not ordered by role or wrong: %v", members)
	}

	// Gone offline: removed from the list.
	e.presence.Unregister(friendClient)
	_, out = e.do(t, "GET", "/api/servers/"+serverID+"/members", owner, nil)
	if n := len(out["members"].([]any)); n != 1 {
		t.Fatalf("after disconnect: %d members, want 1", n)
	}

	if status, _ = e.do(t, "GET", "/api/servers/"+serverID+"/members", stranger, nil); status != http.StatusNotFound {
		t.Fatalf("stranger: status %d", status)
	}
}

func TestOwnerIsOnlineInAServerCreatedAfterConnecting(t *testing.T) {
	e := newEnv(t, nil, nil)
	token, id := e.register(t, "dono_"+randomSuffix())
	// The app opens the presence connection at login, before any server exists.
	e.presence.Register(presence.NewClient(id, "dono", nil))

	status, out := e.do(t, "POST", "/api/servers", token, map[string]string{"name": "Novo"})
	if status != http.StatusCreated {
		t.Fatalf("create server: %d %v", status, out)
	}
	serverID := out["server"].(map[string]any)["id"].(string)
	_, out = e.do(t, "GET", "/api/servers/"+serverID+"/members", token, nil)
	members := out["members"].([]any)
	if len(members) != 1 || members[0].(map[string]any)["role"] != "owner" {
		t.Fatalf("owner should be listed online right away: %v", members)
	}
}

func userIDOf(t *testing.T, e *testEnv, token string) string {
	t.Helper()
	_, out := e.do(t, "GET", "/api/me", token, nil)
	return out["user"].(map[string]any)["id"].(string)
}
