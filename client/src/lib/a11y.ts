// Ajudantes de acessibilidade sem DOM. Módulo folha para rodar no `node --test`.

/**
 * Junta ids para `aria-describedby` / `aria-labelledby`, ignorando os vazios.
 * Devolve `undefined` quando não sobra nenhum, para o atributo nem aparecer
 * (um `aria-describedby=""` aponta para nada e alguns leitores reclamam).
 */
export function joinIds(...ids: Array<string | false | null | undefined>): string | undefined {
  const list = ids.filter((id): id is string => typeof id === 'string' && id.trim() !== '');
  return list.length > 0 ? list.join(' ') : undefined;
}
