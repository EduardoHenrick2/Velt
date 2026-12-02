// client/src/components/PreCallLobby.tsx
import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { motion } from 'framer-motion';
import {
  Eye,
  EyeOff,
  LoaderCircle,
  Mic,
  MicOff,
  RotateCcw,
  TriangleAlert,
  Video,
  VideoOff,
  Volume2,
  AudioLines,
} from 'lucide-react';

import { useMediaDevices } from '../hooks/useMediaDevices';
import { cn } from '../lib/utils';
import type { MediaInputKind, MediaIssue } from '../services/mediaAccess';
import { MAX_PASSWORD_BYTES } from '../services/signalingUrl';
import { SUPPORTS_AUDIO_OUTPUT } from './DeviceSelector';
import { Avatar } from './ui/Avatar';
import { Button } from './ui/Button';
import { Chip } from './ui/Chip';
import { VeltLogo } from './ui/VeltLogo';

export type LobbyDeviceKind = MediaInputKind | 'audiooutput';

export interface PreCallLobbyProps {
  room: string;
  nickname: string;
  /** Senha da sala; vazia = sala aberta. Nunca é salva. */
  password: string;
  onRoomChange: (value: string) => void;
  onNicknameChange: (value: string) => void;
  onPasswordChange: (value: string) => void;
  onSubmit: () => void;
  isJoining: boolean;
  /** Erro da entrada (validação, senha recusada pelo servidor...). */
  error: string | null;

  /** Stream do preview: o mesmo que entra na sala (sem pedir permissão de novo). */
  stream: MediaStream | null;
  micOn: boolean;
  camOn: boolean;
  /** Abrindo o dispositivo (aguardando permissão/driver). */
  pending: Record<MediaInputKind, boolean>;
  /** Último problema de cada dispositivo (null = nenhum). */
  issues: Record<MediaInputKind, MediaIssue | null>;
  onToggleMic: () => void;
  onToggleCam: () => void;
  /** Dispositivo escolhido por tipo (null = padrão do sistema). */
  devices: Record<LobbyDeviceKind, string | null>;
  onDeviceChange: (kind: LobbyDeviceKind, deviceId: string | null) => void;
  /** Abre o teste de microfone e som. Ausente: o botão não aparece. */
  onOpenAudioTest?: () => void;
  /**
   * Entrada num canal de voz de um servidor. A sala é o canal e o apelido é o
   * nome da conta, então os dois campos ficam só para leitura, e a senha da sala
   * não existe (o acesso é por ser membro do servidor).
   */
  channel?: { serverName: string; channelName: string };
}

const MAX_FIELD_LENGTH = 64; // protocol.md, Connection Handshake

const inputClass =
  'h-control w-full rounded-sm border border-velt-text-muted bg-velt-bg-primary px-3 text-velt-body text-velt-text-primary ' +
  'placeholder:text-velt-text-secondary transition-colors duration-150 focus:border-velt-accent';

const selectClass =
  'h-control w-full appearance-none truncate rounded-sm border border-velt-text-muted bg-velt-bg-primary px-3 pr-8 text-velt-body sm:text-sm ' +
  'text-velt-text-primary transition-colors duration-150 hover:border-velt-accent focus:border-velt-accent ' +
  'disabled:cursor-not-allowed disabled:opacity-60';

const KIND_UI: Record<LobbyDeviceKind, { label: string; fallback: string; Icon: typeof Mic; feminine: boolean }> = {
  videoinput: { label: 'Câmera', fallback: 'Câmera', Icon: Video, feminine: true },
  audioinput: { label: 'Microfone', fallback: 'Microfone', Icon: Mic, feminine: false },
  audiooutput: { label: 'Saída de áudio', fallback: 'Alto-falante', Icon: Volume2, feminine: true },
};

type Tone = 'on' | 'off' | 'pending' | 'problem';

