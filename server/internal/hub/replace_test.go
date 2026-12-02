// server/internal/hub/replace_test.go
package hub

import (
	"errors"
	"testing"

	"velt/server/internal/models"
)

func TestReplaceTakesOverTheSeat(t *testing.T) {
	h := New()
	peer := join(t, h, "r", "peer")
	old := join(t, h, "r", "acct")
	recv(t, peer) // user-joined(acct)
	recv(t, old)  // sync user-joined(peer)

	fresh := NewClient("r", "acct", "acct")
	fresh.Replace = true
	if err := h.Join(fresh); err != nil {
		t.Fatalf("replacing join failed: %v", err)
	}

	// The old connection is told why it is being closed.
	if _, open := <-old.Send; open {
		t.Fatal("old client's Send must be closed")
	}
	if old.CloseCode() != models.CloseSessionReplaced {
		t.Fatalf("old close code = %d", old.CloseCode())
	}
	// The other participant sees the id leave and come back, in this order.
	if m := recv(t, peer); m == nil || m.Type != models.TypeUserLeft || m.Sender != "acct" {
		t.Fatalf("peer expected user-left, got %+v", m)
	}
	if m := recv(t, peer); m == nil || m.Type != models.TypeUserJoined || m.Sender != "acct" {
		t.Fatalf("peer expected user-joined, got %+v", m)
	}
	// The newcomer gets the normal sync, and not a message about itself.
	if m := recv(t, fresh); m == nil || m.Type != models.TypeUserJoined || m.Sender != "peer" {
		t.Fatalf("newcomer expected sync for peer, got %+v", m)
	}
	if m := recv(t, fresh); m != nil {
		t.Fatalf("unexpected extra message %+v", m)
	}
	if _, clients := h.Stats(); clients != 2 {
		t.Fatalf("clients = %d, want 2", clients)
	}

	// The evicted connection leaving later must not evict the new one or announce anything.
	h.Leave(old)
	if _, clients := h.Stats(); clients != 2 {
		t.Fatalf("stale Leave changed the room: clients = %d", clients)
	}
	if m := recv(t, peer); m != nil {
		t.Fatalf("stale Leave announced %+v", m)
	}
}

func TestReplaceInFullRoomKeepsTheCount(t *testing.T) {
	h := New()
	for _, id := range []string{"a", "b", "c", "d", "e"} {
		join(t, h, "r", id)
	}
	last := join(t, h, "r", "f")
	if err := h.Join(NewClient("r", "g", "g")); !errors.Is(err, ErrRoomFull) {
		t.Fatalf("room should be full, got %v", err)
	}
	fresh := NewClient("r", "f", "f")
	fresh.Replace = true
	if err := h.Join(fresh); err != nil {
		t.Fatalf("replace in a full room failed: %v", err)
	}
	if _, open := <-last.Send; open {
		// drain anything queued before the close
		for range last.Send {
		}
	}
	if _, clients := h.Stats(); clients != models.MaxRoomUsers {
		t.Fatalf("clients = %d, want %d", clients, models.MaxRoomUsers)
	}
}

func TestDuplicateWithoutReplaceStillFails(t *testing.T) {
	h := New()
	join(t, h, "r", "a")
	if err := h.Join(NewClient("r", "a", "again")); !errors.Is(err, ErrDuplicateUser) {
		t.Fatalf("anonymous duplicate must still fail, got %v", err)
	}
}
