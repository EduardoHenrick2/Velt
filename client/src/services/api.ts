// client/src/services/api.ts
//
// Cliente da API REST (/api/*) do servidor Velt. Contrato:
// docs/protocol.md ("HTTP: API REST"). O endereço é o mesmo do servidor de
// sinalização, com ws→http e wss→https.

import type {
  AcceptInviteResponse,
  AuthResponse,
  AuthUser,
  Channel,
  CreateInviteOptions,
  Invite,
  InvitePreview,
  LiveKitTokenResponse,
  Member,
  ServerSummary,
} from '../types/api';
import type { ChannelMessage, MessagesPage } from '../types/channelChat';
import { parseMessagesPage, parseSentMessage } from './channelChat';
import { signalingHttpUrl } from './webrtcConfig';

/** Erro de uma chamada à API. `status` 0 = sem resposta (rede, CORS, servidor fora do ar). */
export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

let unauthorizedHandler: (() => void) | null = null;

/**
 * Renova o access token quando uma chamada autenticada recebe 401: recebe o
 * token recusado e devolve o novo, ou null se a sessão acabou.
 */
let tokenRefresher: ((staleToken: string) => Promise<string | null>) | null = null;

/** Registra quem renova a sessão (useAuth). null desliga. */
export function setTokenRefresher(refresher: ((staleToken: string) => Promise<string | null>) | null): void {
  tokenRefresher = refresher;
}

/**
 * Registra o que fazer quando o servidor recusa o token de uma chamada
 * autenticada (vencido, conta apagada, segredo trocado): em geral, sair.
 */
export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

const NETWORK_ERROR = 'Não foi possível falar com o servidor. Confira a conexão e tente de novo.';
const REQUEST_TIMEOUT_MS = 15_000;

interface RequestOptions {
  token?: string;
  /** Corpo JSON. */
  body?: unknown;
  /** Corpo multipart (upload). O navegador põe o Content-Type com o boundary. */
  form?: FormData;
  signal?: AbortSignal;
}

function errorMessage(body: unknown, status: number): string {
  if (typeof body === 'object' && body !== null) {
    const message = (body as Record<string, unknown>)['error'];
    if (typeof message === 'string' && message !== '') return message;
  }
  return status === 429 ? 'Muitas tentativas. Aguarde um pouco.' : `Erro ${status} no servidor.`;
}

type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

async function request<T>(method: HttpMethod, path: string, options: RequestOptions = {}): Promise<T> {
  try {
    return await requestOnce<T>(method, path, options);
  } catch (error) {
    // 401 numa chamada autenticada: renova UMA vez e repete com o token novo.
    if (!(error instanceof ApiError) || error.status !== 401 || !options.token || !tokenRefresher) {
      if (error instanceof ApiError && error.status === 401 && options.token) unauthorizedHandler?.();
      throw error;
    }
    let fresh: string | null = null;
    try {
      fresh = await tokenRefresher(options.token);
    } catch {
      fresh = null;
    }
    if (!fresh || fresh === options.token) {
      unauthorizedHandler?.();
      throw error;
    }
    try {
      return await requestOnce<T>(method, path, { ...options, token: fresh });
    } catch (retryError) {
      if (retryError instanceof ApiError && retryError.status === 401) unauthorizedHandler?.();
      throw retryError;
    }
  }
}

async function requestOnce<T>(method: HttpMethod, path: string, options: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (options.token) headers['Authorization'] = `Bearer ${options.token}`;
  if (options.body !== undefined && options.form === undefined) headers['Content-Type'] = 'application/json';

  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;

  let response: Response;
  try {
    response = await fetch(signalingHttpUrl(path), {
      method,
      headers,
      body: options.form ?? (options.body === undefined ? undefined : JSON.stringify(options.body)),
      signal,
    });
  } catch (error) {
    if (options.signal?.aborted) throw error; // cancelamento pedido por quem chamou
    throw new ApiError(0, NETWORK_ERROR);
  }

  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok) {
    // 401 em chamada autenticada é tratado em request() (renovação + nova tentativa).
    throw new ApiError(response.status, errorMessage(payload, response.status));
  }
  return payload as T;
}

/** Arquivo baixado da API (export do chat). */
export interface DownloadedFile {
  blob: Blob;
  /** Nome sugerido pelo servidor (Content-Disposition), já seguro. */
  filename: string;
}

/** Nome do arquivo no Content-Disposition (filename= simples; o servidor já o sanitiza). */
export function filenameFromDisposition(header: string | null, fallback: string): string {
  const match = header ? /filename="([^"]+)"/.exec(header) : null;
  const name = match?.[1] ?? '';
  // Defesa extra: nunca caminhos nem caracteres estranhos no nome salvo.
  return /^[A-Za-z0-9._-]{1,120}$/.test(name) && !name.includes('..') ? name : fallback;
}