/** Estado legível de um dispositivo de entrada, para o badge e o resumo. */
export function deviceStatus(
  kind: MediaInputKind,
  on: boolean,
  pending: boolean,
  issue: MediaIssue | null,
): { text: string; tone: Tone } {
  const a = KIND_UI[kind].feminine ? 'a' : 'o';
  if (pending) return { text: 'Ligando...', tone: 'pending' };
  if (on) return { text: `Ligad${a}`, tone: 'on' };
  switch (issue?.reason) {
    case 'denied':
      return { text: 'Sem permissão', tone: 'problem' };
    case 'notfound':
      return { text: `Não encontrad${a}`, tone: 'problem' };
    case 'busy':
      return { text: 'Em uso', tone: 'problem' };
    case 'disconnected':
      return { text: `Desconectad${a}`, tone: 'problem' };
    case 'insecure':
    case 'error':
      return { text: 'Indisponível', tone: 'problem' };
    default:
      return { text: `Desligad${a}`, tone: 'off' };
  }
}

const TONE_CLASS: Record<Tone, string> = {
  on: 'velt-badge-success',
  off: 'velt-badge border border-velt-border text-velt-text-muted',
  pending: 'velt-badge-accent',
  problem: 'velt-badge-error',
};

/** Preview espelhado da câmera. Reanexa quando o stream muda de identidade (troca de dispositivo). */
function PreviewVideo({ stream }: { stream: MediaStream }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.srcObject = stream;
    void el.play().catch(() => undefined);
    return () => {
      el.srcObject = null;
    };
  }, [stream]);
  return (
    <video
      ref={ref}
      autoPlay
      playsInline
      muted
      aria-label="Pré-visualização da câmera"
      className="h-full w-full -scale-x-100 object-cover"
    />
  );
}

interface DeviceRowProps {
  kind: LobbyDeviceKind;
  list: MediaDeviceInfo[];
  value: string | null;
  onChange: (deviceId: string | null) => void;
  status?: { text: string; tone: Tone };
  disabled?: boolean;
  action?: ReactNode;
}

function DeviceRow({ kind, list, value, onChange, status, disabled = false, action }: DeviceRowProps) {
  const id = useId();
  const hintId = useId();
  const { label, fallback, Icon } = KIND_UI[kind];
  const ofKind = list.filter((d) => d.kind === kind);
  const options = ofKind.filter((d) => d.deviceId !== '' && d.deviceId !== 'default');
  // Sem permissão o navegador lista o tipo, mas sem id nem nome.
  const hidden = options.length === 0 && ofKind.length > 0;
  const missing = value !== null && options.length > 0 && !options.some((d) => d.deviceId === value);
  const selected = value !== null && options.some((d) => d.deviceId === value) ? value : '';

  let hint: string | null = null;
  if (missing) hint = 'O dispositivo escolhido não está conectado. Será usado o padrão do sistema.';
  else if (hidden && kind !== 'audiooutput') hint = `Ligue ${kind === 'videoinput' ? 'a câmera' : 'o microfone'} para ver a lista.`;
  else if (ofKind.length === 0 && list.length > 0) hint = 'Nenhum dispositivo encontrado.';

  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={id} className="flex items-center gap-2 text-sm text-velt-text-secondary">
          <Icon className="h-4 w-4" aria-hidden="true" />
          {label}
        </label>
        {status && (
          <span className={cn(TONE_CLASS[status.tone], 'font-mono text-[11px]')} data-device-status={kind}>
            {status.tone === 'pending' && <LoaderCircle className="mr-1 h-3 w-3 animate-spin" aria-hidden="true" />}
            {status.text}
          </span>
        )}
      </div>
      <div className="flex gap-2">
        <div className="relative min-w-0 flex-1">
          <select
            id={id}
            className={selectClass}
            value={selected}
            disabled={disabled || options.length === 0}
            aria-describedby={hint ? hintId : undefined}
            onChange={(e) => onChange(e.target.value === '' ? null : e.target.value)}
          >
            <option value="">Padrão do sistema</option>
            {options.map((device, index) => (
              <option key={device.deviceId} value={device.deviceId}>
                {device.label || `${fallback} ${index + 1}`}
              </option>
            ))}
          </select>
          <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-velt-text-muted" aria-hidden="true">
            ▾
          </span>
        </div>
        {action}
      </div>
      {hint && (
        <p id={hintId} className="text-xs text-velt-text-muted">
          {hint}
        </p>
      )}
    </div>
  );
}

