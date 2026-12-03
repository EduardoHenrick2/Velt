// server/internal/api/message_handlers.go
//
// Text-channel chat over REST. Contract: docs/protocol.md ("HTTP:
// mensagens dos canais de texto"). Live delivery is internal/chat's hub.
package api

import (
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"time"

	"velt/server/internal/auth"
	"velt/server/internal/chat"
)

// maxMessageBodyBytes bounds the JSON body of a message: 2000 characters can
// take 4 bytes each, or 12 when a client escapes emoji as \uXXXX surrogate pairs.
const maxMessageBodyBytes = 32 << 10

type postMessageRequest struct {
	Content string `json:"content"`
}

// postMessage saves a message and announces it to the channel's subscribers.
func (a *API) postMessage(w http.ResponseWriter, r *http.Request) {
	claims, _ := auth.FromContext(r.Context())
	channelID, ok := chat.NormalizeID(r.PathValue("id"))
	if !ok {
		writeError(w, http.StatusNotFound, "canal não encontrado")
		return
	}
	if !a.messageRate.Allow(claims.UserID, time.Now()) {
		writeError(w, http.StatusTooManyRequests, "mensagens demais, aguarde um instante")
		return
	}

	var req postMessageRequest
	r.Body = http.MaxBytesReader(w, r.Body, maxMessageBodyBytes)
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		var tooBig *http.MaxBytesError
		if errors.As(err, &tooBig) {
			writeError(w, http.StatusRequestEntityTooLarge, "corpo grande demais")
			return
		}
		writeError(w, http.StatusBadRequest, "JSON inválido")
		return
	}
	content, err := chat.NormalizeContent(req.Content)
	if err != nil {
		writeError(w, http.StatusBadRequest, "mensagem: 1 a 2000 caracteres")
		return
	}

	if !a.checkChannelAccess(w, r, claims.UserID, channelID) {
		return
	}
	message, err := a.messages.Create(r.Context(), claims.UserID, channelID, content)
	if err != nil {
		serverError(w, "create message", err)
		return
	}
	if a.chat != nil {
		a.chat.PublishMessage(message)
	}
	writeJSON(w, http.StatusCreated, map[string]chat.Message{"message": message})
}

// listMessages returns one page of a channel's history (cursor pagination).
func (a *API) listMessages(w http.ResponseWriter, r *http.Request) {
	claims, _ := auth.FromContext(r.Context())
	channelID, ok := chat.NormalizeID(r.PathValue("id"))
	if !ok {
		writeError(w, http.StatusNotFound, "canal não encontrado")
		return
	}
	// Access first: a non-member must get the same 404 whatever the query says.
	if !a.checkChannelAccess(w, r, claims.UserID, channelID) {
		return
	}

	limit := chat.DefaultPageSize
	if raw := r.URL.Query().Get("limit"); raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil || n < 1 {
			writeError(w, http.StatusBadRequest, "limit: número de 1 a 100")
			return
		}
		limit = n // List clamps it to the maximum
	}

	messages, next, err := a.messages.List(r.Context(), channelID, r.URL.Query().Get("before"), limit)
	switch {
	case errors.Is(err, chat.ErrInvalidCursor):
		writeError(w, http.StatusBadRequest, "cursor inválido")
		return
	case err != nil:
		serverError(w, "list messages", err)
		return
	}

	var nextCursor *string // null when there is no older page
	if next != "" {
		nextCursor = &next
	}
	writeJSON(w, http.StatusOK, map[string]any{"messages": messages, "nextCursor": nextCursor})
}

// checkChannelAccess answers the client and returns false unless the account
// can use the channel's chat (text channels and voice channels, whose chat is
// the call's chat panel). Unknown channel and non-member are the same 404.
func (a *API) checkChannelAccess(w http.ResponseWriter, r *http.Request, userID, channelID string) bool {
	err := a.messages.CheckAccess(r.Context(), userID, channelID)
	switch {
	case err == nil:
		return true
	case errors.Is(err, chat.ErrNotFound):
		writeError(w, http.StatusNotFound, "canal não encontrado")
	case errors.Is(err, chat.ErrNotText):
		writeError(w, http.StatusBadRequest, "este canal não tem chat")
	default:
		serverError(w, "check channel access", err)
	}
	return false
}
