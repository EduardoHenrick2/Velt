// Lógica pura do Avatar (sem DOM). Módulo folha para rodar no `node --test`.
// A regra de iniciais é a de serverInitials (ServerSidebar) e a do mockup v4:
// "Ana" → "AN", "Servidor 1" → "S1", "Dunardo12" → "DU".

/** Até duas letras: uma de cada uma das duas primeiras palavras, ou as duas primeiras de uma palavra só. */
export function initialsFor(name: string): string {
  const words = name.trim().replace(/^@+/, '').split(/\s+/).filter(Boolean);
  if (words.length === 0) return '?';
  // Espalhar em array respeita emojis e acentos compostos (não parte um par substituto).
  const first = [...words[0]];
  const letters = words.length > 1 ? `${first[0]}${[...words[1]][0]}` : first.slice(0, 2).join('');
  return letters.toLocaleUpperCase('pt-BR');
}

/**
 * Índice estável de cor para um nome (0..count-1): a mesma pessoa tem sempre a
 * mesma cor, em qualquer tela e sessão. Ignora caixa e espaços nas pontas.
 */
export function avatarColorIndex(name: string, count: number): number {
  if (count <= 0) throw new RangeError('count precisa ser > 0');
  const key = name.trim().toLocaleLowerCase('pt-BR');
  let hash = 0;
  for (const ch of key) hash = (hash * 31 + (ch.codePointAt(0) ?? 0)) >>> 0;
  return hash % count;
}

// --- Foto ------------------------------------------------------------------

/** Tamanho máximo da foto de perfil (igual a AVATAR_MAX_MB da copy e ao backend). */
export const AVATAR_MAX_BYTES = 5 * 1024 * 1024;
/** Tipos aceitos no upload: os mesmos do backend (PNG, JPEG, GIF; a stdlib do Go não decodifica WebP). */
export const AVATAR_MIME_TYPES: readonly string[] = ['image/png', 'image/jpeg', 'image/gif'];

const DATA_IMAGE = /^data:image\/(png|jpeg|webp|gif);base64,/i;

/**
 * URL utilizável num <img> de avatar, ou null para cair nas iniciais.
 * Aceita http(s), data:image (png/jpeg/webp/gif em base64), blob: (prévia do
 * upload) e caminhos do servidor (/media/...), que são resolvidos contra
 * `apiBase` (a origem HTTP da API). Recusa o resto (javascript:, data:text/html...).
 */
export function resolveAvatarSrc(src: string | null | undefined, apiBase: string): string | null {
  const value = src?.trim() ?? '';
  if (value === '') return null;
  if (/^https?:\/\//i.test(value)) return value;
  if (DATA_IMAGE.test(value)) return value;
  if (/^blob:/i.test(value)) return value;
  if (value.startsWith('/') && !value.startsWith('//')) {
    try {
      const url = new URL(value, apiBase);
      return url.protocol === 'http:' || url.protocol === 'https:' ? url.toString() : null;
    } catch {
      return null;
    }
  }
  return null;
}

/** Lado máximo aceito pelo servidor (protocol.md, "Avatar"): 2048 passa, 2049 não. */
export const AVATAR_MAX_DIMENSION = 2048;

export interface ImageSize {
  width: number;
  height: number;
}

/**
 * Tamanho para enviar a foto: o mesmo, se já couber em `max`×`max`; senão,
 * reduzido mantendo a proporção, com o lado maior igual a `max`. Nunca amplia
 * e nunca devolve menos de 1 px. Medidas inválidas (0, negativas, NaN) voltam
 * como estão, com `resized: false`: o servidor decide.
 */
export function fitWithin(size: ImageSize, max: number = AVATAR_MAX_DIMENSION): ImageSize & { resized: boolean } {
  const { width, height } = size;
  if (!(width > 0) || !(height > 0) || !Number.isFinite(width) || !Number.isFinite(height)) {
    return { width, height, resized: false };
  }
  if (width <= max && height <= max) return { width, height, resized: false };
  const scale = max / Math.max(width, height);
  return {
    width: Math.min(max, Math.max(1, Math.round(width * scale))),
    height: Math.min(max, Math.max(1, Math.round(height * scale))),
    resized: true,
  };
}

export type AvatarFileCheck = { ok: true } | { ok: false; reason: 'type' | 'size' | 'empty' };

/** Valida o arquivo escolhido ANTES de enviar: PNG, JPEG ou GIF, até 5 MB. */
export function validateAvatarFile(file: { type: string; size: number }): AvatarFileCheck {
  if (!AVATAR_MIME_TYPES.includes(file.type.toLowerCase())) return { ok: false, reason: 'type' };
  if (file.size <= 0) return { ok: false, reason: 'empty' };
  if (file.size > AVATAR_MAX_BYTES) return { ok: false, reason: 'size' };
  return { ok: true };
}
