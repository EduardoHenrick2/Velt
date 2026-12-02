// server/internal/hub/switch_test.go
package hub

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"testing"

	"velt/server/internal/models"
	"velt/server/internal/roompass"
)

func switchPayload(t *testing.T, m *models.Message) models.ChannelSwitchPayload {
	t.Helper()
	var p models.ChannelSwitchPayload
	if err := json.Unmarshal(m.Payload, &p); err != nil {
		t.Fatalf("bad channel_switch payload %s: %v", m.Payload, err)
	}
	return p
}

func drain(c *Client) {
	for {
		select {
		case <-c.Send:
		default:
			return
		}
	}
}

func switchTo(h *Hub, c *Client, room string) error {
	return h.SwitchRoom(context.Background(), c, room, "")
}

func TestSwitchMovesTheClientAndTellsBothRooms(t *testing.T) {
	h := New()
	a := join(t, h, "r1", "a")
	b := join(t, h, "r1", "b")
	c := join(t, h, "r2", "c")
	drain(a)
	drain(b)
	drain(c)

	if err := switchTo(h, b, "r2"); err != nil {
		t.Fatalf("switch failed: %v", err)
	}
	if b.Room != "r2" {
		t.Fatalf("b.Room = %q, want r2", b.Room)
	}

	// Who stayed: channel_switch (without the destination), then user-left.
	m := recv(t, a)
	if m == nil || m.Type != models.TypeChannelSwitch || m.Room != "r1" || m.Sender != "b" {
		t.Fatalf("a expected channel_switch from b in r1, got %+v", m)
	}
	if p := switchPayload(t, m); p.UserID != "b" || p.Nickname != "nick-b" || p.To != "" {
		t.Fatalf("notice must name the user but never the destination: %+v", p)
	}
	if m := recv(t, a); m == nil || m.Type != models.TypeUserLeft || m.Sender != "b" {
		t.Fatalf("a expected user-left from b, got %+v", m)
	}
	if m := recv(t, a); m != nil {
		t.Fatalf("a got an extra message: %+v", m)
	}

	// The one who moved: completion notice first, then the sync of the new room.
	m = recv(t, b)
	if m == nil || m.Type != models.TypeChannelSwitch || m.Room != "r2" || m.Sender != "b" {
		t.Fatalf("b expected the completion notice first, got %+v", m)
	}
	if p := switchPayload(t, m); p.To != "r2" {
		t.Fatalf("completion notice must carry the new room, got %+v", p)
	}
	if m := recv(t, b); m == nil || m.Type != models.TypeUserJoined || m.Room != "r2" || m.Sender != "c" {
		t.Fatalf("b expected sync user-joined for c in r2, got %+v", m)
	}
	if m := recv(t, b); m != nil {
		t.Fatalf("b got an extra message: %+v", m)
	}

	// The new room announces b.
	if m := recv(t, c); m == nil || m.Type != models.TypeUserJoined || m.Room != "r2" || m.Sender != "b" {
		t.Fatalf("c expected user-joined from b, got %+v", m)
	}

	// Routing follows the new room, and b's later Leave touches only it.
	if err := h.Route(b, &models.Message{Type: models.TypeChat, Payload: json.RawMessage(`{"message":"hi","timestamp":1}`)}); err != nil {
		t.Fatal(err)
	}
	if m := recv(t, c); m == nil || m.Type != models.TypeChat || m.Room != "r2" {
		t.Fatalf("c expected b's chat in r2, got %+v", m)
	}
	if m := recv(t, a); m != nil {
		t.Fatalf("a must not hear the new room: %+v", m)
	}
	h.Leave(b)
	if m := recv(t, c); m == nil || m.Type != models.TypeUserLeft || m.Sender != "b" || m.Room != "r2" {
		t.Fatalf("c expected user-left in r2, got %+v", m)
	}
	if rooms, clients := h.Stats(); rooms != 2 || clients != 2 {
		t.Fatalf("stats = %d rooms, %d clients; want 2, 2", rooms, clients)
	}
}

func TestSwitchIntoAnEmptyRoomStillSendsTheCompletionNotice(t *testing.T) {
	h := New()
	a := join(t, h, "r1", "a")
	drain(a)

	if err := switchTo(h, a, "fresh"); err != nil {
		t.Fatal(err)
	}
	if m := recv(t, a); m == nil || m.Type != models.TypeChannelSwitch || m.Room != "fresh" {
		t.Fatalf("expected the completion notice, got %+v", m)
	}
	// The old room had only a: it is gone, with nobody to notify.
	if rooms, clients := h.Stats(); rooms != 1 || clients != 1 {
		t.Fatalf("stats = %d rooms, %d clients; want 1, 1", rooms, clients)
	}
}

func TestSwitchToTheCurrentRoomOnlyAcknowledges(t *testing.T) {
	h := New()
	a := join(t, h, "r", "a")
	b := join(t, h, "r", "b")
	drain(a)
	drain(b)

	if err := switchTo(h, a, "r"); err != nil {
		t.Fatal(err)
	}
	if m := recv(t, a); m == nil || m.Type != models.TypeChannelSwitch || m.Room != "r" {
		t.Fatalf("expected the completion notice, got %+v", m)
	}
	if m := recv(t, b); m != nil {
		t.Fatalf("others must hear nothing: %+v", m)
	}
}

