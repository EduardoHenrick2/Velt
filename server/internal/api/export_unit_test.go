// server/internal/api/export_unit_test.go
//
// T38: chat export. Members only (404 otherwise), JSON only, safe file name,
// streamed batches, abort on a mid-stream failure, 429 with Retry-After.
package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"velt/server/internal/auth"
	"velt/server/internal/chat"
	"velt/server/internal/limit"
)

const (
	exportChannel = "dddddddd-dddd-4ddd-8ddd-dddddddddddd"
	exportMember  = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee"
)

// fakeExports serves one channel with n messages to exportMember only.
type fakeExports struct {
	name      string
	n         int
	failAfter int // fail when this many messages were handed out (0 = never)
	checked   bool
}

func (f *fakeExports) CheckAccess(_ context.Context, userID, channelID string) error {
	f.checked = true
	if userID != exportMember || channelID != exportChannel {
		return chat.ErrNotFound
	}
	return nil
}

func (f *fakeExports) Channel(context.Context, string) (chat.ChannelInfo, error) {
	return chat.ChannelInfo{ID: exportChannel, ServerID: "srv", Name: f.name, Type: "voice"}, nil
}

func (f *fakeExports) Each(_ context.Context, _ string, batch int, fn func([]chat.Message) error) error {
	sent := 0
	for sent < f.n {
		size := min(batch, f.n-sent)
		msgs := make([]chat.Message, size)
		for i := range msgs {
			msgs[i] = chat.Message{ID: fmt.Sprintf("m%d", sent+i), ChannelID: exportChannel, Content: fmt.Sprintf("msg %d", sent+i)}
		}
		if err := fn(msgs); err != nil {
			return err
		}
		sent += size
		if f.failAfter > 0 && sent >= f.failAfter {
			return errors.New("db gone")
		}
	}
	return nil
}

func exportAs(t *testing.T, a *API, user, id, query string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(http.MethodGet, "/api/channels/"+url.PathEscape(id)+"/messages/export"+query, nil)
	req.SetPathValue("id", id)
	req = req.WithContext(auth.WithClaims(req.Context(), auth.Claims{UserID: user}))
	rec := httptest.NewRecorder()
	a.exportMessages(rec, req)
	return rec
}

