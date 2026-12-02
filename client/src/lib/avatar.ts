// Lógica pura do Avatar (sem DOM). Módulo folha para rodar no `node --test`.
// A regra de iniciais é a de serverInitials (ServerSidebar) e a do mockup v4:
// "Ana" → "AN", "Servidor 1" → "S1", "Dunardo12" → "DU".

/** Até duas letras: uma de cada uma das duas primeiras palavras, ou as duas primeiras de uma palavra só. */
export function initialsFor(name: string): string {
  const words = name.trim().replace(/^@+/, '').split(/\s+/).filter(Boolean);
  if (words.length === 0) return '?';
  // Espalhar em array respeita emojis e acentos compostos (não parte um par substituto).
  const first = [...words[0]];
  const letters = words.length > 1 ? `${first[0]}${[...words[1]][0]}` : first.slice(0, 2).join('');
  return letters.toLocaleUpperCase('pt-BR');
}

/**
 * Índice estável de cor para um nome (0..count-1): a mesma pessoa tem sempre a
 * mesma cor, em qualquer tela e sessão. Ignora caixa e espaços nas pontas.
 */
export function avatarColorIndex(name: string, count: number): number {
  if (count <= 0) throw new RangeError('count precisa ser > 0');
  const key = name.trim().toLocaleLowerCase('pt-BR');
  let hash = 0;
  for (const ch of key) hash = (hash * 31 + (ch.codePointAt(0) ?? 0)) >>> 0;
  return hash % count;
}
