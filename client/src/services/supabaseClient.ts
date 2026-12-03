// client/src/services/supabaseClient.ts
//
// Cliente leve e feature-flagged para Supabase (REST / Auth / Storage), sem
// dependência npm externa obrigatória para manter o build/CI offline funcional.
// Ativado apenas quando VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY estão definidos.

export interface SupabaseEnvSource {
  VITE_SUPABASE_URL?: string;
  VITE_SUPABASE_ANON_KEY?: string;
}

export interface SupabaseConfig {
  url: string;
  anonKey: string;
}

function readImportMetaEnv(): SupabaseEnvSource {
  const meta = import.meta as ImportMeta & { env?: SupabaseEnvSource };
  return meta.env ?? {};
}

function isValidHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

/**
 * Lê e valida a configuração do Supabase a partir de `import.meta.env` (ou de um
 * objeto injetado em testes). Retorna `null` quando a feature flag está desligada
 * ou incompleta.
 */
export function getSupabaseConfig(env: SupabaseEnvSource = readImportMetaEnv()): SupabaseConfig | null {
  const url = env.VITE_SUPABASE_URL?.trim() ?? '';
  const anonKey = env.VITE_SUPABASE_ANON_KEY?.trim() ?? '';
  if (!url || !anonKey || !isValidHttpUrl(url)) {
    return null;
  }
  return {
    url: url.replace(/\/+$/, ''),
    anonKey,
  };
}

/**
 * Feature flag principal do modo Supabase. Retorna `true` somente quando
 * `VITE_SUPABASE_URL` (http/https válido) e `VITE_SUPABASE_ANON_KEY` estão presentes.
 */
export function isSupabaseEnabled(env: SupabaseEnvSource = readImportMetaEnv()): boolean {
  return getSupabaseConfig(env) !== null;
}

/** Monta os headers padrão exigidos pelo API Gateway do Supabase (PostgREST / Storage / Auth). */
export function createSupabaseHeaders(
  anonKey: string,
  accessToken?: string,
): Record<string, string> {
  const headers: Record<string, string> = {
    apikey: anonKey,
    'Content-Type': 'application/json',
  };
  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  } else {
    headers.Authorization = `Bearer ${anonKey}`;
  }
  return headers;
}

/** Monta a URL para endpoints REST (`/rest/v1/...`) ou Auth (`/auth/v1/...`). */
export function buildSupabaseUrl(path: string, config?: SupabaseConfig | null): string | null {
  const resolved = config ?? getSupabaseConfig();
  if (!resolved) return null;
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return `${resolved.url}${normalizedPath}`;
}

/** Monta a URL pública de um objeto no Supabase Storage (ex.: bucket `avatars`). */
export function buildSupabasePublicStorageUrl(
  bucket: string,
  objectPath: string,
  config?: SupabaseConfig | null,
): string | null {
  const resolved = config ?? getSupabaseConfig();
  if (!resolved) return null;
  const cleanBucket = encodeURIComponent(bucket.replace(/^\/+|\/+$/g, ''));
  const cleanObject = objectPath
    .replace(/^\/+/, '')
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
  return `${resolved.url}/storage/v1/object/public/${cleanBucket}/${cleanObject}`;
}

/**
 * Executa uma chamada HTTP autenticada contra a API do Supabase quando a feature
 * flag está ativa. Lança erro se o Supabase não estiver configurado.
 */
export async function supabaseFetch(
  path: string,
  init: RequestInit = {},
  accessToken?: string,
  config?: SupabaseConfig | null,
): Promise<Response> {
  const resolved = config ?? getSupabaseConfig();
  if (!resolved) {
    throw new Error('Supabase não configurado: defina VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY.');
  }
  const url = buildSupabaseUrl(path, resolved);
  if (!url) {
    throw new Error('URL do Supabase inválida.');
  }
  const defaultHeaders = createSupabaseHeaders(resolved.anonKey, accessToken);
  const mergedHeaders = new Headers(defaultHeaders);
  if (init.headers) {
    const extra = new Headers(init.headers);
    extra.forEach((value, key) => {
      mergedHeaders.set(key, value);
    });
  }
  return fetch(url, {
    ...init,
    headers: mergedHeaders,
  });
}
