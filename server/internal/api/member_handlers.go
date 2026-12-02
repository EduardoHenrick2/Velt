// server/internal/api/member_handlers.go
package api

import (
	"net/http"
	"sort"

	"velt/server/internal/auth"
	"velt/server/internal/models"
	"velt/server/internal/presence"
)

// memberView is a server member as the member list shows it.
type memberView struct {
	UserID    string  `json:"userId"`
	Username  string  `json:"username"`
	AvatarURL *string `json:"avatarUrl"`
	Role      string  `json:"role"`
	Status    string  `json:"status"`
}

var roleOrder = map[string]int{models.RoleOwner: 0, models.RoleAdmin: 1, models.RoleMember: 2}

// listMembers returns who is online in the server right now. Non-members get 404.
func (a *API) listMembers(w http.ResponseWriter, r *http.Request) {
	claims, _ := auth.FromContext(r.Context())
	serverID := r.PathValue("id")
	if !isUUID(serverID) {
		writeError(w, http.StatusNotFound, "servidor não encontrado")
		return
	}
	_, ok, err := a.memberRole(r, serverID, claims.UserID)
	if err != nil {
		serverError(w, "check membership", err)
		return
	}
	if !ok {
		writeError(w, http.StatusNotFound, "servidor não encontrado")
		return
	}

	members := []memberView{}
	if ids := a.presence.OnlineUserIDs(serverID); len(ids) > 0 {
		var rows []struct {
			UserID    string  `gorm:"column:user_id"`
			Username  string  `gorm:"column:username"`
			AvatarURL *string `gorm:"column:avatar_url"`
			Role      string  `gorm:"column:role"`
		}
		err := a.db.WithContext(r.Context()).
			Table("server_members").
			Select("server_members.user_id, users.username, users.avatar_url, server_members.role").
			Joins("JOIN users ON users.id = server_members.user_id").
			Where("server_members.server_id = ? AND server_members.user_id IN ?", serverID, ids).
			Scan(&rows).Error
		if err != nil {
			serverError(w, "list members", err)
			return
		}
		for _, row := range rows {
			members = append(members, memberView{
				UserID: row.UserID, Username: row.Username, AvatarURL: row.AvatarURL,
				Role: row.Role, Status: presence.StatusOnline,
			})
		}
		sort.Slice(members, func(i, j int) bool {
			if ri, rj := roleOrder[members[i].Role], roleOrder[members[j].Role]; ri != rj {
				return ri < rj
			}
			return members[i].Username < members[j].Username
		})
	}
	writeJSON(w, http.StatusOK, map[string]any{"members": members})
}
