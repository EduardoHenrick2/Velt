import { execFileSync } from 'node:child_process';
import { expect, test } from '@playwright/test';
import type { BrowserContext, Page } from '@playwright/test';

const PG_CONTAINER = process.env.PG_CONTAINER ?? 'velt-postgres';

interface InstrumentedWindow extends Window {
  __veltSignalingSockets: WebSocket[];
  __veltPeerConnections: RTCPeerConnection[];
}

function psql(sql: string): string {
  return execFileSync(
    'docker',
    ['exec', PG_CONTAINER, 'psql', '-U', 'velt', '-d', 'velt', '-t', '-A', '-v', 'ON_ERROR_STOP=1', '-c', sql],
    { encoding: 'utf8' },
  ).trim();
}

function installTelemetryScript(): string {
  return `(() => {
    const NativeWS = window.WebSocket;
    window.__veltSignalingSockets = [];
    function TrackedWebSocket(url, protocols) {
      const ws = protocols === undefined ? new NativeWS(url) : new NativeWS(url, protocols);
      const u = String(url);
      if (u.includes('/ws?') || u.endsWith('/ws')) {
        window.__veltSignalingSockets.push(ws);
      }
      return ws;
    }
    TrackedWebSocket.prototype = NativeWS.prototype;
    Object.assign(TrackedWebSocket, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 });
    window.WebSocket = TrackedWebSocket;

    const NativePC = window.RTCPeerConnection;
    window.__veltPeerConnections = [];
    function TrackedRTCPeerConnection(...args) {
      const pc = new NativePC(...args);
      window.__veltPeerConnections.push(pc);
      return pc;
    }
    TrackedRTCPeerConnection.prototype = NativePC.prototype;
    Object.setPrototypeOf(TrackedRTCPeerConnection, NativePC);
    window.RTCPeerConnection = TrackedRTCPeerConnection;
  })();`;
}

async function waitForWebRTCConnected(page: Page, timeoutMs = 20_000): Promise<void> {
  await expect
    .poll(
      async () =>
        page.evaluate(() => {
          const w = window as unknown as InstrumentedWindow;
          return w.__veltPeerConnections.some(
            (pc) => pc.connectionState === 'connected' || pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed',
          );
        }),
      { timeout: timeoutMs, message: 'Aguardando RTCPeerConnection conectar' },
    )
    .toBe(true);
}