/** Botão redondo de ligar/desligar sobre o preview (rótulo fixo + aria-pressed). */
function ToggleButton({
  label,
  on,
  pending,
  problem,
  onClick,
  IconOn,
  IconOff,
}: {
  label: string;
  on: boolean;
  pending: boolean;
  problem: boolean;
  onClick: () => void;
  IconOn: typeof Mic;
  IconOff: typeof Mic;
}) {
  const Icon = on ? IconOn : IconOff;
  return (
    <Button
      size="icon"
      variant={on ? 'secondary' : 'off'}
      aria-label={label}
      aria-pressed={on}
      aria-busy={pending || undefined}
      onClick={onClick}
      disabled={pending}
      className={cn('relative h-12 w-12 rounded-full sm:h-12 sm:w-12', on && 'text-velt-accent')}
    >
      {pending ? <LoaderCircle className="animate-spin" aria-hidden="true" /> : <Icon aria-hidden="true" />}
      {problem && !pending && (
        <span className="absolute -right-0.5 -top-0.5 h-3 w-3 rounded-full border-2 border-velt-bg-secondary bg-velt-warning" aria-hidden="true" />
      )}
    </Button>
  );
}

/**
 * Lobby pré-chamada: identificação (sala, apelido, senha), preview da câmera,
 * escolha de dispositivos e ligar/desligar microfone e câmera antes de entrar.
 *
 * Nada liga sozinho além do que o usuário escolheu (a câmera começa desligada
 * na primeira vez). Sem permissão ou sem dispositivo, dá para entrar mesmo
 * assim e ligar depois, já na sala.
 */
