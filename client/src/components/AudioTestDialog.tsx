// client/src/components/AudioTestDialog.tsx
import { useEffect, useId, useState } from 'react';
import type { ReactNode } from 'react';
import { CircleCheck, LoaderCircle, Mic, MicOff, Play, ShieldCheck, Square, TriangleAlert, Volume2 } from 'lucide-react';

import { useAudioTest } from '../hooks/useAudioTest';
import { useMediaDevices } from '../hooks/useMediaDevices';
import { cn } from '../lib/utils';
import { DEFAULT_QUALITY, METER_MIN_DBFS, meterFraction, toDbfs } from '../services/micTest';
import type { InputQuality, MicTestError, MicTestSnapshot } from '../services/micTest';
import { supportsOutputSelection } from '../services/speakerTest';
import type { SpeakerTestError } from '../services/speakerTest';
import { Button } from '../ui';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './ui/Dialog';

export interface AudioTestDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Microfone já escolhido (null = padrão do sistema). */
  audioInputId: string | null;
  /** Saída já escolhida (null = padrão do sistema). */
  audioOutputId: string | null;
  /** O usuário escolheu outro microfone no teste. */
  onAudioInputChange: (deviceId: string) => void;
  /** O usuário escolheu outra saída no teste. */
  onAudioOutputChange: (deviceId: string) => void;
}

const SUPPORTS_OUTPUT = supportsOutputSelection();

const selectClass =
  'w-full appearance-none rounded-[var(--ds-radius-md)] border border-[var(--ds-border)] bg-[var(--ds-bg)] px-3 py-2 pr-8 text-sm ' +
  'text-[var(--ds-text)] transition-colors duration-150 hover:border-[var(--ds-text-muted)] focus:border-[var(--ds-primary)] ' +
  'disabled:cursor-not-allowed disabled:opacity-60';

type Tone = 'muted' | 'success' | 'warning' | 'error';

const TONE_CLASS: Record<Tone, string> = {
  muted: 'border-[var(--ds-border)] bg-[var(--ds-bg)] text-[var(--ds-text-muted)]',
  success: 'border-[var(--ds-success)]/30 bg-[var(--ds-success-soft)] text-[var(--ds-success)]',
  warning: 'border-[var(--ds-warning)]/30 bg-[var(--ds-warning-soft)] text-[var(--ds-warning)]',
  error: 'border-[var(--ds-danger)]/30 bg-[var(--ds-danger-soft)] text-[var(--ds-danger)]',
};

interface Advice {
  tone: Tone;
  title: string;
  hint: string;
}

const QUALITY_ADVICE: Record<InputQuality, Advice> = {
  waiting: { tone: 'muted', title: 'Fale algo', hint: 'Diga uma frase em voz normal para medir o nível.' },
  good: { tone: 'success', title: 'Microfone funcionando', hint: 'Sua voz chega num nível bom para os outros.' },
  'too-low': {
    tone: 'warning',
    title: 'Volume de entrada baixo',
    hint:
      'Aproxime o microfone da boca, aumente o volume de entrada nas configurações de som do sistema ou escolha outro microfone.',
  },
  clipping: {
    tone: 'warning',
    title: 'Possível saturação',
    hint: 'Sua voz está estourando. Afaste um pouco o microfone ou reduza o volume de entrada do sistema.',
  },
  'no-signal': {
    tone: 'error',
    title: 'Nenhum sinal de áudio',
    hint:
      'O microfone está aberto, mas não capta nada. Confira se ele não está mudo (botão no fone ou no teclado), ' +
      'se é o dispositivo certo e se o volume de entrada do sistema não está em zero.',
  },
};