/** GET autenticado que devolve um arquivo (não JSON). 401: renova uma vez e repete. */
async function download(path: string, token: string, fallbackName: string): Promise<DownloadedFile> {
  const attempt = async (bearer: string): Promise<Response> => {
    try {
      return await fetch(signalingHttpUrl(path), {
        headers: { Authorization: `Bearer ${bearer}` },
        signal: AbortSignal.timeout(120_000),
      });
    } catch {
      throw new ApiError(0, NETWORK_ERROR);
    }
  };
  let response = await attempt(token);
  if (response.status === 401 && tokenRefresher) {
    const fresh = await tokenRefresher(token).catch(() => null);
    if (fresh && fresh !== token) response = await attempt(fresh);
  }
  if (!response.ok) {
    let payload: unknown = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
    if (response.status === 401) unauthorizedHandler?.();
    throw new ApiError(response.status, errorMessage(payload, response.status));
  }
  return {
    blob: await response.blob(),
    filename: filenameFromDisposition(response.headers.get('Content-Disposition'), fallbackName),
  };
}

function isAuthResponse(value: unknown): value is AuthResponse {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  const user = v['user'];
  return (
    typeof v['token'] === 'string' &&
    typeof user === 'object' &&
    user !== null &&
    typeof (user as Record<string, unknown>)['id'] === 'string' &&
    typeof (user as Record<string, unknown>)['username'] === 'string'
  );
}

async function authenticate(path: string, body: Record<string, string>): Promise<AuthResponse> {
  const result = await request<unknown>('POST', path, { body });
  if (!isAuthResponse(result)) throw new ApiError(502, 'Resposta inesperada do servidor.');
  return result;
}

