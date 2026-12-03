// server/internal/api/export_handlers.go
//
// Chat export (protocol.md, "Exportar a conversa"): the whole history of a
// text or voice channel as a JSON download, streamed in batches.
package api

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"net/url"
	"strings"
	"time"

	"velt/server/internal/auth"
	"velt/server/internal/chat"
)

// Messages of the export endpoint.
const (
	exportUnsupportedMessage = "formato não suportado"
	exportRateMessage        = "exportações demais, aguarde um pouco"
	channelNotFoundMessage   = "canal não encontrado"
)

// exportBatch is how many messages are read from the database at a time.
const exportBatch = 500

// maxExportNameLength bounds the channel part of the file name.
const maxExportNameLength = 60

// exportStore is what the export needs from chat.Store (a fake in tests).
type exportStore interface {
	CheckAccess(ctx context.Context, userID, channelID string) error
	Channel(ctx context.Context, channelID string) (chat.ChannelInfo, error)
	Each(ctx context.Context, channelID string, batch int, fn func([]chat.Message) error) error
}

// exportDocumentHead is everything of the JSON document before the messages.
type exportDocumentHead struct {
	Channel    chat.ChannelInfo `json:"channel"`
	ExportedAt string           `json:"exportedAt"`
}

// safeExportName reduces a channel name to [A-Za-z0-9._-]: anything else
// becomes "-", runs of "-" collapse, dots and dashes at the ends go, at most
// maxExportNameLength characters, "canal" when nothing is left. The result
// cannot contain quotes, slashes, "..", spaces or control characters.
func safeExportName(name string) string {
	var b strings.Builder
	lastDash := false
	for _, r := range name {
		ok := r < 128 && (r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r >= '0' && r <= '9' || r == '_' || r == '.')
		switch {
		case ok:
			b.WriteRune(r)
			lastDash = false
		case !lastDash:
			b.WriteByte('-')
			lastDash = true
		}
	}
	out := b.String()
	for strings.Contains(out, "..") {
		out = strings.ReplaceAll(out, "..", ".")
	}
	out = strings.Trim(out, ".-")
	if len(out) > maxExportNameLength {
		out = strings.Trim(out[:maxExportNameLength], ".-")
	}
	if out == "" {
		out = "canal"
	}
	return out
}

// exportFilename is the download name: velt-<channel>-<YYYY-MM-DD>.json.
func exportFilename(channelName string, now time.Time) string {
	return "velt-" + safeExportName(channelName) + "-" + now.UTC().Format("2006-01-02") + ".json"
}

// contentDisposition builds the attachment header with both forms of the
// (already safe) name (RFC 6266 / RFC 5987).
func contentDisposition(filename string) string {
	return `attachment; filename="` + filename + `"; filename*=UTF-8''` + url.PathEscape(filename)
}

// exportMessages serves GET /api/channels/{id}/messages/export?format=json:
// members only (404 otherwise, like the other message routes), JSON only,
// rate limited per account, streamed from the database in batches.
func (a *API) exportMessages(w http.ResponseWriter, r *http.Request) {
	claims, _ := auth.FromContext(r.Context())
	channelID, ok := chat.NormalizeID(r.PathValue("id"))
	if !ok {
		writeError(w, http.StatusNotFound, channelNotFoundMessage)
		return
	}
	store := a.exports
	if store == nil {
		store = a.messages
	}
	// Access first: a stranger always gets 404, whatever else is wrong.
	switch err := store.CheckAccess(r.Context(), claims.UserID, channelID); {
	case errors.Is(err, chat.ErrNotFound):
		writeError(w, http.StatusNotFound, channelNotFoundMessage)
		return
	case errors.Is(err, chat.ErrNotText):
		writeError(w, http.StatusBadRequest, "este canal não tem chat")
		return
	case err != nil:
		serverError(w, "check export access", err)
		return
	}
	// TODO(T38): format=pdf. Until it exists every format but json is refused.
	if format := r.URL.Query().Get("format"); format != "" && format != "json" {
		writeError(w, http.StatusBadRequest, exportUnsupportedMessage)
		return
	}
	if !allowOr429(w, a.exportRate, claims.UserID, exportRateMessage) {
		return
	}

	info, err := store.Channel(r.Context(), channelID)
	switch {
	case errors.Is(err, chat.ErrNotFound):
		writeError(w, http.StatusNotFound, channelNotFoundMessage)
		return
	case err != nil:
		serverError(w, "load export channel", err)
		return
	}
	now := time.Now()
	head, err := json.Marshal(exportDocumentHead{Channel: info, ExportedAt: now.UTC().Format(time.RFC3339)})
	if err != nil {
		serverError(w, "encode export head", err)
		return
	}

	h := w.Header()
	h.Set("Content-Type", "application/json; charset=utf-8")
	h.Set("Content-Disposition", contentDisposition(exportFilename(info.Name, now)))
	h.Set("X-Content-Type-Options", "nosniff")
	w.WriteHeader(http.StatusOK)

	flusher, _ := w.(http.Flusher)
	// {"channel":...,"exportedAt":"..." + ,"messages":[ ... ]}
	_, _ = w.Write(head[:len(head)-1])
	_, _ = w.Write([]byte(`,"messages":[`))
	first := true
	err = store.Each(r.Context(), channelID, exportBatch, func(batch []chat.Message) error {
		for _, m := range batch {
			data, err := json.Marshal(m)
			if err != nil {
				return err
			}
			if !first {
				if _, err := w.Write([]byte(",")); err != nil {
					return err
				}
			}
			first = false
			if _, err := w.Write(data); err != nil {
				return err
			}
		}
		if flusher != nil {
			flusher.Flush()
		}
		return nil
	})
	if err != nil {
		// The 200 is already out: abort the connection so the download is
		// visibly broken instead of a complete-looking partial document.
		log.Printf("api: export channel=%q: %v", channelID, err)
		panic(http.ErrAbortHandler)
	}
	_, _ = w.Write([]byte("]}"))
}