const MIC_ERROR_ADVICE: Record<MicTestError, Advice> = {
  'permission-denied': {
    tone: 'error',
    title: 'Acesso ao microfone negado',
    hint:
      'Libere o microfone para o Velt no cadeado da barra de endereço (no Windows, também em ' +
      'Configurações > Privacidade > Microfone) e tente de novo.',
  },
  'not-found': { tone: 'error', title: 'Microfone não encontrado', hint: 'Conecte um microfone ou escolha outro na lista.' },
  busy: {
    tone: 'error',
    title: 'Microfone indisponível',
    hint: 'Ele pode estar em uso por outro aplicativo. Feche-o ou escolha outro microfone e tente de novo.',
  },
  unsupported: {
    tone: 'error',
    title: 'Teste indisponível neste navegador',
    hint: 'Abra o Velt via HTTPS (ou localhost) num navegador atualizado.',
  },
  unknown: { tone: 'error', title: 'Não foi possível abrir o microfone', hint: 'Tente de novo ou escolha outro microfone.' },
};

const DISCONNECTED_ADVICE: Advice = {
  tone: 'error',
  title: 'Microfone desconectado',
  hint: 'Reconecte-o ou escolha outro na lista.',
};

const SPEAKER_ERROR_ADVICE: Record<SpeakerTestError, Advice> = {
  'device-unavailable': {
    tone: 'error',
    title: 'Saída indisponível',
    hint: 'A saída escolhida não está mais conectada. Escolha outra na lista.',
  },
  'device-not-allowed': {
    tone: 'error',
    title: 'Saída bloqueada',
    hint: 'O navegador não permitiu usar essa saída. Escolha outra ou use o padrão do sistema.',
  },
  'playback-blocked': {
    tone: 'warning',
    title: 'Som bloqueado pelo navegador',
    hint: 'Clique em "Tocar som de teste" de novo para liberar o áudio.',
  },
  unsupported: { tone: 'error', title: 'Som de teste indisponível', hint: 'Este navegador não consegue gerar o som de teste.' },
  unknown: { tone: 'error', title: 'Não foi possível tocar o som', hint: 'Tente de novo ou escolha outra saída.' },
};

const NOT_HEARD_ADVICE: Advice = {
  tone: 'warning',
  title: 'Não ouviu o som?',
  hint:
    'Confira o volume do sistema e se a saída certa está escolhida. No Windows, veja também o Mixer de volume. ' +
    'Fones Bluetooth podem levar alguns segundos para conectar.',
};

function AdviceBox({ advice, live = false }: { advice: Advice; live?: boolean }) {
  const Icon = advice.tone === 'success' ? CircleCheck : advice.tone === 'muted' ? Mic : TriangleAlert;
  return (
    <div
      role={advice.tone === 'error' ? 'alert' : undefined}
      aria-live={live && advice.tone !== 'error' ? 'polite' : undefined}
      className={cn('flex items-start gap-2 rounded-md border px-3 py-2 text-sm', TONE_CLASS[advice.tone])}
    >
      <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <div className="flex flex-col gap-0.5">
        <p className="font-medium">{advice.title}</p>
        <p className="text-velt-text-secondary">{advice.hint}</p>
      </div>
    </div>
  );
}

const THRESHOLD_PCT = meterFraction(DEFAULT_QUALITY.speechLevel) * 100;

