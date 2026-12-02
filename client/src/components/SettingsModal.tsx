// client/src/components/SettingsModal.tsx
//
// Painel de vidro de Perfil e Configurações (Tela 8 · v4):
// Abas com marcador V (Perfil, Áudio, Vídeo, Compartilhar tela, Acessibilidade).
// Controla padrões de entrada na sala, dispositivos reais, Push-to-Talk e
// preferências persistentes de acessibilidade.
import { useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import { AudioLines, LogOut, RotateCcw } from 'lucide-react';
import { useMediaDevices } from '../hooks/useMediaDevices';
import { cn } from '../lib/utils';
import { A11Y_TEXT_SCALES, DEFAULT_A11Y_PREFS } from '../services/a11yPrefs';
import type { A11yPrefs } from '../services/a11yPrefs';
import type { LobbyPrefs } from '../services/lobbyPrefs';
import type { MicMode } from '../services/pushToTalk';
import type { AuthUser } from '../types/api';
import { SUPPORTS_AUDIO_OUTPUT } from './DeviceSelector';
import type { LobbyDeviceKind } from './PreCallLobby';
import { PushToTalkSettings } from './PushToTalkSettings';
import { Avatar } from './ui/Avatar';
import { Button } from './ui/Button';
import { Chip } from './ui/Chip';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './ui/Dialog';

type TabId = 'profile' | 'audio' | 'video' | 'screen' | 'a11y';

const TABS: { id: TabId; label: string }[] = [
  { id: 'profile', label: 'Perfil' },
  { id: 'audio', label: 'Áudio' },
  { id: 'video', label: 'Vídeo' },
  { id: 'screen', label: 'Compartilhar tela' },
  { id: 'a11y', label: 'Acessibilidade' },
];

export interface SettingsModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  user: AuthUser;
  prefs: LobbyPrefs;
  onUpdatePrefs: (patch: Partial<LobbyPrefs>) => void;
  onDeviceChange: (kind: LobbyDeviceKind, deviceId: string | null) => void;
  stream: MediaStream | null;
  onOpenAudioTest?: () => void;
  ptt: {
    mode: MicMode;
    onModeChange: (mode: MicMode) => void;
    code: string;
    onCodeChange: (code: string) => void;
    isDesktop: boolean;
  };
  a11y: A11yPrefs;
  onUpdateA11y: (patch: Partial<A11yPrefs>) => void;
  onResetA11y: () => void;
  onLogout: () => void;
}

const selectClass =
  'h-control w-full rounded-sm border border-velt-text-muted bg-velt-bg-primary px-3 text-velt-body text-velt-text-primary ' +
  'transition-colors hover:border-velt-accent focus:border-velt-accent';

function ToggleRow({
  checked,
  onChange,
  title,
  hint,
  badge,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  title: string;
  hint?: string;
  badge?: ReactNode;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="flex w-full items-start gap-3 rounded-lg p-1.5 text-left transition-colors hover:bg-white/[0.03]"
    >
      <span
        aria-hidden="true"
        className={cn(
          'relative mt-0.5 inline-flex h-6 w-11 shrink-0 items-center rounded-full border-2 transition-colors',
          checked ? 'border-velt-accent bg-velt-accent' : 'border-velt-text-muted bg-velt-bg-primary',
        )}
      >
        <span
          className={cn(
            'block h-4 w-4 rounded-full transition-transform',
            checked ? 'translate-x-[21px] bg-velt-bg-primary' : 'translate-x-[2px] bg-velt-text-secondary',
          )}
        />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex flex-wrap items-center gap-2 text-sm font-semibold text-velt-text-primary">
          {title}
          {badge}
        </span>
        {hint && <span className="text-xs text-velt-text-secondary">{hint}</span>}
      </span>
    </button>
  );
}

