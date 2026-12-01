// client/src/components/LoginScreen.tsx
import { useId, useState } from 'react';
import type { FormEvent } from 'react';
import { motion } from 'framer-motion';
import { AudioLines, Eye, EyeOff, LoaderCircle, TriangleAlert } from 'lucide-react';

import { MAX_PASSWORD_BYTES } from '../services/signalingUrl';

export interface LoginScreenProps {
  room: string;
  nickname: string;
  /** Senha da sala; vazia = sala aberta. */
  password: string;
  onRoomChange: (value: string) => void;
  onNicknameChange: (value: string) => void;
  onPasswordChange: (value: string) => void;
  onSubmit: () => void;
  /** Aguardando permissão de câmera/microfone. */
  isJoining: boolean;
  error: string | null;
  /** Abre o teste de microfone e som. Sem ele, o botão não aparece. */
  onOpenAudioTest?: () => void;
}

const MAX_FIELD_LENGTH = 64; // protocol.md, Connection Handshake

const inputClass =
  'w-full rounded-md border border-velt-border bg-velt-bg-primary px-3 py-2 text-base text-velt-text-primary ' +
  'placeholder:text-velt-text-muted transition-colors duration-150 focus:border-velt-accent';

/** Tela de entrada: sala, apelido e senha opcional. */
export function LoginScreen({
  room,
  nickname,
  password,
  onRoomChange,
  onNicknameChange,
  onPasswordChange,
  onSubmit,
  isJoining,
  error,
  onOpenAudioTest,
}: LoginScreenProps) {
  const roomId = useId();
  const nicknameId = useId();
  const passwordId = useId();
  const passwordHintId = useId();
  const errorId = useId();
  const [showPassword, setShowPassword] = useState(false);

  const handleSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (!isJoining) onSubmit();
  };

  return (
    <main className="flex min-h-dvh items-center justify-center bg-velt-bg-primary p-4">
      <motion.form
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.3, ease: 'easeOut' }}
        onSubmit={handleSubmit}
        aria-describedby={error ? errorId : undefined}
        className="velt-card flex w-full max-w-sm flex-col gap-5 p-6"
      >
        <header className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold tracking-tight">
            Velt<span className="text-velt-accent">.</span>
          </h1>
          <p className="text-sm text-velt-text-secondary">Vídeo e voz P2P de baixa latência.</p>
        </header>

        <div className="flex flex-col gap-2">
          <label htmlFor={roomId} className="text-sm text-velt-text-secondary">
            Sala
          </label>
          <input
            id={roomId}
            className={inputClass}
            value={room}
            maxLength={MAX_FIELD_LENGTH}
            autoComplete="off"
            spellCheck={false}
            required
            onChange={(e) => onRoomChange(e.target.value)}
          />
        </div>

        <div className="flex flex-col gap-2">
          <label htmlFor={nicknameId} className="text-sm text-velt-text-secondary">
            Apelido
          </label>
          <input
            id={nicknameId}
            className={inputClass}
            value={nickname}
            maxLength={MAX_FIELD_LENGTH}
            placeholder="Como os outros vão te ver"
            autoComplete="nickname"
            autoFocus
            onChange={(e) => onNicknameChange(e.target.value)}
          />
        </div>

        <div className="flex flex-col gap-2">
          <label htmlFor={passwordId} className="text-sm text-velt-text-secondary">
            Senha da sala <span className="text-velt-text-muted">(opcional)</span>
          </label>
          <div className="relative">
            <input
              id={passwordId}
              type={showPassword ? 'text' : 'password'}
              className={`${inputClass} pr-10`}
              value={password}
              maxLength={MAX_PASSWORD_BYTES}
              // Senha de sala, não da conta: o gerenciador de senhas não deve salvá-la.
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
              className="absolute inset-y-0 right-0 flex w-10 items-center justify-center rounded-r-md text-velt-text-muted transition-colors duration-150 hover:text-velt-text-primary focus-visible:text-velt-accent"
            >
              {showPassword ? (
                <EyeOff className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Eye className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          </div>
          <p id={passwordHintId} className="text-xs text-velt-text-muted">
            Quem cria a sala define a senha. Para entrar numa sala sem senha, deixe em branco.
          </p>
        </div>

        {error && (
          <p
            id={errorId}
            role="alert"
            className="flex items-start gap-2 rounded-md border border-velt-error/30 bg-velt-error/10 px-3 py-2 text-sm text-velt-error"
          >
            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={isJoining}
          className="velt-btn-primary flex items-center justify-center gap-2 disabled:cursor-wait disabled:opacity-70"
        >
          {isJoining && <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />}
          {isJoining ? 'Aguardando câmera...' : 'Entrar na sala'}
        </button>

        {onOpenAudioTest && (
          <button
            type="button"
            onClick={onOpenAudioTest}
            disabled={isJoining}
            className="velt-btn-secondary -mt-2 flex items-center justify-center gap-2 disabled:opacity-60"
          >
            <AudioLines className="h-4 w-4" aria-hidden="true" />
            Testar microfone e som
          </button>
        )}
      </motion.form>
    </main>
  );
}
