// server/internal/api/export_integration_test.go
//
// T38 against PostgreSQL (VELT_TEST_DATABASE_URL): the export walks the real
// history in order, for text and voice channels, and only for members.
package api

import (
	"fmt"
	"net/http"
	"testing"

	"velt/server/internal/models"
)

func TestExportAgainstTheDatabase(t *testing.T) {
	e := newEnv(t, nil, nil)
	owner, serverID := e.ownerWithServer(t)
	outsider, _ := e.register(t, "fora_"+randomSuffix())

	var channels []models.Channel
	if err := e.db.Where("server_id = ?", serverID).Find(&channels).Error; err != nil {
		t.Fatal(err)
	}
	for _, ch := range channels {
		for i := 0; i < 3; i++ {
			body := map[string]string{"content": fmt.Sprintf("%s %d", ch.Type, i)}
			if status, _ := e.do(t, "POST", "/api/channels/"+ch.ID+"/messages", owner, body); status != http.StatusCreated {
				t.Fatalf("post %s: %d", ch.Type, status)
			}
		}
		path := "/api/channels/" + ch.ID + "/messages/export?format=json"
		status, out := e.do(t, "GET", path, owner, nil)
		if status != http.StatusOK {
			t.Fatalf("export %s: %d %v", ch.Type, status, out)
		}
		msgs := out["messages"].([]any)
		if len(msgs) != 3 || msgs[0].(map[string]any)["content"] != ch.Type+" 0" || msgs[2].(map[string]any)["content"] != ch.Type+" 2" {
			t.Fatalf("export %s: %v", ch.Type, msgs)
		}
		if status, _ := e.do(t, "GET", path, outsider, nil); status != http.StatusNotFound {
			t.Fatalf("outsider export %s: %d", ch.Type, status)
		}
	}
}
