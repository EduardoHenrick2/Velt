// client/src/lib/voiceOccupancy.ts
//
// Ocupação das salas de voz: a FONTE ÚNICA de "quantas pessoas estão na sala"
// fora da tela da chamada (cards do hub e da home, contador do canal de texto).
// Os dados vêm do evento de presença `voice_state` (servidor). Lógica pura, sem
// React, para o node --test.

export interface VoiceParticipant {
  userId: string;
  username: string;
  avatarUrl?: string | null;
}

/** channelId → quem está na sala, segundo o servidor. */
export type VoiceStateMap = ReadonlyMap<string, readonly VoiceParticipant[]>;

/** Quem é você e onde está a sua chamada (null = fora de chamada). */
export interface SelfInCall {
  userId: string;
  username: string;
  avatarUrl?: string | null;
  /** Sala da sua chamada ativa; null = sem chamada. */
  channelId: string | null;
}

/**
 * Participantes de uma sala. Corrige o atraso do evento só para você:
 * - acabou de entrar e o servidor ainda não avisou: você aparece (uma vez só);
 * - acabou de sair e o servidor ainda te lista: você some.
 * Os outros vêm exatamente como o servidor mandou.
 */
export function occupantsFor(
  voiceState: VoiceStateMap,
  channelId: string,
  self: SelfInCall | null,
): VoiceParticipant[] {
  const listed = voiceState.get(channelId) ?? [];
  if (!self) return [...listed];
  const others = listed.filter((p) => p.userId !== self.userId);
  if (self.channelId !== channelId) return others;
  const fromServer = listed.find((p) => p.userId === self.userId);
  const me: VoiceParticipant = fromServer ?? {
    userId: self.userId,
    username: self.username,
    avatarUrl: self.avatarUrl ?? null,
  };
  return [me, ...others];
}

/** Total de pessoas em chamada nas salas dadas (cada pessoa conta uma vez por sala). */
export function totalInVoice(
  voiceState: VoiceStateMap,
  channelIds: readonly string[],
  self: SelfInCall | null,
): number {
  return channelIds.reduce((sum, id) => sum + occupantsFor(voiceState, id, self).length, 0);
}

/** Prévia de quem está na sala para os cards (nome + foto). */
export interface RoomPreview {
  name: string;
  avatarUrl: string | null;
}

/**
 * Participantes → prévias dos cards. O voice_state não traz foto: busca a de
 * cada um na lista de membros online (por userId); sem ela, fica a do evento.
 */
export function toRoomPreviews(
  occupants: readonly VoiceParticipant[],
  members: readonly { userId: string; avatarUrl?: string | null }[],
): RoomPreview[] {
  const photos = new Map(members.map((m) => [m.userId, m.avatarUrl ?? null]));
  return occupants.map((p) => ({ name: p.username, avatarUrl: photos.get(p.userId) ?? p.avatarUrl ?? null }));
}