func TestRefusedSwitchChangesNothing(t *testing.T) {
	h := New()
	a := join(t, h, "r1", "a")
	b := join(t, h, "r1", "b")
	for i := 0; i < models.MaxRoomUsers; i++ {
		join(t, h, "full", fmt.Sprintf("f%d", i))
	}
	join(t, h, "taken", "a") // same id as a, in another room
	drain(a)
	drain(b)

	if err := switchTo(h, a, "full"); !errors.Is(err, ErrRoomFull) {
		t.Fatalf("full room: got %v, want ErrRoomFull", err)
	}
	if err := switchTo(h, a, "taken"); !errors.Is(err, ErrDuplicateUser) {
		t.Fatalf("duplicate id: got %v, want ErrDuplicateUser", err)
	}
	if a.Room != "r1" {
		t.Fatalf("a.Room = %q after refused switches, want r1", a.Room)
	}
	if m := recv(t, b); m != nil {
		t.Fatalf("a refused switch must not be announced: %+v", m)
	}
	if m := recv(t, a); m != nil {
		t.Fatalf("a refused switch must not send anything: %+v", m)
	}
	// Still routable in the old room.
	if err := h.Route(a, &models.Message{Type: models.TypeChat, Payload: json.RawMessage(`{"message":"x","timestamp":1}`)}); err != nil {
		t.Fatal(err)
	}
	if m := recv(t, b); m == nil || m.Type != models.TypeChat {
		t.Fatalf("b expected a's chat, got %+v", m)
	}
}

func TestSwitchRespectsRoomPasswords(t *testing.T) {
	h := New(WithPasswordHasher(roompass.NewHasher(10, 2)))
	owner := NewClient("vault", "owner", "o")
	if err := h.JoinWithPassword(context.Background(), owner, "s3nha"); err != nil {
		t.Fatal(err)
	}
	a := join(t, h, "open", "a")
	join(t, h, "open", "keep")

	ctx := context.Background()
	if err := h.SwitchRoom(ctx, a, "vault", ""); !errors.Is(err, ErrWrongPassword) {
		t.Fatalf("missing password: got %v", err)
	}
	if err := h.SwitchRoom(ctx, a, "vault", "errada"); !errors.Is(err, ErrWrongPassword) {
		t.Fatalf("wrong password: got %v", err)
	}
	if a.Room != "open" {
		t.Fatalf("a.Room = %q after refusals, want open", a.Room)
	}
	if err := h.SwitchRoom(ctx, a, "vault", "s3nha"); err != nil {
		t.Fatalf("right password: %v", err)
	}
	if a.Room != "vault" {
		t.Fatalf("a.Room = %q, want vault", a.Room)
	}
	// A password sent to an open room is refused too (same rule as a join).
	b := join(t, h, "elsewhere", "b")
	if err := h.SwitchRoom(ctx, b, "open", "algo"); !errors.Is(err, ErrWrongPassword) {
		t.Fatalf("password to an open room: got %v", err)
	}
}

func TestSwitchByAccountReplacesItsOtherConnection(t *testing.T) {
	h := New()
	other := NewClient("dst", "acct", "acct")
	other.Replace = true
	if err := h.Join(other); err != nil {
		t.Fatal(err)
	}
	peer := join(t, h, "dst", "peer")
	mine := NewClient("src", "acct", "acct")
	mine.Replace = true
	if err := h.Join(mine); err != nil {
		t.Fatal(err)
	}
	drain(peer)
	drain(mine)

	if err := switchTo(h, mine, "dst"); err != nil {
		t.Fatalf("switch failed: %v", err)
	}
	for range other.Send { // closed by the eviction; drain what was queued
	}
	if other.CloseCode() != models.CloseSessionReplaced {
		t.Fatalf("evicted connection close code = %d", other.CloseCode())
	}
	if m := recv(t, peer); m == nil || m.Type != models.TypeUserLeft || m.Sender != "acct" {
		t.Fatalf("peer expected user-left, got %+v", m)
	}
	if m := recv(t, peer); m == nil || m.Type != models.TypeUserJoined || m.Sender != "acct" {
		t.Fatalf("peer expected user-joined, got %+v", m)
	}
	if _, clients := h.Stats(); clients != 2 {
		t.Fatalf("clients = %d, want 2", clients)
	}
}

func TestSwitchRoomLimit(t *testing.T) {
	h := New(WithMaxRooms(2))
	a := join(t, h, "r1", "a")
	join(t, h, "r1", "b")
	join(t, h, "r2", "c")

	// r1 keeps b, so a new room would be the third.
	if err := switchTo(h, a, "r3"); !errors.Is(err, ErrTooManyRooms) {
		t.Fatalf("got %v, want ErrTooManyRooms", err)
	}
	// c is alone in r2: leaving frees a slot for the new room.
	c := h.rooms["r2"].clients["c"]
	if err := switchTo(h, c, "r3"); err != nil {
		t.Fatalf("switch freeing its own room failed: %v", err)
	}
	if rooms, _ := h.Stats(); rooms != 2 {
		t.Fatalf("rooms = %d, want 2", rooms)
	}
}

func TestSwitchAfterLeaveFails(t *testing.T) {
	h := New()
	a := join(t, h, "r1", "a")
	h.Leave(a)
	if err := switchTo(h, a, "r2"); !errors.Is(err, ErrNotInRoom) {
		t.Fatalf("got %v, want ErrNotInRoom", err)
	}
	if rooms, clients := h.Stats(); rooms != 0 || clients != 0 {
		t.Fatalf("a failed switch must not create rooms: %d rooms, %d clients", rooms, clients)
	}
}

func TestRouteRejectsChannelSwitch(t *testing.T) {
	h := New()
	a := join(t, h, "r", "a")
	b := join(t, h, "r", "b")
	drain(a)
	drain(b)
	err := h.Route(a, &models.Message{Type: models.TypeChannelSwitch, Payload: json.RawMessage(`{"to":"x"}`)})
	if !errors.Is(err, ErrReservedType) {
		t.Fatalf("got %v, want ErrReservedType", err)
	}
	if m := recv(t, b); m != nil {
		t.Fatalf("channel_switch must never be relayed: %+v", m)
	}
}