/** Medidor horizontal em dB, com a linha do nível em que os outros passam a ouvir bem. */
function InputMeter({ mic }: { mic: MicTestSnapshot }) {
  const running = mic.status === 'running';
  const level = running ? mic.level : 0;
  const peak = running ? mic.peak : 0;
  const db = Math.max(METER_MIN_DBFS, Math.round(toDbfs(level)));
  const fillColor =
    mic.quality === 'clipping' ? 'bg-[var(--ds-danger)]' : level >= DEFAULT_QUALITY.speechLevel ? 'bg-[var(--ds-success)]' : 'bg-[var(--ds-primary)]/60';

  return (
    <div className="flex flex-col gap-1.5">
      <div
        role="meter"
        aria-label="Nível do microfone"
        aria-valuemin={METER_MIN_DBFS}
        aria-valuemax={0}
        aria-valuenow={db}
        aria-valuetext={running ? `${db} dB` : 'Microfone parado'}
        className="relative h-3 w-full overflow-hidden rounded-full border border-[var(--ds-border)] bg-[var(--ds-bg)]"
      >
        <div
          className={cn('h-full transition-[width] duration-75 ease-out motion-reduce:transition-none', fillColor)}
          style={{ width: `${meterFraction(level) * 100}%` }}
        />
        {running && peak > 0 && (
          <div
            className="absolute inset-y-0 w-0.5 bg-velt-text-primary/70"
            style={{ left: `${meterFraction(peak) * 100}%` }}
            aria-hidden="true"
          />
        )}
        <div
          className="absolute inset-y-0 w-px border-l border-dashed border-velt-text-muted"
          style={{ left: `${THRESHOLD_PCT}%` }}
          aria-hidden="true"
        />
      </div>
      <div className="flex items-center justify-between gap-3 text-xs text-velt-text-muted">
        <span className="flex shrink-0 items-center gap-1.5" aria-live="polite">
          <span
            className={cn('velt-status-dot', mic.picking ? 'bg-velt-success shadow-glow' : 'bg-velt-border')}
            aria-hidden="true"
          />
          {running ? (mic.picking ? 'Captando voz' : 'Em silêncio') : 'Parado'}
        </span>
        <span className="text-right">A linha tracejada é o mínimo para os outros te ouvirem bem.</span>
      </div>
    </div>
  );
}

/** Barrinhas animadas pelo nível do som de teste. */
function OutputActivity({ level }: { level: number }) {
  const fill = meterFraction(level);
  return (
    <span className="flex h-4 items-end gap-0.5" aria-hidden="true">
      {[0.35, 0.65, 1, 0.65, 0.35].map((weight, i) => (
        <span
          key={i}
          className="w-1 rounded-sm bg-velt-accent transition-[height] duration-75 motion-reduce:transition-none"
          style={{ height: `${Math.max(15, fill * weight * 100)}%` }}
        />
      ))}
    </span>
  );
}

interface DeviceSelectProps {
  label: string;
  icon: ReactNode;
  devices: MediaDeviceInfo[];
  fallbackName: string;
  value: string;
  disabled?: boolean;
  onChange: (deviceId: string) => void;
}

function DeviceSelect({ label, icon, devices, fallbackName, value, disabled, onChange }: DeviceSelectProps) {
  const id = useId();
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={id} className="flex items-center gap-2 text-sm text-velt-text-secondary">
        {icon}
        {label}
      </label>
      <div className="relative">
        <select
          id={id}
          className={selectClass}
          value={value}
          disabled={disabled || devices.length === 0}
          onChange={(e) => onChange(e.target.value)}
        >
          {devices.length === 0 && <option value="">Padrão do sistema</option>}
          {devices.map((device, index) => (
            <option key={device.deviceId} value={device.deviceId}>
              {device.label || `${fallbackName} ${index + 1}`}
            </option>
          ))}
        </select>
        <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-velt-text-muted" aria-hidden="true">
          ▾
        </span>
      </div>
    </div>
  );
}

function nameOf(devices: MediaDeviceInfo[], deviceId: string | null, fallback: string): string {
  const index = devices.findIndex((d) => d.deviceId === deviceId);
  if (index < 0) return fallback;
  return devices[index].label || `${fallback} ${index + 1}`;
}

/** Valor do <select>: o escolhido se ainda existir; senão o primeiro da lista. */
function selectValue(devices: MediaDeviceInfo[], wanted: string | null): string {
  if (wanted && devices.some((d) => d.deviceId === wanted)) return wanted;
  return devices[0]?.deviceId ?? '';
}

/** Escolhido antes, mas fora da lista atual (lista já carregada). */
function isMissing(devices: MediaDeviceInfo[], wanted: string | null): boolean {
  return wanted !== null && devices.length > 0 && !devices.some((d) => d.deviceId === wanted);
}

type PanelProps = Omit<AudioTestDialogProps, 'open' | 'onOpenChange'>;

