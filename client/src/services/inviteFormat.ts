// client/src/services/inviteFormat.ts
//
// Textos da lista de convites. Sem dependências, para os testes importarem direto.

/** "expira em 23 h", "expira em 6 d", "expira em 12 min" ou "expirado". */
export function formatExpiry(expiresAt: string, nowMs: number = Date.now()): string {
  const ms = Date.parse(expiresAt) - nowMs;
  if (!Number.isFinite(ms) || ms <= 0) return 'expirado';
  const minutes = Math.ceil(ms / 60_000);
  if (minutes < 60) return `expira em ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `expira em ${hours} h`;
  return `expira em ${Math.floor(hours / 24)} d`;
}

/** "3 usos" (ilimitado) ou "3 de 10 usos". */
export function formatUses(usesCount: number, maxUses: number | null): string {
  const plural = (n: number): string => (n === 1 ? 'uso' : 'usos');
  if (maxUses === null) return `${usesCount} ${plural(usesCount)}`;
  return `${usesCount} de ${maxUses} ${plural(maxUses)}`;
}

/** Validades oferecidas ao criar um convite, em horas. */
export const EXPIRY_CHOICES: readonly { hours: number; label: string }[] = [
  { hours: 1, label: '1 hora' },
  { hours: 24, label: '24 horas' },
  { hours: 24 * 7, label: '7 dias' },
  { hours: 24 * 30, label: '30 dias' },
];

/** Limites de usos oferecidos ao criar um convite (null = ilimitado). */
export const USES_CHOICES: readonly { uses: number | null; label: string }[] = [
  { uses: null, label: 'Ilimitado' },
  { uses: 1, label: '1 uso' },
  { uses: 5, label: '5 usos' },
  { uses: 10, label: '10 usos' },
  { uses: 25, label: '25 usos' },
  { uses: 100, label: '100 usos' },
];