export const api = {
  /** Versão vigente dos termos de uso, para enviar em register quando a pessoa aceitar. */
  terms: async (signal?: AbortSignal): Promise<string> =>
    (await request<{ version: string }>('GET', '/api/terms', { signal })).version,

  /** termsVersion: versão aceita (api.terms). Opcional enquanto a tela de aceite não existe. */
  register: (username: string, email: string, password: string, termsVersion?: string): Promise<AuthResponse> =>
    authenticate('/api/auth/register', termsVersion ? { username, email, password, termsVersion } : { username, email, password }),

  login: (email: string, password: string): Promise<AuthResponse> =>
    authenticate('/api/auth/login', { email, password }),

  /**
   * POST /api/auth/refresh: troca o refresh token por um par novo (o antigo
   * deixa de valer). 401 = sessão acabou (vencida, revogada ou reusada).
   * Chame só por createSessionRefresher, que serializa entre abas.
   */
  refresh: (refreshToken: string): Promise<AuthResponse> => authenticate('/api/auth/refresh', { refreshToken }),

  /** POST /api/auth/logout: revoga a sessão no servidor (sempre 204). */
  logout: async (refreshToken: string): Promise<void> => {
    await request<null>('POST', '/api/auth/logout', { body: { refreshToken } });
  },

  me: async (token: string, signal?: AbortSignal): Promise<AuthUser> =>
    (await request<{ user: AuthUser }>('GET', '/api/me', { token, signal })).user,

  /**
   * PUT /api/me/avatar: envia a foto de perfil (campo multipart `avatar`).
   * PNG, JPG ou GIF até 5 MB; o servidor recorta, reduz para 256×256 e tira
   * os metadados. Erros vêm como ApiError com a mensagem em pt-BR (413
   * "imagem maior que 5 MB", 415 "formato não suportado, use PNG, JPG ou GIF",
   * 400 imagem inválida, 429 trocas demais). `user.avatarUrl` pode ser um
   * caminho (/api/users/{id}/avatar?v=...): resolva com resolveAvatarSrc.
   */
  uploadAvatar: async (token: string, file: Blob): Promise<{ user: AuthUser }> => {
    const form = new FormData();
    form.append('avatar', file);
    return request<{ user: AuthUser }>('PUT', '/api/me/avatar', { token, form });
  },

  /** DELETE /api/me/avatar: remove a foto enviada; volta à do Google, ou a nenhuma. */
  deleteAvatar: (token: string): Promise<{ user: AuthUser }> =>
    request<{ user: AuthUser }>('DELETE', '/api/me/avatar', { token }),

  listServers: async (token: string, signal?: AbortSignal): Promise<ServerSummary[]> =>
    (await request<{ servers: ServerSummary[] }>('GET', '/api/servers', { token, signal })).servers,

  createServer: async (token: string, name: string): Promise<ServerSummary> =>
    (await request<{ server: ServerSummary }>('POST', '/api/servers', { token, body: { name } })).server,

  /**
   * PATCH /api/servers/{id}: renomeia o servidor. Só o dono (403 para membro e
   * admin, 404 para quem não é membro). `name`: 1 a 64 caracteres.
   * Os membros online recebem `server_update` pela presença.
   */
  updateServer: async (token: string, serverId: string, changes: { name: string }): Promise<ServerSummary> =>
    (
      await request<{ server: ServerSummary }>('PATCH', `/api/servers/${encodeURIComponent(serverId)}`, {
        token,
        body: { name: changes.name },
      })
    ).server,

  /**
   * DELETE /api/servers/{id}: exclui o servidor com canais, mensagens e
   * convites, sem volta. Só o dono. Quem estiver numa chamada dele é
   * desconectado com 4007.
   */
  deleteServer: async (token: string, serverId: string): Promise<void> => {
    await request<null>('DELETE', `/api/servers/${encodeURIComponent(serverId)}`, { token });
  },

  listMembers: async (token: string, serverId: string, signal?: AbortSignal): Promise<Member[]> =>
    (
      await request<{ members: Member[] }>('GET', `/api/servers/${encodeURIComponent(serverId)}/members`, {
        token,
        signal,
      })
    ).members,

  createInvite: async (token: string, serverId: string, options: CreateInviteOptions): Promise<Invite> =>
    (
      await request<{ invite: Invite }>('POST', `/api/servers/${encodeURIComponent(serverId)}/invite`, {
        token,
        body: options,
      })
    ).invite,

  listInvites: async (token: string, serverId: string, signal?: AbortSignal): Promise<Invite[]> =>
    (
      await request<{ invites: Invite[] }>('GET', `/api/servers/${encodeURIComponent(serverId)}/invites`, {
        token,
        signal,
      })
    ).invites,

  revokeInvite: async (token: string, code: string): Promise<void> => {
    await request<null>('DELETE', `/api/invites/${encodeURIComponent(code)}`, { token });
  },

  /** Pública: serve para mostrar o servidor antes do login. Não usa o convite. */
  previewInvite: async (code: string, signal?: AbortSignal): Promise<InvitePreview> =>
    (await request<{ server: InvitePreview }>('GET', `/api/invites/${encodeURIComponent(code)}`, { signal })).server,

  acceptInvite: (token: string, code: string): Promise<AcceptInviteResponse> =>
    request<AcceptInviteResponse>('POST', `/api/invites/${encodeURIComponent(code)}/accept`, { token }),

  listChannels: async (token: string, serverId: string, signal?: AbortSignal): Promise<Channel[]> =>
    (
      await request<{ channels: Channel[] }>('GET', `/api/servers/${encodeURIComponent(serverId)}/channels`, {
        token,
        signal,
      })
    ).channels,
  /**
   * Uma página do histórico de um canal de texto, da mais antiga para a mais
   * recente. Sem `before`, a página mais recente; com ele, a que vem antes do cursor.
   */
  listMessages: async (
    token: string,
    channelId: string,
    options: { before?: string | null; limit?: number; signal?: AbortSignal } = {},
  ): Promise<MessagesPage> => {
    const query = new URLSearchParams();
    if (options.limit !== undefined) query.set('limit', String(options.limit));
    if (options.before) query.set('before', options.before);
    const suffix = query.size > 0 ? `?${query.toString()}` : '';
    const page = parseMessagesPage(
      await request<unknown>('GET', `/api/channels/${encodeURIComponent(channelId)}/messages${suffix}`, {
        token,
        signal: options.signal,
      }),
    );
    if (!page) throw new ApiError(502, 'Resposta inesperada do servidor.');
    return page;
  },
  /**
   * GET /api/channels/{id}/messages/export?format=json: o histórico inteiro do
   * canal (texto ou voz) como arquivo JSON. Só membros (404 para os demais).
   * 429 (limite por hora) vem como ApiError com a mensagem do servidor.
   */
  exportChannelMessages: (token: string, channelId: string): Promise<DownloadedFile> =>
    download(`/api/channels/${encodeURIComponent(channelId)}/messages/export?format=json`, token, 'velt-conversa.json'),

  /** Envia uma mensagem. O mesmo texto também chega a todos pelo WebSocket (inclusive a quem enviou). */
  sendMessage: async (token: string, channelId: string, content: string): Promise<ChannelMessage> => {
    const message = parseSentMessage(
      await request<unknown>('POST', `/api/channels/${encodeURIComponent(channelId)}/messages`, {
        token,
        body: { content },
      }),
    );
    if (!message) throw new ApiError(502, 'Resposta inesperada do servidor.');
    return message;
  },

  /**
   * POST /api/channels/{id}/livekit-token: solicita JWT LiveKit SFU para o canal
   * de voz. Retorna 503 quando o servidor não está com LiveKit configurado.
   */
  getLiveKitToken: (token: string, channelId: string, signal?: AbortSignal): Promise<LiveKitTokenResponse> =>
    request<LiveKitTokenResponse>('POST', `/api/channels/${encodeURIComponent(channelId)}/livekit-token`, {
      token,
      signal,
    }),
};
