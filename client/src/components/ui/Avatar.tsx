// client/src/components/ui/Avatar.tsx
import { useState } from 'react';
import type { ComponentProps } from 'react';

import { avatarColorIndex, initialsFor } from '../../lib/avatar';
import { cn } from '../../lib/utils';
import { veltAvatarBackgrounds, veltAvatarSizes } from '../../styles/tokens';
import type { VeltAvatarSize } from '../../styles/tokens';

const SIZE_CLASS: Record<VeltAvatarSize, string> = {
  24: 'h-6 w-6',
  28: 'h-7 w-7',
  32: 'h-8 w-8',
  64: 'h-16 w-16',
};

export interface AvatarProps extends Omit<ComponentProps<'span'>, 'children'> {
  /** Nome da pessoa ou do servidor: gera as iniciais, a cor e o nome acessível. */
  name: string;
  /** 24 e 28 para pilhas de rostos; 32 padrão; 64 em perfil e vídeo sem câmera. */
  size?: VeltAvatarSize;
  /** Foto (só http/https). Se falhar ao carregar, volta às iniciais. */
  src?: string | null;
  /** Use quando o nome já está escrito ao lado: o avatar some do leitor de tela. */
  decorative?: boolean;
}

/**
 * Avatar v4: círculo com iniciais em Mono 700 e borda de 2 px na cor do cartão
 * (separa os rostos quando empilhados). A cor de fundo é estável por nome.
 *
 * @example
 * <Avatar name="Ana" />
 * <Avatar name="Servidor 1" size={64} />
 */
export function Avatar({ name, size = 32, src, decorative = false, className, style, ...props }: AvatarProps) {
  const [broken, setBroken] = useState(false);
  const showPhoto = Boolean(src) && !broken && /^https?:\/\//i.test(src ?? '');
  const background = veltAvatarBackgrounds[avatarColorIndex(name, veltAvatarBackgrounds.length)];
  const a11y = decorative ? ({ 'aria-hidden': true } as const) : ({ role: 'img', 'aria-label': name } as const);

  return (
    <span
      {...a11y}
      className={cn(
        'inline-flex shrink-0 select-none items-center justify-center overflow-hidden rounded-full',
        'border-2 border-velt-bg-secondary font-mono font-bold leading-none text-velt-text-primary',
        SIZE_CLASS[size],
        className,
      )}
      style={{ background, fontSize: veltAvatarSizes[size].font, ...style }}
      {...props}
    >
      {showPhoto ? (
        <img
          src={src ?? undefined}
          alt=""
          className="h-full w-full object-cover"
          referrerPolicy="no-referrer"
          onError={() => setBroken(true)}
        />
      ) : (
        initialsFor(name)
      )}
    </span>
  );
}
