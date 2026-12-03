// client/src/services/activeSpeaker.ts
//
// Quem fica no tile principal do palco (T29, audio-level switching), a partir
// de quem está falando agora (voiceActivity). Com histerese para não piscar:
// - só vira destaque quem fala sem parar há pelo menos MIN_SPEAK_MS;
// - depois de uma troca, a próxima só acontece MIN_SWITCH_MS depois;
// - silêncio não tira ninguém do destaque (o último falante continua);
// - você mesmo nunca vira destaque (ninguém quer se ver em tela cheia).
// Puro (relógio por parâmetro), para o node --test.

/** Falando sem parar por este tempo para virar destaque. */
export const MIN_SPEAK_MS = 1_500;
/** Intervalo mínimo entre duas trocas de destaque. */
export const MIN_SWITCH_MS = 3_000;

export interface ActiveSpeakerState {
  /** userId em destaque; null = ninguém ainda (grade normal). */
  featured: string | null;
  /** Quando o destaque atual começou (ms). */
  featuredSince: number;
  /** userId → desde quando está falando sem parar (ms). Só quem fala agora. */
  speakingSince: Readonly<Record<string, number>>;
}

export const INITIAL_SPEAKER_STATE: ActiveSpeakerState = Object.freeze({
  featured: null,
  featuredSince: 0,
  speakingSince: Object.freeze({}),
}) as ActiveSpeakerState;

export interface SpeakerInput {
  /** Quem está falando agora. */
  speaking: ReadonlySet<string>;
  /** Participantes da sala, na ordem da tela (desempate estável). */
  participants: readonly string[];
  /** Você (nunca vira destaque). */
  selfId: string;
  now: number;
}

/**
 * Próximo estado. Chamar quando alguém começa/para de falar e periodicamente
 * (a cada ~500 ms) enquanto há alguém falando, para os prazos vencerem.
 */
export function nextActiveSpeaker(state: ActiveSpeakerState, input: SpeakerInput): ActiveSpeakerState {
  const { speaking, participants, selfId, now } = input;
  const present = new Set(participants);

  // Atualiza "falando desde": mantém o início de quem continua, marca quem começou agora.
  const speakingSince: Record<string, number> = {};
  for (const id of speaking) {
    if (!present.has(id)) continue;
    speakingSince[id] = state.speakingSince[id] ?? now;
  }

  // Quem pode virar destaque: outra pessoa, falando há tempo suficiente.
  const candidates = Object.entries(speakingSince)
    .filter(([id, since]) => id !== selfId && now - since >= MIN_SPEAK_MS)
    .sort(
      ([a, sinceA], [b, sinceB]) =>
        // Quem fala há mais tempo primeiro; empate: ordem da tela.
        sinceA - sinceB || participants.indexOf(a) - participants.indexOf(b),
    )
    .map(([id]) => id);

  let { featured, featuredSince } = state;
  const featuredGone = featured !== null && (!present.has(featured) || featured === selfId);
  if (featuredGone) {
    featured = null;
    featuredSince = 0;
  }

  const best = candidates[0];
  if (best !== undefined && best !== featured) {
    const currentStillTalking = featured !== null && candidates.includes(featured);
    const canSwitch = featured === null || now - featuredSince >= MIN_SWITCH_MS;
    // Empate com quem já está em destaque: fica quem está (não pisca).
    if (canSwitch && !(currentStillTalking && speakingSince[featured!] === speakingSince[best])) {
      featured = best;
      featuredSince = now;
    }
  }

  return { featured, featuredSince, speakingSince };
}