func TestExportStreamsTheWholeHistoryAsJSON(t *testing.T) {
	store := &fakeExports{name: "Sala de voz", n: 1234} // spans 3 batches
	a := &API{exports: store}
	rec := exportAs(t, a, exportMember, exportChannel, "?format=json")
	if rec.Code != http.StatusOK {
		t.Fatalf("status %d %s", rec.Code, rec.Body)
	}
	var doc struct {
		Channel    chat.ChannelInfo `json:"channel"`
		ExportedAt string           `json:"exportedAt"`
		Messages   []chat.Message   `json:"messages"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &doc); err != nil {
		t.Fatalf("not a valid JSON document: %v", err)
	}
	if len(doc.Messages) != 1234 || doc.Messages[0].ID != "m0" || doc.Messages[1233].ID != "m1233" {
		t.Fatalf("messages: %d, first %+v", len(doc.Messages), doc.Messages[0])
	}
	if doc.Channel.Type != "voice" || doc.ExportedAt == "" {
		t.Fatalf("head: %+v %q", doc.Channel, doc.ExportedAt)
	}
	h := rec.Header()
	if h.Get("Content-Type") != "application/json; charset=utf-8" || h.Get("X-Content-Type-Options") != "nosniff" {
		t.Fatalf("headers: %v", h)
	}
	want := "velt-Sala-de-voz-" + time.Now().UTC().Format("2006-01-02") + ".json"
	if cd := h.Get("Content-Disposition"); !strings.HasPrefix(cd, `attachment; filename="`+want+`"`) {
		t.Fatalf("Content-Disposition = %q", cd)
	}
}

func TestExportWithoutFormatDefaultsToJSON(t *testing.T) {
	if rec := exportAs(t, &API{exports: &fakeExports{name: "geral"}}, exportMember, exportChannel, ""); rec.Code != http.StatusOK {
		t.Fatalf("status %d", rec.Code)
	}
}

// Security: strangers, malformed and unknown ids all get the same 404, and
// a stranger learns nothing else (not even about the format).
func TestExportIsForMembersOnly(t *testing.T) {
	a := &API{exports: &fakeExports{name: "geral"}}
	for name, tc := range map[string]struct{ user, id, query string }{
		"not a member":         {"ffffffff-ffff-4fff-8fff-ffffffffffff", exportChannel, "?format=json"},
		"not a member, pdf":    {"ffffffff-ffff-4fff-8fff-ffffffffffff", exportChannel, "?format=pdf"},
		"unknown channel":      {exportMember, "00000000-0000-4000-8000-000000000000", ""},
		"malformed id":         {exportMember, "nope", ""},
		"sql in the id":        {exportMember, "1' OR '1'='1", ""},
		"path traversal in id": {exportMember, "..%2F..%2Fetc%2Fpasswd", ""},
	} {
		rec := exportAs(t, a, tc.user, tc.id, tc.query)
		var out map[string]string
		_ = json.Unmarshal(rec.Body.Bytes(), &out)
		if rec.Code != http.StatusNotFound || out["error"] != channelNotFoundMessage {
			t.Errorf("%s: %d %s", name, rec.Code, rec.Body)
		}
		if rec.Header().Get("Content-Disposition") != "" {
			t.Errorf("%s: refused request still offered a download", name)
		}
	}
}

func TestExportMalformedIDNeverReachesTheStore(t *testing.T) {
	store := &fakeExports{}
	exportAs(t, &API{exports: store}, exportMember, "nope", "")
	if store.checked {
		t.Fatal("a malformed id must be refused before any lookup")
	}
}

func TestExportOtherFormatsAreUnsupported(t *testing.T) {
	a := &API{exports: &fakeExports{name: "geral"}}
	// (Um ";" na query faz o Go descartar o par inteiro: format some e vale o padrão json.)
	for _, f := range []string{"pdf", "csv", "JSON", "json ", "json%00", "../json"} {
		rec := exportAs(t, a, exportMember, exportChannel, "?format="+strings.ReplaceAll(f, " ", "%20"))
		var out map[string]string
		_ = json.Unmarshal(rec.Body.Bytes(), &out)
		if rec.Code != http.StatusBadRequest || out["error"] != exportUnsupportedMessage {
			t.Errorf("format %q: %d %s", f, rec.Code, rec.Body)
		}
	}
}

func TestExportIsRateLimited(t *testing.T) {
	rate := limit.NewIPRate(1.0/3600, 1)
	a := &API{exports: &fakeExports{name: "geral"}, exportRate: rate}
	if rec := exportAs(t, a, exportMember, exportChannel, ""); rec.Code != http.StatusOK {
		t.Fatalf("first: %d", rec.Code)
	}
	rec := exportAs(t, a, exportMember, exportChannel, "")
	expect429(t, "second export", rec, exportRateMessage)
}

// A failure after the 200 aborts the connection instead of closing the JSON.
func TestExportAbortsOnMidStreamFailure(t *testing.T) {
	a := &API{exports: &fakeExports{name: "geral", n: 2000, failAfter: 500}}
	defer func() {
		if r := recover(); r != http.ErrAbortHandler {
			t.Fatalf("want panic(http.ErrAbortHandler), got %v", r)
		}
	}()
	rec := exportAs(t, a, exportMember, exportChannel, "")
	t.Fatalf("handler returned normally with %d bytes", rec.Body.Len())
}

// Security: the file name never carries what could break the header or the
// file system.
func TestSafeExportName(t *testing.T) {
	cases := map[string]string{
		"geral":                    "geral",
		"Sala de voz":              "Sala-de-voz",
		"../../etc/passwd":         "etc-passwd",
		`a"b\c/d`:                  "a-b-c-d",
		"linha\r\nContent-Type: x": "linha-Content-Type-x",
		"café ☕ 🎮":                 "caf",
		"...":                      "canal",
		"":                         "canal",
		"\x00\x07\x1b":             "canal",
		"x..y":                     "x.y",
		strings.Repeat("a", 200):   strings.Repeat("a", maxExportNameLength),
		"-.-nome-.-":               "nome",
	}
	for in, want := range cases {
		got := safeExportName(in)
		if got != want {
			t.Errorf("safeExportName(%q) = %q, want %q", in, got, want)
		}
		for _, bad := range []string{`"`, "/", `\`, "\r", "\n", "..", " ", ";"} {
			if strings.Contains(got, bad) {
				t.Errorf("safeExportName(%q) = %q contains %q", in, got, bad)
			}
		}
	}
	cd := contentDisposition(exportFilename(`x"; filename="evil.exe`, time.Date(2026, 12, 3, 0, 0, 0, 0, time.UTC)))
	if cd != `attachment; filename="velt-x-filename-evil.exe-2026-12-03.json"; filename*=UTF-8''velt-x-filename-evil.exe-2026-12-03.json` {
		t.Fatalf("Content-Disposition = %q", cd)
	}
}
