// client/src/components/AvatarUploader.tsx
//
// "Trocar foto": escolhe uma imagem, mostra a prévia, valida (PNG/JPG/WebP até
// 5 MB) antes de enviar e chama `upload`. O envio real entra por prop (contrato
// provisório: PUT /api/me/avatar multipart → { avatarUrl }), para este
// componente não depender de services/api.ts.
import { useEffect, useId, useRef, useState } from 'react';
import { Camera, LoaderCircle } from 'lucide-react';

import { AVATAR_MAX_MB, ERRORS, avatarTooLarge } from '@/copy';
import { AVATAR_MIME_TYPES, validateAvatarFile } from '../lib/avatar';
import { Avatar } from './ui/Avatar';
import { Button } from './ui/Button';

// TODO(copy): rótulos do botão e do estado de envio ainda não existem em client/src/copy/.
const LABEL_CHANGE = 'Trocar foto';
const LABEL_SENDING = 'Enviando…';

export interface AvatarUploaderProps {
  /** Nome da conta: iniciais e nome acessível do avatar. */
  name: string;
  /** Foto atual (null = iniciais). */
  currentSrc: string | null;
  /** Envia o arquivo e devolve a URL nova da foto. Lança erro se falhar. */
  upload: (file: File) => Promise<string>;
  /** Chamado com a URL nova depois do envio (ex.: useAuth().updateUser). */
  onUploaded?: (avatarUrl: string) => void;
}

type UploadState = { kind: 'idle' } | { kind: 'sending' } | { kind: 'error'; message: string };

export function AvatarUploader({ name, currentSrc, upload, onUploaded }: AvatarUploaderProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const hintId = useId();
  const [preview, setPreview] = useState<string | null>(null);
  const [state, setState] = useState<UploadState>({ kind: 'idle' });

  // A prévia é um blob: libera a memória quando troca ou desmonta.
  useEffect(() => {
    if (!preview) return;
    return () => URL.revokeObjectURL(preview);
  }, [preview]);

  const handleFile = async (file: File | undefined): Promise<void> => {
    if (!file) return;
    const check = validateAvatarFile(file);
    if (!check.ok) {
      setState({
        kind: 'error',
        message: check.reason === 'size' ? avatarTooLarge(AVATAR_MAX_MB) : ERRORS.avatarInvalidType,
      });
      return;
    }
    const local = URL.createObjectURL(file);
    setPreview(local);
    setState({ kind: 'sending' });
    try {
      const url = await upload(file);
      setState({ kind: 'idle' });
      setPreview(null);
      onUploaded?.(url);
    } catch {
      setPreview(null);
      setState({ kind: 'error', message: `${ERRORS.avatarUploadFailed.title}. ${ERRORS.avatarUploadFailed.body}` });
    }
  };

  const sending = state.kind === 'sending';

  return (
    <div className="flex items-center gap-3.5">
      <Avatar name={name} size={64} src={preview ?? currentSrc} decorative />
      <div className="min-w-0 space-y-1.5">
        <input
          ref={inputRef}
          type="file"
          accept={AVATAR_MIME_TYPES.join(',')}
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
          onChange={(event) => {
            const file = event.target.files?.[0];
            // Limpa: escolher o mesmo arquivo de novo dispara o onChange.
            event.target.value = '';
            void handleFile(file);
          }}
        />
        <Button
          variant="outline"
          size="control-sm"
          shape="cut"
          disabled={sending}
          aria-describedby={hintId}
          onClick={() => inputRef.current?.click()}
        >
          {sending ? (
            <LoaderCircle className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
          ) : (
            <Camera className="h-4 w-4" aria-hidden="true" />
          )}
          {sending ? LABEL_SENDING : LABEL_CHANGE}
        </Button>
        <p id={hintId} className="text-xs text-velt-text-secondary">
          {ERRORS.avatarHint}
        </p>
        {state.kind === 'error' && (
          <p role="alert" className="text-xs text-velt-error">
            {state.message}
          </p>
        )}
      </div>
    </div>
  );
}
