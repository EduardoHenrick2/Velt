// client/src/lib/clipboard.ts

/**
 * Copia um texto. Usa a API de área de transferência e, onde ela é bloqueada
 * (página sem HTTPS, WebView sem permissão), um <textarea> temporário.
 * Retorna se conseguiu.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Cai no plano B.
  }
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  try {
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    area.remove();
  }
}
