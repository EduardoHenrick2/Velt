// client/src/components/auth/LegalModal.tsx
import { Button } from '../ui/Button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../ui/Dialog';

export type LegalDoc = 'terms' | 'privacy' | null;

export function LegalModal({
  doc,
  version = null,
  onClose,
}: {
  doc: LegalDoc;
  version?: string | null;
  onClose: () => void;
}) {
  const isTerms = doc === 'terms';

  return (
    <Dialog open={doc !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[82dvh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{isTerms ? 'Termos de Uso do Velt' : 'Política de Privacidade (LGPD)'}</DialogTitle>
          <DialogDescription>
            Versão {version ?? '2026-12-rascunho'} · Texto provisório em fase de testes.
          </DialogDescription>
        </DialogHeader>

        {isTerms ? (
          <div className="flex flex-col gap-3 text-sm text-velt-text-secondary">
            <p>
              Ao criar uma conta no <strong className="text-velt-text-primary">Velt</strong>, você concorda em usar os
              canais de voz, vídeo e texto de forma respeitosa e legal, sem violar direitos de terceiros ou tentar
              comprometer a segurança da plataforma.
            </p>
            <p>
              Você é responsável pelas credenciais da sua conta e pelo conteúdo enviado nos servidores em que participa.
              Convites podem ser revogados pelos administradores do servidor a qualquer momento.
            </p>
            <p>
              O Velt está em evolução contínua e pode atualizar funcionalidades ou limites técnicos (como capacidade por
              sala) para manter a estabilidade das chamadas.
            </p>
            <p>
              Não utilizamos seus dados para anúncios, venda ou qualquer outra finalidade — eles servem apenas para sua
              conta e comunicação no app.
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-3 text-sm text-velt-text-secondary">
            <p>
              <strong className="text-velt-text-primary">Dados coletados:</strong> nome de usuário, e-mail, hash seguro
              da senha (bcrypt), servidores/canais criados e mensagens enviadas nos canais de texto.
            </p>
            <p>
              <strong className="text-velt-text-primary">Áudio e vídeo:</strong> trafegam ponto a ponto (WebRTC P2P)
              entre os participantes da sala e <strong className="text-velt-text-primary">não são gravados</strong> pelo
              servidor de sinalização.
            </p>
            <p>
              <strong className="text-velt-text-primary">Finalidade e direitos (LGPD):</strong> Não utilizamos seus
              dados para anúncios, venda ou qualquer outra finalidade — eles servem apenas para sua conta e comunicação
              no app.
            </p>
          </div>
        )}

        <div className="mt-5 flex justify-end">
          <Button variant="primary" size="control-sm" shape="cut" onClick={onClose}>
            Entendi
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
