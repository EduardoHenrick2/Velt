// client/src/components/AvatarUploader.tsx
//
// "Trocar foto": escolhe uma imagem, mostra a prévia, valida (PNG/JPEG/GIF até
// 5 MB) antes de enviar e chama `upload`. O envio real entra por prop (contrato
// provisório: PUT /api/me/avatar multipart → { avatarUrl }), para este
// componente não depender de services/api.ts.
import { useEffect, useId, useRef, useState } from 'react';
import { Camera, LoaderCircle } from 'lucide-react';

import { AVATAR_MAX_MB, ERRORS, LABELS, avatarTooLarge } from '@/copy';
import { AVATAR_MIME_TYPES, fitWithin, validateAvatarFile } from '../lib/avatar';
import { Avatar } from './ui/Avatar';
import { Button } from './ui/Button';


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

/**
 * Reduz a foto para no máximo 2048 px no lado maior (o servidor recusa acima
 * disso) e regrava em JPEG. Fotos que já cabem vão como estão. Se o navegador
 * não conseguir ler a imagem, manda o original e o servidor responde o erro.
 */
async function shrinkForUpload(file: File): Promise<File> {
  if (typeof createImageBitmap !== 'function') return file;
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return file;
  }
  try {
    const target = fitWithin({ width: bitmap.width, height: bitmap.height });
    if (!target.resized) return file;
    const canvas = document.createElement('canvas');
    canvas.width = target.width;
    canvas.height = target.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    // JPEG não tem transparência: fundo branco, como o servidor faz.
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, target.width, target.height);
    ctx.drawImage(bitmap, 0, 0, target.width, target.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
    return blob ? new File([blob], 'avatar.jpg', { type: 'image/jpeg' }) : file;
  } finally {
    bitmap.close();
  }
}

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
    // Tipo e arquivo vazio primeiro; o tamanho é conferido depois da redução,
    // que costuma trazer uma foto grande de celular para menos de 5 MB.
    const typeCheck = validateAvatarFile(file);
    if (!typeCheck.ok && typeCheck.reason !== 'size') {
      setState({ kind: 'error', message: ERRORS.avatarInvalidType });
      return;
    }
    setState({ kind: 'sending' });
    const prepared = await shrinkForUpload(file);
    const check = validateAvatarFile(prepared);
    if (!check.ok) {
      setState({
        kind: 'error',
        message: check.reason === 'size' ? avatarTooLarge(AVATAR_MAX_MB) : ERRORS.avatarInvalidType,
      });
      return;
    }
    const local = URL.createObjectURL(prepared);
    setPreview(local);
    try {
      const url = await upload(prepared);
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
          {sending ? LABELS.uploadingPhoto : LABELS.changePhoto}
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
