// server/internal/api/terms.go
//
// Aceite dos termos de uso e da política de privacidade (LGPD) no cadastro.
// Contrato: .kiro/specs/protocol.md ("Aceite dos termos (LGPD)").
package api

import (
	"net/http"
	"strings"
	"time"
)

// CurrentTermsVersion é a versão vigente dos termos. Trocar o texto dos termos
// exige uma versão nova, para que cada aceite aponte para o texto que a pessoa viu.
//
// RASCUNHO, requer revisão jurídica: o texto final dos termos ainda não existe.
// Troque esta versão quando o texto revisado for publicado.
const CurrentTermsVersion = "2026-12-rascunho"

// maxTermsVersionLength é o tamanho da coluna users.terms_version.
const maxTermsVersionLength = 32

const termsOutdatedMessage = "termos desatualizados, recarregue a página e aceite a versão atual"

// termsAcceptance decide o que gravar do aceite enviado no cadastro. Sem versão
// (ausente ou vazia), não há aceite: devolve nil, nil e nenhum problema. Uma
// versão diferente da vigente é recusada com a mensagem para o usuário. now é a
// hora do servidor; o cliente nunca informa quando aceitou.
func termsAcceptance(sent *string, now time.Time) (version *string, acceptedAt *time.Time, problem string) {
	if sent == nil {
		return nil, nil, ""
	}
	v := strings.TrimSpace(*sent)
	if v == "" {
		return nil, nil, ""
	}
	if len(v) > maxTermsVersionLength || v != CurrentTermsVersion {
		return nil, nil, termsOutdatedMessage
	}
	at := now.UTC()
	return &v, &at, ""
}

// terms informa a versão vigente, para o cliente enviá-la no cadastro.
func (a *API) terms(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]string{"version": CurrentTermsVersion})
}
