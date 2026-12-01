// client/src/components/LoginScreen.tsx
import { useId } from 'react';
import type { FormEvent } from 'react';
import { motion } from 'framer-motion';
import { LoaderCircle, TriangleAlert } from 'lucide-react';

export interface LoginScreenProps {
  room: string;
  nickname: string;
  onRoomChange: (value: string) => void;
  onNicknameChange: (value: string) => void;
  onSubmit: () => void;
  /** Detectando câmera/microfone (e aguardando a permissão do sistema). */
  isJoining: boolean;
  error: string | null;
}

const MAX_FIELD_LENGTH = 64; // protocol.md, Connection Handshake

const inputClass =
  'w-full rounded-md border border-velt-border bg-velt-bg-primary px-3 py-2 text-base text-velt-text-primary ' +
  'placeholder:text-velt-text-muted transition-colors duration-150 focus:border-velt-accent';

/** Tela de entrada: Room ID + Nickname. */
export function LoginScreen({
  room,
  nickname,
  onRoomChange,
  onNicknameChange,
  onSubmit,
  isJoining,
  error,
}: LoginScreenProps) {
  const roomId = useId();
  const nicknameId = useId();
  const errorId = useId();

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
          {isJoining ? 'Verificando dispositivos...' : 'Entrar na sala'}
        </button>
        <p className="text-center text-xs text-velt-text-muted">
          Sem câmera ou microfone? Você ainda pode entrar só com o que tiver, ou como espectador.
        </p>
      </motion.form>
    </main>
  );
}