/** Conteúdo do teste. Montado só com o modal aberto: fechar libera tudo. */
function AudioTestPanel({ audioInputId, audioOutputId, onAudioInputChange, onAudioOutputChange }: PanelProps) {
  const { mic, speaker, startMic, stopMic, playTone, stopTone } = useAudioTest();
  const [inputId, setInputId] = useState<string | null>(audioInputId);
  const [outputId, setOutputId] = useState<string | null>(audioOutputId);
  const [heard, setHeard] = useState<boolean | null>(null);
  const micHeadingId = useId();
  const outputHeadingId = useId();

  // Os nomes só aparecem depois da permissão: relê a lista quando o microfone abre.
  const devices = useMediaDevices(true, mic.status === 'running' ? mic.deviceId : mic.status);
  const inputs = devices.filter((d) => d.kind === 'audioinput' && d.deviceId !== '');
  const outputs = devices.filter((d) => d.kind === 'audiooutput' && d.deviceId !== '');

  // Abrir o teste já é o pedido para testar: começa pelo microfone escolhido.
  // Só na montagem; as trocas depois disso passam por handleInputChange.
  const [initialInputId] = useState(audioInputId);
  useEffect(() => {
    startMic(initialInputId);
  }, [startMic, initialInputId]);

  const handleInputChange = (deviceId: string): void => {
    setInputId(deviceId);
    onAudioInputChange(deviceId);
    startMic(deviceId);
  };

  const handleOutputChange = (deviceId: string): void => {
    setOutputId(deviceId);
    onAudioOutputChange(deviceId);
    setHeard(null);
    stopTone();
  };

  const handlePlay = (): void => {
    setHeard(null);
    playTone(SUPPORTS_OUTPUT ? outputId : null);
  };

  const micBusy = mic.status === 'starting';
  const micRunning = mic.status === 'running';
  let micAdvice: Advice | null = null;
  if (mic.status === 'error' && mic.error) micAdvice = MIC_ERROR_ADVICE[mic.error];
  else if (mic.status === 'disconnected') micAdvice = DISCONNECTED_ADVICE;
  else if (micRunning) micAdvice = QUALITY_ADVICE[mic.quality];

  const inputMissing = !micRunning && mic.status !== 'disconnected' && isMissing(inputs, inputId);
  const outputMissing = SUPPORTS_OUTPUT && isMissing(outputs, outputId);
  const outputName = SUPPORTS_OUTPUT
    ? nameOf(outputs, outputId ?? outputs[0]?.deviceId ?? null, 'saída padrão')
    : 'saída padrão do sistema';

  return (
    <div className="flex flex-col gap-6">
      <section aria-labelledby={micHeadingId} className="flex flex-col gap-3">
        <h3 id={micHeadingId} className="text-sm font-semibold text-velt-text-primary">
          Microfone
        </h3>

        <DeviceSelect
          label="Microfone a testar"
          icon={<Mic className="h-4 w-4" aria-hidden="true" />}
          devices={inputs}
          fallbackName="Microfone"
          value={selectValue(inputs, inputId ?? mic.deviceId)}
          disabled={micBusy}
          onChange={handleInputChange}
        />

        {inputMissing && (
          <AdviceBox
            advice={{
              tone: 'warning',
              title: 'Microfone indisponível',
              hint: 'O microfone escolhido não está conectado. Escolha outro na lista.',
            }}
          />
        )}

        <InputMeter mic={mic} />

        {micBusy && (
          <p className="flex items-center gap-2 text-sm text-velt-text-secondary" role="status">
            <LoaderCircle className="h-4 w-4 animate-spin text-velt-accent" aria-hidden="true" />
            Aguardando permissão do microfone...
          </p>
        )}

        {micAdvice && <AdviceBox advice={micAdvice} live />}

        <div className="flex gap-2">
          {micRunning || micBusy ? (
            <Button size="sm" onClick={stopMic}>
              <MicOff className="h-4 w-4" aria-hidden="true" />
              Parar microfone
            </Button>
          ) : (
            <Button size="sm" onClick={() => startMic(inputId)}>
              <Mic className="h-4 w-4" aria-hidden="true" />
              {mic.status === 'idle' ? 'Testar microfone' : 'Tentar de novo'}
            </Button>
          )}
        </div>
      </section>

      <section aria-labelledby={outputHeadingId} className="flex flex-col gap-3">
        <h3 id={outputHeadingId} className="text-sm font-semibold text-velt-text-primary">
          Saída de áudio
        </h3>

        {SUPPORTS_OUTPUT ? (
          <DeviceSelect
            label="Tocar em"
            icon={<Volume2 className="h-4 w-4" aria-hidden="true" />}
            devices={outputs}
            fallbackName="Alto-falante"
            value={selectValue(outputs, outputId)}
            onChange={handleOutputChange}
          />
        ) : (
          <p className="text-xs text-velt-text-muted">
            Este navegador não permite escolher a saída: o som toca no dispositivo padrão do sistema.
          </p>
        )}

        {outputMissing && speaker.status !== 'error' && (
          <AdviceBox
            advice={{
              tone: 'warning',
              title: 'Saída indisponível',
              hint: 'A saída escolhida não está conectada. Escolha outra na lista.',
            }}
          />
        )}

        <div className="flex flex-wrap items-center gap-3">
          {speaker.status === 'playing' ? (
            <Button size="sm" onClick={stopTone}>
              <Square className="h-4 w-4" aria-hidden="true" />
              Parar som
            </Button>
          ) : (
            <Button size="sm" onClick={handlePlay}>
              <Play className="h-4 w-4" aria-hidden="true" />
              {speaker.status === 'played' ? 'Tocar de novo' : 'Tocar som de teste'}
            </Button>
          )}
          {speaker.status === 'playing' && (
            <span className="flex items-center gap-2 text-sm text-velt-text-secondary" role="status">
              <OutputActivity level={speaker.level} />
              Tocando em {outputName}
            </span>
          )}
        </div>

        {speaker.status === 'error' && speaker.error && <AdviceBox advice={SPEAKER_ERROR_ADVICE[speaker.error]} />}

        {speaker.status === 'played' && heard === null && (
          <div
            className="flex flex-col gap-2 rounded-md border border-velt-border bg-velt-bg-primary px-3 py-2 text-sm"
            role="status"
          >
            <p className="text-velt-text-secondary">
              {speaker.confirmed ? `Som reproduzido em ${outputName}.` : `Som enviado para ${outputName}.`} Você ouviu?
            </p>
            <div className="flex gap-2">
              <Button size="sm" variant="primary" onClick={() => setHeard(true)}>
                Sim, ouvi
              </Button>
              <Button size="sm" onClick={() => setHeard(false)}>
                Não ouvi
              </Button>
            </div>
          </div>
        )}
        {heard === true && (
          <AdviceBox
            advice={{ tone: 'success', title: 'Saída de áudio funcionando', hint: `Você vai ouvir a chamada em ${outputName}.` }}
            live
          />
        )}
        {heard === false && <AdviceBox advice={NOT_HEARD_ADVICE} live />}
      </section>

      <footer className="flex flex-col-reverse gap-3 border-t border-velt-border pt-4 sm:flex-row sm:items-center sm:justify-between">
        <p className="flex items-center gap-2 text-xs text-velt-text-muted">
          <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
          Só medimos o nível do som neste dispositivo. Nada é gravado, salvo ou enviado.
        </p>
        <DialogClose asChild>
          <Button variant="primary" size="sm">
            Concluir
          </Button>
        </DialogClose>
      </footer>
    </div>
  );
}

/**
 * Teste de microfone e saída de áudio do lobby. Independente da chamada:
 * microfone, AudioContexts e timers próprios, liberados ao fechar o modal.
 * As escolhas de dispositivo são repassadas por callback para a chamada usar.
 */
export function AudioTestDialog({ open, onOpenChange, ...panel }: AudioTestDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Testar áudio</DialogTitle>
          <DialogDescription>Confira microfone e som antes de entrar na sala.</DialogDescription>
        </DialogHeader>
        {open && <AudioTestPanel {...panel} />}
      </DialogContent>
    </Dialog>
  );
}
