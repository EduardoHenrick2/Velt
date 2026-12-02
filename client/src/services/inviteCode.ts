// client/src/services/inviteCode.ts
//
// Lê o que o usuário colou no campo "entrar com convite" (app desktop, onde não
// há como abrir o link /invite/<código> direto) e extrai o código.
//
// Formato do servidor (server/internal/api/invite_handlers.go, normalizeCode):
// 6 caracteres de A-Z e 2-9 sem os parecidos (sem 0 O 1 I L), comparados sem
// diferenciar maiúsculas. O link é APP_URL + "/invite/" + código.
//
// Sem dependências, para os testes importarem direto.

/** Alfabeto dos códigos (igual ao `inviteAlphabet` do servidor). */
export const INVITE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

/** Tamanho dos códigos (igual ao `inviteCodeLen` do servidor). */
export const INVITE_CODE_LENGTH = 6;

const CODE_PATTERN = /^[A-HJKMNP-Z2-9]{6}$/;

/** Texto colado maior que isto não é convite (evita processar lixo grande). */
const MAX_INPUT_LENGTH = 2048;

/** true se `code` já é um código no formato do servidor (maiúsculas). */
export function isInviteCode(code: string): boolean {
  return CODE_PATTERN.test(code);
}

/** Código em maiúsculas, ou null se não tiver o formato do servidor. */
function normalizeCode(raw: string): string | null {
  const code = raw.trim().toUpperCase();
  return isInviteCode(code) ? code : null;
}

/**
 * Extrai o código de convite de um texto colado. Aceita:
 * - o código puro, em qualquer caixa e com espaços em volta: `abc234`;
 * - um link com `/invite/<código>` no fim do caminho, com ou sem `https://`,
 *   barra final, query ou fragmento: `https://velt.app/invite/ABC234?x=1`.
 *
 * Devolve o código em maiúsculas, ou null se o texto não for um convite. Não
 * confere se o convite existe: isso é do servidor (GET /api/invites/{code}).
 * O host do link não é conferido, porque APP_URL muda entre ambientes.
 */
export function parseInviteInput(input: string): string | null {
  const text = input.trim();
  if (text === '' || text.length > MAX_INPUT_LENGTH) return null;

  const direct = normalizeCode(text);
  if (direct) return direct;

  // Link: sem esquema, o primeiro segmento é o host ("velt.app/invite/ABC234").
  if (/\s/.test(text)) return null;
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(text);
  let url: URL;
  try {
    url = new URL(hasScheme ? text : `https://${text}`);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;

  const segments = url.pathname.split('/').filter((s) => s !== '');
  if (segments.length < 2 || segments[segments.length - 2].toLowerCase() !== 'invite') return null;
  let last: string;
  try {
    last = decodeURIComponent(segments[segments.length - 1]);
  } catch {
    return null;
  }
  return normalizeCode(last);
}
