// client/src/types/api.ts
//
// Contrato REST do Velt. Espelha docs/protocol.md ("HTTP: API REST") e
// server/internal/models. Qualquer mudança aqui exige mudar o protocol.md primeiro.

export interface AuthUser {
  id: string;
  username: string;
  email: string;
  avatarUrl: string | null;
  createdAt: string;
  /** Versão dos termos aceita no cadastro (LGPD); null em contas anteriores ao aceite. */
  termsVersion?: string | null;
  /** Quando o aceite foi registrado (RFC3339, relógio do servidor). */
  termsAcceptedAt?: string | null;
}

export interface AuthResponse {
  /** Access token (JWT, ~15 min). */
  token: string;
  /** Refresh token da sessão (protocol.md, "Sessão e renovação"). Opcional: servidores antigos não mandam. */
  refreshToken?: string;
  /** Validade do access token (RFC3339). */
  expiresAt?: string;
  user: AuthUser;
}

export type ServerRole = 'owner' | 'admin' | 'member';

export type ChannelType = 'text' | 'voice';

export interface Channel {
  id: string;
  serverId: string;
  name: string;
  type: ChannelType;
  position: number;
}

export interface ServerSummary {
  id: string;
  name: string;
  ownerId: string;
  iconUrl: string | null;
  role: ServerRole;
  createdAt: string;
  /** Só vem na resposta de criação do servidor. */
  channels?: Channel[];
}

/** Limites de entrada, iguais aos do servidor (protocol.md, "Regras dos campos"). */
export const LIMITS = {
  usernameMin: 3,
  usernameMax: 32,
  passwordMin: 8,
  passwordMaxBytes: 72,
  serverNameMax: 64,
} as const;

/** Convite para entrar num servidor (protocol.md, "Convites"). */
export interface Invite {
  code: string;
  /** Link completo para compartilhar (APP_URL do servidor + /invite/código). */
  url: string;
  serverId: string;
  expiresAt: string;
  /** null = uso ilimitado. */
  maxUses: number | null;
  usesCount: number;
  createdAt: string;
}

/** O que qualquer pessoa com o código vê do servidor, antes de entrar. */
export interface InvitePreview {
  id: string;
  name: string;
  iconUrl: string | null;
}

export interface AcceptInviteResponse {
  server: ServerSummary;
  alreadyMember: boolean;
}

/** Membro online do servidor. */
export interface Member {
  userId: string;
  username: string;
  avatarUrl: string | null;
  role: ServerRole;
  status: 'online';
}

export interface CreateInviteOptions {
  /** 1 a 720. Padrão do servidor: 24. */
  expiresInHours?: number;
  /** 1 a 1000. Ausente = ilimitado. */
  maxUses?: number;
}

/** Resposta de POST /api/channels/{id}/livekit-token (Fase 3 SFU). */
export interface LiveKitTokenResponse {
  token: string;
  url: string;
  room: string;
}