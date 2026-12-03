// tests/e2e/full-flow-v1.spec.ts
//
// Fluxo completo com dois usuários (dono + convidado): registro, login, servidor,
// convite, presença, chat salvo e voz WebRTC entre os dois. Atualizado para o
// fluxo atual no T34 (termos no cadastro, "Entrar em <sala>" do RoomCard, tour
// pulado, sem SQL direto).
//
// A troca suave de canal (channel_switch) precisa de um segundo canal de voz e a
// API não cria canais; esse trecho usa SQL via `docker exec` e só roda com
// E2E_HAS_DOCKER=1 (no CI o Postgres é service container, sem docker exec).
import { execFileSync } from 'node:child_process';
import { expect, test } from '@playwright/test';
import type { Browser, BrowserContext, Page } from '@playwright/test';

import { LABELS, inCallCountAria, onlineInServerCount } from '../../client/src/copy/labels';
import { TOOLTIPS } from '../../client/src/copy/tooltips';
import { MAX_ROOM_USERS } from '../../client/src/services/roomLimits';
import {
  DEFAULT_TEXT_CHANNEL,
  DEFAULT_VOICE_CHANNEL,
  callControls,
  createServer,
  enterVoiceButton,
  inCallCounter,
  joinVoiceRoom,
  leaveCallButton,
  login,
  logout,
  register,
  serverHeading,
  skipOnboarding,
  submitRegisterForm,
  uniqueUser,
} from './helpers';

const PG_CONTAINER = process.env.PG_CONTAINER ?? 'velt-postgres';
const MEDIA_PERMISSIONS = ['microphone', 'camera', 'clipboard-read', 'clipboard-write'];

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

async function newInstrumentedContext(browser: Browser): Promise<BrowserContext> {
  const context = await browser.newContext({ permissions: MEDIA_PERMISSIONS });
  await skipOnboarding(context);
  await context.addInitScript(installTelemetryScript());
  return context;
}

async function waitForWebRTCConnected(page: Page, timeoutMs = 20_000): Promise<void> {
  await expect
    .poll(
      async () =>
        page.evaluate(() => {
          const w = window as unknown as InstrumentedWindow;
          return w.__veltPeerConnections.some(
            (pc) =>
              pc.connectionState === 'connected' ||
              pc.iceConnectionState === 'connected' ||
              pc.iceConnectionState === 'completed',
          );
        }),
      { timeout: timeoutMs, message: 'Aguardando RTCPeerConnection conectar' },
    )
    .toBe(true);
}

async function signalingSockets(page: Page): Promise<{ count: number; readyState: number }> {
  return page.evaluate(() => {
    const w = window as unknown as InstrumentedWindow;
    const latest = w.__veltSignalingSockets[w.__veltSignalingSockets.length - 1];
    return { count: w.__veltSignalingSockets.length, readyState: latest?.readyState ?? -1 };
  });
}

async function openTextChannel(page: Page, channel: string): Promise<void> {
  await page
    .getByRole('region', { name: LABELS.textChannels })
    .getByRole('button', { name: new RegExp(channel) })
    .click();
}

/** TextChannelView.tsx: role="log" "Mensagens de #canal". */
function textLog(page: Page, channel: string) {
  return page.getByRole('log', { name: `Mensagens de #${channel}` });
}