test.describe('Velt v1.0 - Fluxo E2E Completo (Happy Path)', () => {
  test('registro, servidor, convite, presença em tempo real, chat persistente, voz WebRTC e switch suave de canal', async ({
    browser,
  }) => {
    const suffix = `${Date.now().toString(36)}${Math.random().toString(16).slice(2, 6)}`;
    const userA = {
      username: `dono_${suffix}`,
      email: `dono_${suffix}@velt.test`,
      password: 'SenhaForteV1!123',
    };
    const userB = {
      username: `conv_${suffix}`,
      email: `conv_${suffix}@velt.test`,
      password: 'SenhaForteV1!456',
    };
    const serverName = 'Teste V1';

    let contextA: BrowserContext | null = null;
    let contextB: BrowserContext | null = null;
    let createdServerId: string | null = null;

    try {
      // -----------------------------------------------------------------------
      // 1. Setup: dois contextos isolados com mídia fake e telemetria WebRTC/WS
      // -----------------------------------------------------------------------
      contextA = await browser.newContext({
        permissions: ['microphone', 'camera', 'clipboard-read', 'clipboard-write'],
      });
      contextB = await browser.newContext({
        permissions: ['microphone', 'camera', 'clipboard-read', 'clipboard-write'],
      });
      await contextA.addInitScript(installTelemetryScript());
      await contextB.addInitScript(installTelemetryScript());

      const pageA = await contextA.newPage();
      const pageB = await contextB.newPage();

      // -----------------------------------------------------------------------
      // 2. Usuário A (Dono): Registra -> Faz Login -> Cria Servidor "Teste V1"
      // -----------------------------------------------------------------------
      await pageA.goto('/register');
      await pageA.getByLabel('Nome de usuário').fill(userA.username);
      await pageA.getByLabel('E-mail').fill(userA.email);
      await pageA.getByLabel('Senha').fill(userA.password);
      await pageA.getByRole('button', { name: 'Criar conta' }).click();

      await expect(pageA).toHaveURL(/\/app/);
      await expect(pageA.getByRole('heading', { name: 'Crie seu primeiro servidor' })).toBeVisible();

      // Valida explicitamente o fluxo de Login (logout + login com a conta criada)
      await pageA.getByRole('button', { name: 'Sair da conta' }).click();
      await expect(pageA).toHaveURL(/\/login/);
      await pageA.getByLabel('E-mail').fill(userA.email);
      await pageA.getByLabel('Senha').fill(userA.password);
      await pageA.getByRole('button', { name: 'Entrar' }).click();
      await expect(pageA).toHaveURL(/\/app/);

      // Cria Servidor "Teste V1"
      await pageA.getByRole('main').getByRole('button', { name: 'Criar servidor' }).click();
      await pageA.getByLabel('Nome do servidor').fill(serverName);
      await pageA.getByRole('dialog').getByRole('button', { name: 'Criar servidor' }).click();

      await expect(pageA.getByRole('heading', { name: serverName, level: 1 })).toBeVisible();
      await expect(pageA).toHaveURL(/\/app\/[0-9a-f-]+\/[0-9a-f-]+/);

      const serverMatch = pageA.url().match(/\/app\/([0-9a-f-]+)\//i);
      expect(serverMatch).not.toBeNull();
      createdServerId = serverMatch![1];

      // Configura os dois canais de voz no servidor criado ("Geral" e "Jogos")
      // para validar a migração suave (channel_switch) na etapa 7.
      psql(`
        UPDATE channels SET name = 'Geral' WHERE server_id = '${createdServerId}' AND type = 'voice';
        INSERT INTO channels (server_id, name, type, position) VALUES ('${createdServerId}', 'Jogos', 'voice', 2);
      `);
      await pageA.reload();

      const voiceSectionA = pageA.locator('section[aria-label="Canais de voz"]');
      await expect(voiceSectionA.getByRole('button', { name: 'Geral' })).toBeVisible();
      await expect(voiceSectionA.getByRole('button', { name: 'Jogos' })).toBeVisible();

      // -----------------------------------------------------------------------
      // 3. Convite: Gera link de convite -> Copia URL
      // -----------------------------------------------------------------------
      await pageA.getByRole('button', { name: 'Convidar pessoas' }).click();
      const inviteDialog = pageA.getByRole('dialog');
      await expect(inviteDialog).toBeVisible();
      await inviteDialog.getByRole('button', { name: 'Gerar novo convite' }).click();

      const linkInput = inviteDialog.getByRole('textbox', { name: 'Link do convite' });
      await expect(linkInput).toBeVisible();
      const inviteUrl = await linkInput.inputValue();
      expect(inviteUrl).toMatch(/\/invite\/[A-Z2-9]{6}$/);

      await inviteDialog.getByRole('button', { name: 'Copiar link do convite' }).click();
      await expect(inviteDialog.getByText('Copiado!')).toBeVisible();
      await pageA.keyboard.press('Escape');
      await expect(inviteDialog).toBeHidden();

      // -----------------------------------------------------------------------
      // 4. Usuário B (Convidado): Abre link -> Registra -> Aceita automaticamente
      // -----------------------------------------------------------------------
      await pageB.goto(inviteUrl);
      await expect(pageB.getByText('Você foi convidado para')).toBeVisible();
      await expect(pageB.getByText(serverName)).toBeVisible();

      await pageB.getByRole('link', { name: 'Criar conta' }).click();
      await expect(pageB).toHaveURL(/\/register/);
      await pageB.getByLabel('Nome de usuário').fill(userB.username);
      await pageB.getByLabel('E-mail').fill(userB.email);
      await pageB.getByLabel('Senha').fill(userB.password);
      await pageB.getByRole('button', { name: 'Criar conta' }).click();

      // Volta automaticamente para /invite/:code, aceita o convite e entra no servidor
      await expect(pageB).toHaveURL(new RegExp(`/app/${createdServerId}/`));
      await expect(pageB.getByRole('heading', { name: serverName, level: 1 })).toBeVisible();

      // -----------------------------------------------------------------------
      // 5. Validação de Presença em tempo real (A vê B e B vê A online)
      // -----------------------------------------------------------------------
      const membersA = pageA.locator('section[aria-label="Membros online"]');
      const membersB = pageB.locator('section[aria-label="Membros online"]');

      await expect(membersA).toContainText('Online — 2');
      await expect(membersA).toContainText(userA.username);
      await expect(membersA).toContainText(userB.username);

      await expect(membersB).toContainText('Online — 2');
      await expect(membersB).toContainText(userA.username);
      await expect(membersB).toContainText(userB.username);

      // -----------------------------------------------------------------------
      // 6. Chat Persistente: A envia "Olá Mundo" -> B recebe -> Reload B -> Persiste
      // -----------------------------------------------------------------------
      const textSectionA = pageA.locator('section[aria-label="Canais de texto"]');
      const textSectionB = pageB.locator('section[aria-label="Canais de texto"]');
      await textSectionA.getByRole('button', { name: 'geral' }).click();
      await textSectionB.getByRole('button', { name: 'geral' }).click();

      const logA = pageA.getByRole('log');
      const logB = pageB.getByRole('log');
      await expect(logA).toBeVisible();
      await expect(logB).toBeVisible();

      const composerA = pageA.locator('textarea');
      await composerA.fill('Olá Mundo');
      await composerA.press('Enter');

      await expect(logA).toContainText('Olá Mundo');
      await expect(logB).toContainText('Olá Mundo');

      // Recarrega a página de B e confirma que o histórico persistido no PostgreSQL mantém a mensagem
      await pageB.reload();
      await expect(pageB.getByRole('log')).toContainText('Olá Mundo');

      // -----------------------------------------------------------------------
      // 7. Voz & Switch: Ambos entram em "Geral" -> WebRTC conectado -> A muda para "Jogos"
      // -----------------------------------------------------------------------
      const voiceSectionB = pageB.locator('section[aria-label="Canais de voz"]');

      await voiceSectionA.getByRole('button', { name: 'Geral' }).click();
      await pageA.getByRole('button', { name: 'Entrar na sala' }).click();

      await voiceSectionB.getByRole('button', { name: 'Geral' }).click();
      await pageB.getByRole('button', { name: 'Entrar na sala' }).click();

      // Ambos enxergam 2/6 participantes e conexão WebRTC P2P ativa
      await expect(pageA.getByLabel('2 de 6 participantes')).toBeVisible();
      await expect(pageB.getByLabel('2 de 6 participantes')).toBeVisible();
      await waitForWebRTCConnected(pageA);
      await waitForWebRTCConnected(pageB);

      const signalingCountBeforeSwitch = await pageA.evaluate(() => {
        const w = window as unknown as InstrumentedWindow;
        return w.__veltSignalingSockets.length;
      });
      expect(signalingCountBeforeSwitch).toBeGreaterThanOrEqual(1);

      // A migra para o canal de voz "Jogos" sem sair da chamada
      await voiceSectionA.getByRole('button', { name: 'Jogos' }).click();

      // Valida que A NÃO passou pelo lobby e migrou suavemente mantendo a chamada e o mesmo WebSocket
      await expect(pageA.getByRole('button', { name: 'Entrar na sala' })).toHaveCount(0);
      const callBarA = pageA.locator('section[aria-label="Chamada de voz"]');
      await expect(callBarA).toContainText('Voz conectada');
      await expect(callBarA).toContainText(`${serverName} / Jogos`);
      await expect(voiceSectionA.getByRole('button', { name: /Jogos/ })).toContainText('AO VIVO');

      const socketStateAfterSwitch = await pageA.evaluate(() => {
        const w = window as unknown as InstrumentedWindow;
        const latest = w.__veltSignalingSockets[w.__veltSignalingSockets.length - 1];
        return {
          count: w.__veltSignalingSockets.length,
          readyState: latest?.readyState ?? -1,
        };
      });
      expect(socketStateAfterSwitch.count).toBe(signalingCountBeforeSwitch);
      expect(socketStateAfterSwitch.readyState).toBe(1); // WebSocket.OPEN

      // B permanece conectado em "Geral" (1/6) após A migrar
      await expect(pageB.getByLabel('1 de 6 participantes')).toBeVisible();

      // -----------------------------------------------------------------------
      // 8. Cleanup: Sair da chamada e logout de ambos os usuários
      // -----------------------------------------------------------------------
      await pageA.getByRole('button', { name: 'Sair da chamada de voz' }).click();
      await pageB.getByRole('button', { name: 'Sair da chamada de voz' }).click();

      await pageA.getByRole('button', { name: 'Sair da conta' }).click();
      await expect(pageA).toHaveURL(/\/login/);

      await pageB.getByRole('button', { name: 'Sair da conta' }).click();
      await expect(pageB).toHaveURL(/\/login/);
    } finally {
      await contextA?.close().catch(() => undefined);
      await contextB?.close().catch(() => undefined);

      // Remove apenas os usuários e servidor isolados deste teste (CASCADE limpa canais/mensagens/convites)
      try {
        psql(`DELETE FROM users WHERE email IN ('${userA.email}', '${userB.email}');`);
      } catch {
        // Ignora caso o banco não tenha registros criados
      }
    }
  });
});
