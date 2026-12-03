// client/src/lib/stageLayout.ts
//
// Layout do palco da chamada (T29): grade, destaque de quem fala ou tela
// compartilhada. A lista de tiles é SEMPRE a mesma, na mesma ordem, com o
// userId como chave: trocar de modo muda só o tamanho/posição (CSS), nunca
// desmonta um tile. Desmontar recriaria o <video> (pisca a imagem e corta o
// áudio de quem está falando). Puro, para o node --test.

export type StageMode = 'grid' | 'spotlight' | 'screen';

/** 'cell' = grade normal; 'main' = falante em destaque; 'thumb' = faixa; 'hidden' = fora de vista (o áudio continua). */
export type TileSize = 'cell' | 'main' | 'thumb' | 'hidden';

export interface StageLayout {
  mode: StageMode;
  tiles: Array<{ userId: string; size: TileSize }>;
}

/** A partir de quantas pessoas o palco destaca quem fala (com 2, a grade já mostra os dois grandes). */
export const SPOTLIGHT_MIN_PARTICIPANTS = 3;

export interface StageInput {
  /** Participantes na ordem da tela (você primeiro). */
  participantIds: readonly string[];
  /** Falante em destaque (services/activeSpeaker); null = ninguém. */
  featuredSpeaker: string | null;
  /** Há tela compartilhada no palco. */
  hasScreen: boolean;
}

export function stageLayout({ participantIds, featuredSpeaker, hasScreen }: StageInput): StageLayout {
  if (hasScreen) {
    return { mode: 'screen', tiles: participantIds.map((userId) => ({ userId, size: 'hidden' })) };
  }
  const spotlight =
    participantIds.length >= SPOTLIGHT_MIN_PARTICIPANTS &&
    featuredSpeaker !== null &&
    participantIds.includes(featuredSpeaker);
  if (!spotlight) {
    return { mode: 'grid', tiles: participantIds.map((userId) => ({ userId, size: 'cell' })) };
  }
  return {
    mode: 'spotlight',
    tiles: participantIds.map((userId) => ({ userId, size: userId === featuredSpeaker ? 'main' : 'thumb' })),
  };
}
