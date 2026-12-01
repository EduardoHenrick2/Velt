// client/src/services/mediaAccess.ts
// Acesso a UM dispositivo de entrada por vez (microfone OU câmera), com o
// motivo da falha classificado para a interface. Pedir cada tipo separado é o
// que permite entrar sem webcam: a permissão da câmera só é pedida quando o
// usuário liga a câmera.

export type MediaInputKind = 'audioinput' | 'videoinput';

/**
 * - denied: permissão negada (usuário, política ou navegador).
 * - notfound: nenhum dispositivo desse tipo (ou o escolhido não existe mais).
 * - busy: o sistema não conseguiu abrir (em uso por outro app, driver).
 * - insecure: sem getUserMedia (página fora de HTTPS/localhost).
 * - disconnected: a track terminou sozinha (dispositivo removido).
 */
export type MediaIssueReason = 'denied' | 'notfound' | 'busy' | 'insecure' | 'disconnected' | 'error';

export type GetUserMedia = (constraints: MediaStreamConstraints) => Promise<MediaStream>;

export class MediaAccessError extends Error {
  readonly kind: MediaInputKind;
  readonly reason: MediaIssueReason;

  constructor(kind: MediaInputKind, reason: MediaIssueReason, cause?: unknown) {
    super(issueMessage(kind, reason), { cause });
    this.name = 'MediaAccessError';
    this.kind = kind;
    this.reason = reason;
  }
}

/** Motivo da falha a partir do erro do getUserMedia (DOMException.name). */
export function classifyMediaError(error: unknown): MediaIssueReason {
  if (error instanceof MediaAccessError) return error.reason;
  const name = error instanceof Error ? error.name : '';
  switch (name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'denied';
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'notfound';
    case 'NotReadableError':
    case 'AbortError':
      return 'busy';
    default:
      return 'error';
  }
}

const NOUN: Record<MediaInputKind, { name: string; none: string; it: string }> = {
  audioinput: { name: 'microfone', none: 'Nenhum microfone', it: 'o microfone' },
  videoinput: { name: 'câmera', none: 'Nenhuma câmera', it: 'a câmera' },
};

/** Mensagem curta para a interface: o que houve e o que fazer. */
export function issueMessage(kind: MediaInputKind, reason: MediaIssueReason): string {
  const { name, none, it } = NOUN[kind];
  switch (reason) {
    case 'denied':
      return `Permissão de ${name} negada. Libere o acesso nas configurações do navegador (ícone ao lado do endereço) e tente de novo.`;
    case 'notfound':
      return `${none} encontrad${kind === 'videoinput' ? 'a' : 'o'}. Conecte um dispositivo e tente de novo.`;
    case 'busy':
      return `Não foi possível abrir ${it}: pode estar em uso por outro aplicativo.`;
    case 'insecure':
      return 'Dispositivos indisponíveis neste contexto. Abra o Velt via HTTPS ou localhost.';
    case 'disconnected':
      return `${name[0].toUpperCase()}${name.slice(1)} desconectad${kind === 'videoinput' ? 'a' : 'o'}. Conecte de novo ou escolha outr${kind === 'videoinput' ? 'a' : 'o'}.`;
    default:
      return `Erro ao acessar ${it}.`;
  }
}

/**
 * Aviso sobre um dispositivo de entrada, mostrado no lobby e na sala.
 * `fallback` não é erro: o dispositivo escolhido sumiu e o padrão do sistema
 * entrou no lugar.
 */
export interface MediaIssue {
  kind: MediaInputKind;
  reason: MediaIssueReason | 'fallback';
  message: string;
  /** Instante do aviso (Date.now()): o mesmo motivo repetido reaparece na interface. */
  at: number;
}

export function mediaIssue(kind: MediaInputKind, reason: MediaIssue['reason']): MediaIssue {
  const message =
    reason === 'fallback'
      ? `${kind === 'videoinput' ? 'A câmera escolhida' : 'O microfone escolhido'} não está conectad${kind === 'videoinput' ? 'a' : 'o'}. Usando o padrão do sistema.`
      : issueMessage(kind, reason);
  return { kind, reason, message, at: Date.now() };
}

export interface AcquiredTrack {
  track: MediaStreamTrack;
  /** O dispositivo preferido não estava disponível e o padrão do sistema foi usado. */
  fellBack: boolean;
}

function firstTrack(stream: MediaStream, kind: MediaInputKind): MediaStreamTrack | undefined {
  return kind === 'audioinput' ? stream.getAudioTracks()[0] : stream.getVideoTracks()[0];
}

function request(kind: MediaInputKind, constraints: MediaTrackConstraints): MediaStreamConstraints {
  return kind === 'audioinput' ? { audio: constraints } : { video: constraints };
}

/**
 * Abre uma track de `kind`. Com `deviceId`, tenta exatamente esse dispositivo;
 * se ele não existe mais (desconectado), cai no padrão do sistema e avisa via
 * `fellBack`. Permissão negada não tenta de novo. Falhas viram MediaAccessError.
 */
export async function acquireTrack(
  getUserMedia: GetUserMedia | undefined,
  kind: MediaInputKind,
  deviceId: string | null,
  base: MediaTrackConstraints,
): Promise<AcquiredTrack> {
  if (!getUserMedia) throw new MediaAccessError(kind, 'insecure');

  const open = async (constraints: MediaTrackConstraints): Promise<MediaStreamTrack> => {
    const stream = await getUserMedia(request(kind, constraints));
    const track = firstTrack(stream, kind);
    // Só a track pedida interessa; qualquer outra é liberada na hora.
    for (const other of stream.getTracks()) if (other !== track) other.stop();
    if (!track) throw new MediaAccessError(kind, 'error');
    return track;
  };

  if (deviceId) {
    try {
      return { track: await open({ ...base, deviceId: { exact: deviceId } }), fellBack: false };
    } catch (error: unknown) {
      if (classifyMediaError(error) !== 'notfound') throw toAccessError(kind, error);
      console.warn(`[Velt] Media: preferred ${kind} ${deviceId} unavailable, using the default device`);
    }
  }
  try {
    return { track: await open(base), fellBack: deviceId !== null };
  } catch (error: unknown) {
    throw toAccessError(kind, error);
  }
}

function toAccessError(kind: MediaInputKind, error: unknown): MediaAccessError {
  if (error instanceof MediaAccessError) return error;
  console.error(`[Velt] Media: getUserMedia (${kind}) failed`, error);
  return new MediaAccessError(kind, classifyMediaError(error), error);
}