export function PreCallLobby({
  room,
  nickname,
  password,
  onRoomChange,
  onNicknameChange,
  onPasswordChange,
  onSubmit,
  isJoining,
  error,
  stream,
  micOn,
  camOn,
  pending,
  issues,
  onToggleMic,
  onToggleCam,
  devices,
  onDeviceChange,
  onOpenAudioTest,
  channel,
}: PreCallLobbyProps) {
  const roomId = useId();
  const nicknameId = useId();
  const passwordId = useId();
  const passwordHintId = useId();
  const errorId = useId();
  const summaryId = useId();
  const [showPassword, setShowPassword] = useState(false);

  // Relê a lista quando um dispositivo abre: só com permissão os nomes aparecem.
  const list = useMediaDevices(true, stream);

  const camStatus = deviceStatus('videoinput', camOn, pending.videoinput, issues.videoinput);
  const micStatus = deviceStatus('audioinput', micOn, pending.audioinput, issues.audioinput);
  const videoTrack = stream?.getVideoTracks()[0];
  const showVideo = camOn && stream !== null && videoTrack !== undefined && videoTrack.readyState === 'live';
  const inputIssues = [issues.videoinput, issues.audioinput].filter((i): i is MediaIssue => i !== null);

  const handleSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (!isJoining) onSubmit();
  };

  const summary =
    `Você vai entrar com o microfone ${micOn ? 'ligado' : 'desligado'} e a câmera ${camOn ? 'ligada' : 'desligada'}.` +
    (micOn && camOn ? '' : ' Dá para ligar depois, já na sala.');

  let previewText = 'Câmera desligada';
  if (pending.videoinput) previewText = 'Ligando a câmera...';
  else if (issues.videoinput && issues.videoinput.reason !== 'fallback') previewText = camStatus.text;

  return (
    <main className="flex min-h-full items-start justify-center p-3 sm:items-center sm:p-6">
      <motion.form
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.25, ease: 'easeOut' }}
        onSubmit={handleSubmit}
        aria-label="Entrar numa sala"
        aria-describedby={error ? errorId : undefined}
        className="velt-glass velt-cut velt-cut-lg velt-cut-outline grid w-full max-w-4xl gap-6 p-4 [--velt-cut-edge:var(--velt-border)] sm:p-6 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]"
      >
        {/* ---------------- preview e dispositivos ---------------- */}
        <section aria-label="Câmera, microfone e áudio" className="flex min-w-0 flex-col gap-4">
          <div className="velt-cut velt-cut-lg velt-cut-outline relative aspect-video w-full overflow-hidden bg-velt-bg-primary [--velt-cut-edge:var(--velt-text-muted)]">
            {/* Colchetes de visor v4 */}
            <span aria-hidden="true" className="pointer-events-none absolute left-3 top-3 z-10 h-4 w-4 border-l-2 border-t-2 border-white/30" />
            <span aria-hidden="true" className="pointer-events-none absolute bottom-3 left-3 z-10 h-4 w-4 border-b-2 border-l-2 border-white/30" />
            <span aria-hidden="true" className="pointer-events-none absolute bottom-3 right-3 z-10 h-4 w-4 border-b-2 border-r-2 border-white/30" />

            {showVideo && stream && <PreviewVideo stream={stream} />}
            {!showVideo && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[radial-gradient(120%_120%_at_20%_10%,#17414a,#131822_72%)]">
                <Avatar
                  name={nickname || '?'}
                  size={64}
                  decorative
                  className={cn(pending.videoinput && 'ring-2 ring-velt-accent animate-pulse-ciano')}
                />
                <span className="flex items-center gap-2 text-sm text-velt-text-secondary" role="status">
                  {pending.videoinput ? (
                    <LoaderCircle className="h-4 w-4 animate-spin text-velt-accent" aria-hidden="true" />
                  ) : (
                    <VideoOff className="h-4 w-4" aria-hidden="true" />
                  )}
                  {previewText}
                </span>
              </div>
            )}

            <Chip variant={micOn ? 'ok' : 'error'} size="sm" className="absolute left-5 top-4 z-10 bg-velt-bg-primary/85 backdrop-blur">
              {micOn ? <AudioLines className="h-3 w-3" aria-hidden="true" /> : <MicOff className="h-3 w-3" aria-hidden="true" />}
              {micOn ? 'MIC LIGADO' : 'MIC DESLIGADO'}
            </Chip>

            <div className="absolute inset-x-0 bottom-0 flex justify-center gap-3 bg-gradient-to-t from-black/75 to-transparent pb-3.5 pt-8">
              <ToggleButton
                label="Microfone"
                on={micOn}
                pending={pending.audioinput}
                problem={micStatus.tone === 'problem'}
                onClick={onToggleMic}
                IconOn={Mic}
                IconOff={MicOff}
              />
              <ToggleButton
                label="Câmera"
                on={camOn}
                pending={pending.videoinput}
                problem={camStatus.tone === 'problem'}
                onClick={onToggleCam}
                IconOn={Video}
                IconOff={VideoOff}
              />
            </div>
          </div>

          {inputIssues.map((issue) => (
            <p
              key={issue.kind}
              role={issue.reason === 'fallback' ? 'status' : 'alert'}
              className={cn(
                'flex items-start gap-2 rounded-sm border px-3 py-2 text-sm',
                issue.reason === 'fallback'
                  ? 'border-velt-accent/30 bg-velt-accent/5 text-velt-text-secondary'
                  : 'border-velt-error/40 bg-velt-error/10 text-velt-error',
              )}
            >
              <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="flex-1">{issue.message}</span>
              {issue.reason !== 'fallback' && issue.reason !== 'insecure' && (
                <button
                  type="button"
                  onClick={issue.kind === 'videoinput' ? onToggleCam : onToggleMic}
                  className="flex shrink-0 items-center gap-1 text-xs font-medium underline-offset-2 hover:underline"
                >
                  <RotateCcw className="h-3 w-3" aria-hidden="true" />
                  Tentar de novo
                </button>
              )}
            </p>
          ))}

          <div className="grid gap-4 sm:grid-cols-2">
            <DeviceRow
              kind="videoinput"
              list={list}
              value={devices.videoinput}
              status={camStatus}
              disabled={pending.videoinput}
              onChange={(id) => onDeviceChange('videoinput', id)}
            />
            <DeviceRow
              kind="audioinput"
              list={list}
              value={devices.audioinput}
              status={micStatus}
              disabled={pending.audioinput}
              onChange={(id) => onDeviceChange('audioinput', id)}
            />
            {SUPPORTS_AUDIO_OUTPUT ? (
              <div className="sm:col-span-2">
                <DeviceRow
                  kind="audiooutput"
                  list={list}
                  value={devices.audiooutput}
                  onChange={(id) => onDeviceChange('audiooutput', id)}
                />
              </div>
            ) : (
              <p className="text-xs text-velt-text-secondary sm:col-span-2">
                Saída de áudio: padrão do sistema (este navegador não permite escolher).
              </p>
            )}
          </div>

          {onOpenAudioTest && (
            <Button variant="outline" size="control-sm" shape="cut" onClick={onOpenAudioTest} className="self-start">
              <AudioLines className="h-4 w-4" aria-hidden="true" />
              Testar microfone e som
            </Button>
          )}
        </section>

        {/* ---------------- identificação e entrada ---------------- */}
        <section aria-label="Identificação" className="flex min-w-0 flex-col gap-4">
          <header className="flex flex-col gap-1">
            <div className="flex items-center gap-2.5">
              <VeltLogo size={30} decorative />
              <h1 className="font-display text-velt-card text-velt-text-primary">
                {channel ? channel.channelName : 'Velt'}
              </h1>
            </div>
            <p className="text-velt-support text-velt-text-secondary">
              {channel ? `${channel.serverName} · confira seus dispositivos antes de entrar.` : 'Confira seus dispositivos antes de entrar.'}
            </p>
          </header>

          <div className="flex flex-col gap-1.5">
            <label htmlFor={roomId} className="text-velt-support font-semibold text-velt-text-primary">
              Sala
            </label>
            <input
              id={roomId}
              className={inputClass}
              value={channel ? `${channel.serverName} / ${channel.channelName}` : room}
              maxLength={MAX_FIELD_LENGTH}
              autoComplete="off"
              spellCheck={false}
              required
              readOnly={channel !== undefined}
              onChange={(e) => onRoomChange(e.target.value)}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor={nicknameId} className="text-velt-support font-semibold text-velt-text-primary">
              Apelido
            </label>
            <input
              id={nicknameId}
              className={inputClass}
              value={nickname}
              maxLength={MAX_FIELD_LENGTH}
              placeholder="Como os outros vão te ver"
              autoComplete="nickname"
              readOnly={channel !== undefined}
              onChange={(e) => onNicknameChange(e.target.value)}
            />
          </div>

          {channel === undefined && (
            <div className="flex flex-col gap-1.5">
              <label htmlFor={passwordId} className="text-velt-support font-semibold text-velt-text-primary">
                Senha da sala <span className="font-normal text-velt-text-secondary">(opcional)</span>
              </label>
              <div className="relative">
                <input
                  id={passwordId}
                  type={showPassword ? 'text' : 'password'}
                  className={`${inputClass} pr-10`}
                  value={password}
                  maxLength={MAX_PASSWORD_BYTES}
                  autoComplete="off"
                  spellCheck={false}
                  aria-describedby={passwordHintId}
                  aria-invalid={error !== null && password !== '' ? true : undefined}
                  onChange={(e) => onPasswordChange(e.target.value)}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                  aria-pressed={showPassword}
                  aria-controls={passwordId}
                  className="absolute inset-y-0 right-0 flex w-10 items-center justify-center rounded-r-sm text-velt-text-secondary transition-colors duration-150 hover:text-velt-text-primary focus-visible:text-velt-accent"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
                </button>
              </div>
              <p id={passwordHintId} className="text-xs text-velt-text-secondary">
                Quem cria a sala define a senha. Para entrar numa sala sem senha, deixe em branco.
              </p>
            </div>
          )}

          {error && (
            <p
              id={errorId}
              role="alert"
              className="flex items-start gap-2 rounded-sm border border-velt-error/40 bg-velt-error/10 px-3 py-2 text-sm text-velt-error"
            >
              <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              {error}
            </p>
          )}

          <div className="mt-auto flex flex-col gap-2.5 pt-2">
            <p id={summaryId} className="text-xs text-velt-text-secondary" aria-live="polite">
              {summary}
            </p>
            <Button
              type="submit"
              variant="primary"
              size="control"
              shape="cut"
              disabled={isJoining}
              aria-describedby={summaryId}
              className="w-full disabled:cursor-wait"
            >
              {isJoining && <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />}
              {isJoining ? 'Entrando...' : 'Entrar na sala'}
            </Button>
          </div>
        </section>
      </motion.form>
    </main>
  );
}
