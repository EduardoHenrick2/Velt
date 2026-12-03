// server/internal/api/google_avatar_test.go
//
// T25: a new Google photo at login reaches the members of the account's
// servers (member_update), and an unchanged one does not.
package api

import (
	"encoding/json"
	"testing"

	"velt/server/internal/models"
	"velt/server/internal/presence"
)

func TestSameOptional(t *testing.T) {
	cases := []struct {
		a, b *string
		want bool
	}{
		{nil, nil, true},
		{nil, strPtr("x"), false},
		{strPtr("x"), nil, false},
		{strPtr("x"), strPtr("x"), true},
		{strPtr("x"), strPtr("y"), false},
	}
	for i, tc := range cases {
		if got := sameOptional(tc.a, tc.b); got != tc.want {
			t.Errorf("case %d: got %t, want %t", i, got, tc.want)
		}
	}
}

// drainPresence empties the queue of c.
func drainPresence(c *presence.Client) {
	for {
		select {
		case <-c.Send:
		default:
			return
		}
	}
}

func TestAnnounceAvatarChangeOnlyWhenItChanged(t *testing.T) {
	a := &API{presence: presence.New()}
	const userID = "acct-ana"
	ana := presence.NewClient(userID, "ana", nil)
	a.presence.Register(ana)
	a.presence.Subscribe(ana, "s1", models.RoleOwner)
	member := presence.NewClient("acct-beto", "beto", nil)
	a.presence.Register(member)
	a.presence.Subscribe(member, "s1", models.RoleMember)
	drainPresence(member)

	old := "https://lh3.googleusercontent.com/a/old"
	a.announceAvatarChange(userID, &old, strPtr(old))
	select {
	case data := <-member.Send:
		t.Fatalf("unchanged photo was announced: %s", data)
	default:
	}

	fresh := "https://lh3.googleusercontent.com/a/new"
	a.announceAvatarChange(userID, &old, &fresh)
	select {
	case data := <-member.Send:
		var e presence.Event
		if err := json.Unmarshal(data, &e); err != nil || e.UserID != userID || e.AvatarURL == nil || *e.AvatarURL != fresh {
			t.Fatalf("member_update: %+v (%v)", e, err)
		}
	default:
		t.Fatal("new Google photo was not announced")
	}

	// First photo ever (nil before) counts as a change too.
	drainPresence(member)
	a.announceAvatarChange(userID, nil, &fresh)
	select {
	case <-member.Send:
	default:
		t.Fatal("first Google photo was not announced")
	}
}
