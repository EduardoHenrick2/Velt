// client/src/services/signalingUrl.ts
//
// URL de conexão com o servidor de sinalização e regras da senha da sala
// (.kiro/specs/protocol.md, "Connection Handshake" e "Senha da sala").
// Sem dependências: os testes (node --test) importam este arquivo direto.

/** Limite do servidor para `password`, em bytes UTF-8. */
export const MAX_PASSWORD_BYTES = 64;

/** Tamanho da senha como o servidor mede: bytes UTF-8, não caracteres. */
export function passwordByteLength(password: string): number {
  return new TextEncoder().encode(password).length;
}

/**
 * Valida a senha antes de conectar. Retorna a mensagem de erro, ou null se
 * estiver ok. Vazia é válida (sala aberta). A senha não é aparada: o servidor
 * compara exatamente o que foi digitado.
 */
export function validateRoomPassword(password: string): string | null {
  if (passwordByteLength(password) > MAX_PASSWORD_BYTES) {
    return `A senha pode ter no máximo ${MAX_PASSWORD_BYTES} bytes (acentos e emojis contam mais de um).`;
  }
  return null;
}

/**
 * Monta `ws://host/ws?room=...&userId=...&nickname=...[&password=...]` com
 * escape correto. Sem senha, o parâmetro nem aparece (cliente antigo e sala
 * aberta ficam idênticos no fio).
 */
export function buildSignalingUrl(
  baseUrl: string,
  room: string,
  userId: string,
  nickname: string,
  password = '',
  token = '',
): string {
  const url = new URL('/ws', baseUrl);
  url.searchParams.set('room', room);
  url.searchParams.set('userId', userId);
  url.searchParams.set('nickname', nickname);
  if (password !== '') url.searchParams.set('password', password);
  // Com token, o servidor usa a identidade da conta e ignora userId e nickname.
  if (token !== '') url.searchParams.set('token', token);
  return url.toString();
}

/** A mesma URL sem os valores da senha e do token, para logs. */
export function redactSignalingUrl(rawUrl: string): string {
  const url = new URL(rawUrl);
  if (url.searchParams.has('password')) url.searchParams.set('password', '***');
  if (url.searchParams.has('token')) url.searchParams.set('token', '***');
  return url.toString();
}
