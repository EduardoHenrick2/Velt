// client/src/services/authValidation.ts
//
// Validação dos formulários de login e cadastro. As regras espelham o servidor
// (protocol.md, "Regras dos campos"); o servidor revalida tudo. Sem dependências
// para os testes (node --test) importarem direto.

const USERNAME_PATTERN = /^[A-Za-z0-9_.-]+$/;
// Simples de propósito: só pega erro de digitação. Quem decide é o servidor.
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const USERNAME_MIN = 3;
export const USERNAME_MAX = 32;
export const PASSWORD_MIN = 8;
export const PASSWORD_MAX_BYTES = 72;
export const EMAIL_MAX = 254;

export function validateUsername(value: string): string | null {
  const username = value.trim();
  if (username.length < USERNAME_MIN || username.length > USERNAME_MAX) {
    return `Use de ${USERNAME_MIN} a ${USERNAME_MAX} caracteres.`;
  }
  if (!USERNAME_PATTERN.test(username)) return 'Só letras, números, _ . e -.';
  return null;
}

export function validateEmail(value: string): string | null {
  const email = value.trim();
  if (email.length > EMAIL_MAX || !EMAIL_PATTERN.test(email)) return 'Informe um e-mail válido.';
  return null;
}

/** Tamanho como o servidor mede: bytes UTF-8 (limite do bcrypt), não caracteres. */
export function validatePassword(value: string): string | null {
  const bytes = new TextEncoder().encode(value).length;
  if (bytes < PASSWORD_MIN) return `A senha precisa ter pelo menos ${PASSWORD_MIN} caracteres.`;
  if (bytes > PASSWORD_MAX_BYTES) {
    return `A senha pode ter no máximo ${PASSWORD_MAX_BYTES} bytes (acentos e emojis contam mais de um).`;
  }
  return null;
}

export function validateServerName(value: string): string | null {
  const name = value.trim();
  if (name.length < 1) return 'Dê um nome ao servidor.';
  if ([...name].length > 64) return 'O nome pode ter no máximo 64 caracteres.';
  return null;
}