export function SettingsModal({
  open,
  onOpenChange,
  user,
  prefs,
  onUpdatePrefs,
  onDeviceChange,
  stream,
  onOpenAudioTest,
  ptt,
  a11y,
  onUpdateA11y,
  onResetA11y,
  onLogout,
}: SettingsModalProps) {
  const [tab, setTab] = useState<TabId>('profile');
  const devices = useMediaDevices(open, stream);

  const audioInputs = devices.filter((d) => d.kind === 'audioinput' && d.deviceId !== '' && d.deviceId !== 'default');
  const videoInputs = devices.filter((d) => d.kind === 'videoinput' && d.deviceId !== '' && d.deviceId !== 'default');
  const audioOutputs = devices.filter((d) => d.kind === 'audiooutput' && d.deviceId !== '' && d.deviceId !== 'default');

  const handleTabKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const idx = TABS.findIndex((t) => t.id === tab);
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      setTab(TABS[(idx + 1) % TABS.length].id);
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      setTab(TABS[(idx - 1 + TABS.length) % TABS.length].id);
    }
  };

  const micName = audioInputs.find((d) => d.deviceId === prefs.audioInputId)?.label || 'Padrão do sistema';
  const camName = videoInputs.find((d) => d.deviceId === prefs.videoInputId)?.label || 'Padrão do sistema';
  const outName = audioOutputs.find((d) => d.deviceId === prefs.audioOutputId)?.label || 'Padrão do sistema';

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="velt-glass velt-cut velt-cut-lg velt-cut-outline flex max-h-[88dvh] max-w-3xl flex-col gap-0 border-0 p-0 [--velt-cut-edge:var(--velt-text-muted)]">
        <div className="flex items-center justify-between px-6 pb-2 pt-5 pr-12">
          <div>
            <DialogTitle className="font-display text-velt-card text-velt-text-primary">
              Perfil e configurações
            </DialogTitle>
            <DialogDescription className="text-velt-support text-velt-text-secondary">
              Padrões de entrada, áudio, vídeo e acessibilidade da sua conta.
            </DialogDescription>
          </div>
        </div>

        <div
          role="tablist"
          aria-label="Seções de configurações"
          onKeyDown={handleTabKeyDown}
          className="flex gap-1 overflow-x-auto border-b border-velt-border px-5"
        >
          {TABS.map((item) => {
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={active}
                tabIndex={active ? 0 : -1}
                onClick={() => setTab(item.id)}
                className={cn(
                  'min-h-[44px] shrink-0 px-3.5 text-sm font-semibold transition-colors',
                  active ? 'velt-v-marker text-velt-accent' : 'text-velt-text-secondary hover:text-velt-text-primary',
                )}
              >
                {item.label}
              </button>
            );
          })}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5" role="tabpanel">
          {tab === 'profile' && (
            <div className="grid gap-6 md:grid-cols-2">
              <div className="flex flex-col gap-4">
                <div className="flex items-center gap-3.5">
                  <Avatar name={user.username} size={64} src={user.avatarUrl} decorative />
                  <div className="min-w-0">
                    <p className="truncate font-display text-xl font-bold text-velt-text-primary">{user.username}</p>
                    <p className="truncate font-mono text-xs text-velt-text-secondary">{user.email}</p>
                  </div>
                </div>

                <div className="velt-cut velt-cut-outline flex flex-col gap-1.5 bg-velt-bg-primary/70 p-3.5 [--velt-cut:12px] [--velt-cut-edge:var(--velt-border)]">
                  <span className="velt-label">Conta</span>
                  <p className="text-xs text-velt-text-secondary">
                    Autenticação por e-mail e senha (JWT). Login com Google preparado no backend.
                  </p>
                  {user.termsVersion && (
                    <p className="font-mono text-[11px] text-velt-text-secondary">
                      Termos aceitos: {user.termsVersion}
                    </p>
                  )}
                </div>

                <Button
                  variant="off"
                  size="control-sm"
                  shape="cut"
                  onClick={() => {
                    onOpenChange(false);
                    onLogout();
                  }}
                  className="self-start"
                >
                  <LogOut className="h-4 w-4" aria-hidden="true" />
                  Sair da conta
                </Button>
              </div>

              <div className="flex flex-col gap-3">
                <span className="velt-label">Padrões ao entrar em uma sala</span>
                <ToggleRow
                  checked={prefs.micOn}
                  onChange={(micOn) => onUpdatePrefs({ micOn })}
                  title="Entrar com o microfone ligado"
                  hint="Desligado: você entra mutado e abre quando quiser."
                />
                <ToggleRow
                  checked={prefs.camOn}
                  onChange={(camOn) => onUpdatePrefs({ camOn })}
                  title="Entrar com a câmera ligada"
                  hint="Desligado por padrão: você liga dentro da sala."
                />
                <div className="velt-cut velt-cut-outline mt-1 flex flex-col gap-1 bg-velt-bg-primary/70 p-3.5 text-xs text-velt-text-secondary [--velt-cut:12px] [--velt-cut-edge:var(--velt-border)]">
                  <strong className="text-velt-text-primary">Dispositivos atuais</strong>
                  <span>Microfone: {micName}</span>
                  <span>Câmera: {camName}</span>
                  <span>Alto-falante: {outName}</span>
                </div>
              </div>
            </div>
          )}

          {tab === 'audio' && (
            <div className="grid gap-6 md:grid-cols-2">
              <div className="flex flex-col gap-4">
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="settings-mic" className="text-velt-support font-semibold text-velt-text-primary">
                    Microfone
                  </label>
                  <select
                    id="settings-mic"
                    className={selectClass}
                    value={prefs.audioInputId ?? ''}
                    onChange={(e) => onDeviceChange('audioinput', e.target.value || null)}
                  >
                    <option value="">Padrão do sistema</option>
                    {audioInputs.map((d, i) => (
                      <option key={d.deviceId} value={d.deviceId}>
                        {d.label || `Microfone ${i + 1}`}
                      </option>
                    ))}
                  </select>
                </div>

                {SUPPORTS_AUDIO_OUTPUT ? (
                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="settings-speaker" className="text-velt-support font-semibold text-velt-text-primary">
                      Alto-falante
                    </label>
                    <select
                      id="settings-speaker"
                      className={selectClass}
                      value={prefs.audioOutputId ?? ''}
                      onChange={(e) => onDeviceChange('audiooutput', e.target.value || null)}
                    >
                      <option value="">Padrão do sistema</option>
                      {audioOutputs.map((d, i) => (
                        <option key={d.deviceId} value={d.deviceId}>
                          {d.label || `Alto-falante ${i + 1}`}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : (
                  <p className="text-xs text-velt-text-secondary">
                    Saída de áudio: padrão do sistema (este navegador não permite selecionar).
                  </p>
                )}

                {onOpenAudioTest && (
                  <Button
                    variant="outline"
                    size="control-sm"
                    shape="cut"
                    onClick={() => {
                      onOpenChange(false);
                      onOpenAudioTest();
                    }}
                    className="self-start"
                  >
                    <AudioLines className="h-4 w-4" aria-hidden="true" />
                    Testar microfone e som
                  </Button>
                )}
              </div>

              <div className="flex flex-col gap-3">
                <PushToTalkSettings
                  mode={ptt.mode}
                  onModeChange={ptt.onModeChange}
                  code={ptt.code}
                  onCodeChange={ptt.onCodeChange}
                  isDesktop={ptt.isDesktop}
                />
              </div>
            </div>
          )}

          {tab === 'video' && (
            <div className="flex max-w-lg flex-col gap-4">
              <div className="flex flex-col gap-1.5">
                <label htmlFor="settings-cam" className="text-velt-support font-semibold text-velt-text-primary">
                  Câmera
                </label>
                <select
                  id="settings-cam"
                  className={selectClass}
                  value={prefs.videoInputId ?? ''}
                  onChange={(e) => onDeviceChange('videoinput', e.target.value || null)}
                >
                  <option value="">Padrão do sistema</option>
                  {videoInputs.map((d, i) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {d.label || `Câmera ${i + 1}`}
                    </option>
                  ))}
                </select>
              </div>

              <ToggleRow
                checked={!prefs.camOn}
                onChange={(off) => onUpdatePrefs({ camOn: !off })}
                title="Desligar a câmera ao entrar"
                hint="A prévia continua espelhada para você; os outros veem a imagem normal."
              />

              <div className="velt-cut velt-cut-outline bg-velt-bg-primary/70 p-3.5 text-xs text-velt-text-secondary [--velt-cut:12px] [--velt-cut-edge:var(--velt-border)]">
                Qualidade de vídeo adaptativa automática: até 8 Mbps (1080p60) em 1×1, ajustando dinamicamente para manter a voz estável em grupos maiores.
              </div>
            </div>
          )}

          {tab === 'screen' && (
            <div className="flex max-w-lg flex-col gap-4">
              <div className="velt-cut velt-cut-outline flex flex-col gap-2 bg-velt-bg-primary/70 p-4 [--velt-cut:12px] [--velt-cut-edge:var(--velt-border)]">
                <div className="flex flex-wrap items-center gap-2">
                  <strong className="text-sm text-velt-text-primary">Áudio do sistema no compartilhamento</strong>
                  <Chip variant="accent" size="sm">
                    App: sim · Web: depende do navegador
                  </Chip>
                </div>
                <p className="text-xs text-velt-text-secondary">
                  Ao iniciar o compartilhamento dentro da sala, o sistema ou navegador abre o seletor nativo de tela, janela ou aba e prioriza nitidez/detalhe de leitura.
                </p>
              </div>
            </div>
          )}

          {tab === 'a11y' && (
            <div className="grid gap-6 md:grid-cols-2">
              <div className="flex flex-col gap-3">
                <div className="flex flex-col gap-2">
                  <div className="flex items-center justify-between">
                    <span className="text-velt-support font-semibold text-velt-text-primary">Tamanho do texto</span>
                    <span className="velt-data text-velt-accent">{a11y.textScale}%</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Tamanho do texto">
                    {A11Y_TEXT_SCALES.map((scale) => (
                      <button
                        key={scale}
                        type="button"
                        role="radio"
                        aria-checked={a11y.textScale === scale}
                        onClick={() => onUpdateA11y({ textScale: scale })}
                        className={cn(
                          'min-h-[36px] rounded-full border px-3 font-mono text-xs font-semibold transition-colors',
                          a11y.textScale === scale
                            ? 'border-velt-accent bg-velt-accent text-velt-bg-primary'
                            : 'border-velt-text-muted text-velt-text-secondary hover:border-velt-accent hover:text-velt-text-primary',
                        )}
                      >
                        {scale}%
                      </button>
                    ))}
                  </div>
                </div>

                <ToggleRow
                  checked={a11y.highContrast}
                  onChange={(highContrast) => onUpdateA11y({ highContrast })}
                  title="Alto contraste"
                  hint="Bordas e textos de apoio mais fortes."
                />
                <ToggleRow
                  checked={a11y.reducedMotion}
                  onChange={(reducedMotion) => onUpdateA11y({ reducedMotion })}
                  title="Reduzir movimento"
                  hint="Desativa animações e transições contínuas."
                />
                <ToggleRow
                  checked={a11y.systemFont}
                  onChange={(systemFont) => onUpdateA11y({ systemFont })}
                  title="Fonte do sistema"
                  hint="Troca Atkinson Hyperlegible pela fonte padrão do seu computador."
                />
              </div>

              <div className="flex flex-col gap-3">
                <ToggleRow
                  checked={a11y.largeTargets}
                  onChange={(largeTargets) => onUpdateA11y({ largeTargets })}
                  title="Alvos grandes"
                  hint="Botões e campos com 48 px de altura (padrão: 44 px)."
                />
                <ToggleRow
                  checked={a11y.focusMode}
                  onChange={(focusMode) => onUpdateA11y({ focusMode })}
                  title="Modo foco na chamada"
                  hint="HUD mínimo na sala: mostra só AO VIVO e status essencial."
                />

                <div className="velt-cut velt-cut-outline mt-1 flex flex-col gap-1.5 bg-velt-bg-primary/70 p-3.5 [--velt-cut:12px] [--velt-cut-edge:var(--velt-border)]">
                  <strong className="text-sm text-velt-text-primary">Atalhos de teclado</strong>
                  <p className="font-mono text-xs text-velt-text-secondary">
                    <kbd className="rounded bg-velt-border px-1 text-velt-text-primary">M</kbd> mic ·{' '}
                    <kbd className="rounded bg-velt-border px-1 text-velt-text-primary">C</kbd> câmera ·{' '}
                    <kbd className="rounded bg-velt-border px-1 text-velt-text-primary">Ctrl K</kbd> buscar ·{' '}
                    <kbd className="rounded bg-velt-border px-1 text-velt-text-primary">Esc</kbd> fechar painéis
                  </p>
                </div>

                <Button
                  variant="outline"
                  size="control-sm"
                  shape="cut"
                  disabled={JSON.stringify(a11y) === JSON.stringify(DEFAULT_A11Y_PREFS)}
                  onClick={onResetA11y}
                  className="self-start"
                >
                  <RotateCcw className="h-4 w-4" aria-hidden="true" />
                  Restaurar padrão
                </Button>
              </div>
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-velt-border px-6 py-3.5">
          <Button variant="primary" size="control-sm" shape="cut" onClick={() => onOpenChange(false)}>
            Concluído
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
