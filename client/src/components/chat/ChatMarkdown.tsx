// client/src/components/chat/ChatMarkdown.tsx
//
// Markdown das mensagens dos canais. Só o básico de chat: **negrito**, *itálico*,
// `código`, blocos de código, links, listas e citações.
//
// Segurança: o react-markdown não interpreta HTML (um "<script>" aparece como
// texto), as URLs passam pelo filtro padrão dele (http, https, mailto...: um
// "javascript:" vira link sem destino) e a lista abaixo derruba o que não é de
// chat (imagens, títulos, tabelas), mostrando só o texto.
import { memo } from 'react';
import ReactMarkdown from 'react-markdown';
import type { Components } from 'react-markdown';

const ALLOWED_ELEMENTS = ['p', 'strong', 'em', 'code', 'pre', 'a', 'ul', 'ol', 'li', 'blockquote', 'br'];

const components: Components = {
  // pre-wrap só nos parágrafos: um Enter vira quebra de linha, sem o espaço extra
  // que o react-markdown poria entre blocos.
  p: ({ children }) => <p className="whitespace-pre-wrap break-words">{children}</p>,
  a: ({ href, children }) => (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer nofollow"
      className="text-velt-accent underline-offset-2 hover:underline"
    >
      {children}
    </a>
  ),
  pre: ({ children }) => (
    <pre className="my-1 overflow-x-auto rounded-md border border-velt-border bg-velt-bg-primary p-2 font-mono text-sm">
      {children}
    </pre>
  ),
  ul: ({ children }) => <ul className="my-1 list-disc pl-5">{children}</ul>,
  ol: ({ children }) => <ol className="my-1 list-decimal pl-5">{children}</ol>,
  blockquote: ({ children }) => (
    <blockquote className="my-1 border-l-2 border-velt-border pl-3 text-velt-text-secondary">{children}</blockquote>
  ),
};

// Código em linha (um <code> que não está dentro de <pre>).
const INLINE_CODE =
  '[&_:not(pre)>code]:rounded-sm [&_:not(pre)>code]:border [&_:not(pre)>code]:border-velt-border ' +
  '[&_:not(pre)>code]:bg-velt-bg-primary [&_:not(pre)>code]:px-1 [&_:not(pre)>code]:font-mono [&_:not(pre)>code]:text-[0.9em]';

/** Renderiza o texto de uma mensagem. Memoizado: só redesenha se o texto mudar. */
export const ChatMarkdown = memo(function ChatMarkdown({ content }: { content: string }) {
  return (
    <div className={`min-w-0 text-base text-velt-text-primary ${INLINE_CODE}`}>
      <ReactMarkdown allowedElements={ALLOWED_ELEMENTS} unwrapDisallowed components={components}>
        {content}
      </ReactMarkdown>
    </div>
  );
});