test.describe('Velt v1.0 - Fluxo E2E Completo (Happy Path)', () => {
  test('registro, servidor, convite, presença em tempo real, chat persistente e voz WebRTC entre dois usuários', async ({
    browser,
  }) => {
    const userA = uniqueUser('dono');
    const userB = uniqueUser('conv');
    const serverName = `Teste V1 ${Date.now().toString(36)}`;
    const message = `Olá Mundo ${Date.now().toString(36)}`;

    let contextA: BrowserContext | null = null;
    let contextB: BrowserContext | null = null;

    try {
      // 1. Dois contextos isolados com mídia fake, tour pulado e telemetria WebRTC/WS.
      contextA = await newInstrumentedContext(browser);
      contextB = await newInstrumentedContext(browser);
      const pageA = await contextA.newPage();
      const pageB = await contextB.newPage();

      // 2. Dono: registra → sai → entra de novo → cria o servidor.
      await register(pageA, userA);
      await expect(pageA.getByRole('heading', { name: LABELS.createFirstServer })).toBeVisible();
      await logout(pageA);
      await login(pageA, userA);
      const serverId = await createServer(pageA, serverName);

      // 3. Convite: gera o link e copia.
      await pageA.getByRole('button', { name: TOOLTIPS.invite, exact: true }).click();
      const inviteDialog = pageA.getByRole('dialog');
      await expect(inviteDialog).toBeVisible();
      // InviteModal.tsx (textos locais): "Gerar novo convite", "Link do convite", "Copiar link do convite", "Copiado!".
      await inviteDialog.getByRole('button', { name: 'Gerar novo convite' }).click();
      const linkInput = inviteDialog.getByLabel('Link do convite', { exact: true });
      await expect(linkInput).toBeVisible();
      const inviteUrl = await linkInput.inputValue();
      expect(inviteUrl).toMatch(/\/invite\/[A-Za-z0-9]+$/);
      await inviteDialog.getByRole('button', { name: 'Copiar link do convite', exact: true }).click();
      await expect(inviteDialog.getByText('Copiado!')).toBeVisible();
      await pageA.keyboard.press('Escape');
      await expect(inviteDialog).toBeHidden();

      // 4. Convidado: abre o link → cria conta → o convite é aceito sozinho.
      // O link usa o APP_URL do servidor; troca só o caminho para a baseURL do teste.
      await pageB.goto(new URL(inviteUrl).pathname);
      // InvitePage.tsx (textos locais)
      await expect(pageB.getByText('Você foi convidado para')).toBeVisible();
      await expect(pageB.getByText(serverName)).toBeVisible();
      await pageB.getByRole('link', { name: 'Criar conta' }).click();
      await expect(pageB).toHaveURL(/\/register/);
      await submitRegisterForm(pageB, userB);
      await expect(pageB).toHaveURL(new RegExp(`/app/${serverId}`));
      await expect(serverHeading(pageB, serverName)).toBeVisible();

      // 5. Presença em tempo real: os dois veem "2 online no servidor" e os dois nomes.
      for (const page of [pageA, pageB]) {
        // Contador do cabeçalho do hub (ServerHubView é o <main>); a barra lateral tem outro botão com o mesmo texto.
        const online = page.getByRole('main').getByRole('button', { name: onlineInServerCount(2), exact: true });
        await expect(online).toBeVisible();
        await online.click();
        // MemberList.tsx: section aria-label="Membros online" (texto local).
        const members = page.getByRole('region', { name: 'Membros online' });
        await expect(members).toContainText(userA.username);
        await expect(members).toContainText(userB.username);
        await online.click();
      }

      // 6. Chat salvo: A envia → B recebe → B recarrega → a mensagem continua.
      await openTextChannel(pageA, DEFAULT_TEXT_CHANNEL);
      await openTextChannel(pageB, DEFAULT_TEXT_CHANNEL);
      await expect(textLog(pageA, DEFAULT_TEXT_CHANNEL)).toBeVisible();
      await expect(textLog(pageB, DEFAULT_TEXT_CHANNEL)).toBeVisible();

      // TextChannelView.tsx: label sr-only "Mensagem para #canal".
      await pageA.getByLabel(`Mensagem para #${DEFAULT_TEXT_CHANNEL}`).fill(message);
      await pageA.getByRole('button', { name: TOOLTIPS.sendMessage, exact: true }).click();
      await expect(textLog(pageA, DEFAULT_TEXT_CHANNEL)).toContainText(message);
      await expect(textLog(pageB, DEFAULT_TEXT_CHANNEL)).toContainText(message);

      await pageB.reload();
      await expect(textLog(pageB, DEFAULT_TEXT_CHANNEL)).toContainText(message);

      // 7. Voz: os dois entram na sala de voz → "2 de 6" → WebRTC conectado.
      await pageA.goto(`/app/${serverId}`);
      await pageB.goto(`/app/${serverId}`);
      await joinVoiceRoom(pageA);
      await enterVoiceButton(pageB).click();

      const twoInCall = inCallCountAria(2, MAX_ROOM_USERS);
      await expect(pageA.getByLabel(twoInCall, { exact: true }).first()).toBeVisible();
      await expect(pageB.getByLabel(twoInCall, { exact: true }).first()).toBeVisible();
      await expect(inCallCounter(pageA, 2)).toBeVisible();
      await expect(inCallCounter(pageB, 2)).toBeVisible();
      await waitForWebRTCConnected(pageA);
      await waitForWebRTCConnected(pageB);

      // 8. A sai: B fica sozinho (1/6). Depois B sai e os dois fazem logout.
      await leaveCallButton(pageA).click();
      await expect(serverHeading(pageA, serverName)).toBeVisible();
      await expect(inCallCounter(pageB, 1)).toBeVisible();
      await leaveCallButton(pageB).click();
      await expect(serverHeading(pageB, serverName)).toBeVisible();

      await logout(pageA);
      await logout(pageB);
    } finally {
      await contextA?.close().catch(() => undefined);
      await contextB?.close().catch(() => undefined);
    }
  });

  test('troca suave de canal de voz mantém a chamada e o mesmo WebSocket', async ({ browser }) => {
    // A API não cria canais: o segundo canal de voz entra por SQL (docker exec).
    test.skip(
      !process.env.E2E_HAS_DOCKER,
      'Precisa de E2E_HAS_DOCKER=1 e do container velt-postgres para criar o canal "Jogos" por SQL',
    );

    const user = uniqueUser('switch');
    const serverName = `Switch ${Date.now().toString(36)}`;
    const secondVoice = 'Jogos';
    let context: BrowserContext | null = null;

    try {
      context = await newInstrumentedContext(browser);
      const page = await context.newPage();

      await register(page, user);
      const serverId = await createServer(page, serverName);
      psql(
        `INSERT INTO channels (server_id, name, type, position) VALUES ('${serverId}', '${secondVoice}', 'voice', 2);`,
      );
      await page.reload();
      await expect(enterVoiceButton(page, secondVoice)).toBeVisible();

      await joinVoiceRoom(page, DEFAULT_VOICE_CHANNEL);
      await expect(callControls(page)).toBeVisible();
      await expect.poll(async () => (await signalingSockets(page)).readyState).toBe(1);
      const before = await signalingSockets(page);

      // Volta ao hub sem sair da chamada e entra no outro canal (RoomView.tsx:820).
      await page.getByRole('button', { name: 'Voltar ao hub mantendo a chamada' }).click();
      await enterVoiceButton(page, secondVoice).click();

      await expect(page.getByTitle(`${serverName} / ${secondVoice}`)).toBeVisible();
      await expect(inCallCounter(page, 1)).toBeVisible();
      const after = await signalingSockets(page);
      expect(after.count).toBe(before.count);
      expect(after.readyState).toBe(1); // WebSocket.OPEN

      await leaveCallButton(page).click();
      await expect(serverHeading(page, serverName)).toBeVisible();
    } finally {
      await context?.close().catch(() => undefined);
      try {
        psql(`DELETE FROM users WHERE email = '${user.email}';`);
      } catch {
        // Sem registros ou sem docker
      }
    }
  });
});
