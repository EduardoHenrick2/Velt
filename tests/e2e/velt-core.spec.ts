// tests/e2e/velt-core.spec.ts
//
// Fluxos principais do Velt (T34), cada teste com o próprio usuário:
//   1. registro → login → criar servidor → entrar na sala de voz → controles e
//      contador "1/6 na chamada" → sair → volta ao hub;
//   2. mensagem no canal de texto e no chat da chamada (salvo, T7) → reload → continua lá;
//   3. trocar foto (Configurações → Identidade) → src /api/users/{id}/avatar → reload → continua.
//
// Roda com `npm run test:e2e` (scripts/run-e2e.mjs sobe Postgres, Go e Vite).
// Os textos vêm de client/src/copy (mesmas constantes da interface), para o
// teste não quebrar quando só o texto muda.
import { deflateSync } from 'node:zlib';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

import { CALL_CHAT_SAVED_NOTICE, LABELS } from '../../client/src/copy/labels';
import { TOOLTIPS, cameraTooltip, micTooltip, withShortcut } from '../../client/src/copy/tooltips';
import {
  DEFAULT_TEXT_CHANNEL,
  callControls,
  createServer,
  enterVoiceButton,
  joinVoiceRoom,
  leaveVoiceRoom,
  login,
  logout,
  register,
  serverHeading,
  skipOnboarding,
  uniqueUser,
} from './helpers';

// --- PNG gerado no teste (sem arquivo no repositório) ------------------------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

/** PNG RGB de cor sólida, size×size (válido para png.DecodeConfig do servidor). */
function solidPng(size: number, rgb: [number, number, number]): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // truecolor RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const row = Buffer.alloc(1 + size * 3);
  for (let x = 0; x < size; x += 1) row.set(rgb, 1 + x * 3); // filtro 0 no byte 0
  const raw = Buffer.concat(Array.from({ length: size }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

/**
 * Cartão de perfil no rodapé da barra lateral (ServerSidebar.tsx, aside "Navegação principal").
 * O topo (TopNavBar) tem outro botão de perfil; o escopo evita depender do rótulo dele.
 */
function profileCard(page: Page) {
  return page
    .getByRole('complementary', { name: 'Navegação principal' })
    .getByRole('button', { name: TOOLTIPS.profileAndSettings, exact: true });
}

// --- Testes --------------------------------------------------------------------

test.describe('Velt: fluxos principais (T34)', () => {
  test.beforeEach(async ({ page }) => {
    await skipOnboarding(page);
  });

  test('registro, login, criar servidor, entrar e sair da sala de voz', async ({ page }) => {
    const user = uniqueUser('core');
    const serverName = `E2E Voz ${Date.now().toString(36)}`;

    await register(page, user);

    // Sai e entra de novo com a conta recém-criada.
    await logout(page);
    await login(page, user);

    await createServer(page, serverName);

    await expect(enterVoiceButton(page)).toBeVisible();
    await joinVoiceRoom(page);

    // Sinalização conectada (CallConnectionStatus no cabeçalho da chamada).
    await expect(
      page.getByRole('status').filter({ hasText: new RegExp(`^${LABELS.status.connected}$`) }).first(),
    ).toBeVisible({ timeout: 30_000 });

    // Controles da chamada: microfone, câmera e sair.
    const controls = callControls(page);
    await expect(controls).toBeVisible();

    // Rótulo muda com o estado: "Desativar microfone (M)" ↔ "Ativar microfone (M)".
    const micNames = [withShortcut(micTooltip(true), 'M'), withShortcut(micTooltip(false), 'M')];
    const mic = controls
      .getByRole('button', { name: micNames[0], exact: true })
      .or(controls.getByRole('button', { name: micNames[1], exact: true }));
    await expect(mic).toBeVisible();
    const micLabelBefore = await mic.getAttribute('aria-label');
    await mic.click();
    await expect(mic).not.toHaveAttribute('aria-label', micLabelBefore ?? '');

    const camNames = [withShortcut(cameraTooltip(true), 'C'), withShortcut(cameraTooltip(false), 'C')];
    const cam = controls
      .getByRole('button', { name: camNames[0], exact: true })
      .or(controls.getByRole('button', { name: camNames[1], exact: true }));
    await expect(cam).toBeVisible();
    const camLabelBefore = await cam.getAttribute('aria-label');
    await cam.click();
    await expect(cam).not.toHaveAttribute('aria-label', camLabelBefore ?? '');

    await expect(controls.getByRole('button', { name: TOOLTIPS.leaveCall, exact: true })).toBeVisible();
    await leaveVoiceRoom(page, serverName);
  });

  test('mensagens do canal de texto e do chat da chamada continuam depois do reload', async ({ page }) => {
    const user = uniqueUser('chat');
    const serverName = `E2E Chat ${Date.now().toString(36)}`;
    const textMessage = `Mensagem salva ${Date.now().toString(36)}`;
    const callMessage = `Chat da chamada ${Date.now().toString(36)}`;

    await register(page, user);
    const serverId = await createServer(page, serverName);

    // --- Canal de texto -------------------------------------------------------
    await page
      .getByRole('region', { name: LABELS.textChannels })
      .getByRole('button', { name: new RegExp(DEFAULT_TEXT_CHANNEL) })
      .click();
    await expect(page).toHaveURL(new RegExp(`/app/${serverId}/[0-9a-f-]{36}`, 'i'));

    // TextChannelView.tsx: role="log" "Mensagens de #canal" e label sr-only "Mensagem para #canal".
    const textLog = page.getByRole('log', { name: `Mensagens de #${DEFAULT_TEXT_CHANNEL}` });
    await expect(textLog).toBeVisible();
    await page.getByLabel(`Mensagem para #${DEFAULT_TEXT_CHANNEL}`).fill(textMessage);
    await page.getByRole('button', { name: TOOLTIPS.sendMessage, exact: true }).click();
    await expect(textLog).toContainText(textMessage);

    await page.reload();
    await expect(page.getByRole('log', { name: `Mensagens de #${DEFAULT_TEXT_CHANNEL}` })).toContainText(textMessage);

    // --- Chat da chamada (salvo no canal de voz com conta, T7) ----------------
    await page.goto(`/app/${serverId}`);
    await joinVoiceRoom(page);

    // Painel lateral abre sozinho em tela ≥ 1024 px (RoomView.tsx).
    const sidePanel = page.getByLabel('Painel lateral da chamada');
    await expect(sidePanel.getByText(CALL_CHAT_SAVED_NOTICE)).toBeVisible();
    // ChatComposer.tsx: label sr-only "Mensagem"; ChatMessageList.tsx: log "Mensagens do chat".
    await sidePanel.getByLabel('Mensagem', { exact: true }).fill(callMessage);
    await sidePanel.getByRole('button', { name: TOOLTIPS.sendMessage, exact: true }).click();
    const callLog = sidePanel.getByRole('log', { name: 'Mensagens do chat' });
    await expect(callLog).toContainText(callMessage);

    await leaveVoiceRoom(page, serverName);
    await page.reload();
    await expect(serverHeading(page, serverName)).toBeVisible();
    await joinVoiceRoom(page);
    await expect(
      page.getByLabel('Painel lateral da chamada').getByRole('log', { name: 'Mensagens do chat' }),
    ).toContainText(callMessage);
    await leaveVoiceRoom(page, serverName);
  });

  test('trocar foto do perfil mostra o avatar do servidor e continua depois do reload', async ({ page }) => {
    const user = uniqueUser('foto');

    await register(page, user);

    // Cartão de perfil na barra lateral abre "Perfil e configurações".
    await profileCard(page).click();
    const settings = page.getByRole('dialog');
    await expect(settings).toBeVisible();
    // SettingsModal.tsx TABS: aba "Identidade" (texto local, não está em copy/).
    await settings.getByRole('tab', { name: 'Identidade' }).click();

    const png = solidPng(16, [6, 214, 240]);
    const uploadResponse = page.waitForResponse(
      (res) => res.url().includes('/api/me/avatar') && res.request().method() === 'PUT',
    );
    const chooserPromise = page.waitForEvent('filechooser');
    await settings.getByRole('button', { name: LABELS.changePhoto }).click();
    const chooser = await chooserPromise;
    await chooser.setFiles({ name: 'avatar-e2e.png', mimeType: 'image/png', buffer: png });

    const response = await uploadResponse;
    expect(response.status()).toBe(200);
    const body = (await response.json()) as { user: { id: string; avatarUrl: string | null } };
    const userId = body.user.id;
    expect(body.user.avatarUrl).toContain(`/api/users/${userId}/avatar`);

    // O mesmo <img> serve para o uploader (aria-hidden) e para o cartão de perfil.
    const avatarImgs = page.locator(`img[src*="/api/users/${userId}/avatar"]`);
    // O diálogo mostra a foto no cabeçalho e no painel Identidade; confere a do uploader.
    const identityPanel = settings.getByRole('tabpanel', { name: 'Identidade' });
    await expect(identityPanel.locator(`img[src*="/api/users/${userId}/avatar"]`)).toBeVisible();
    await expect(settings.getByRole('button', { name: LABELS.changePhoto })).toBeEnabled();
    // Carregou de verdade (Avatar.tsx tira o <img> e volta às iniciais se falhar).
    await expect
      .poll(async () => avatarImgs.first().evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0))
      .toBe(true);

    await page.keyboard.press('Escape');
    await expect(settings).toBeHidden();

    await page.reload();
    const cardImg = profileCard(page).locator(`img[src*="/api/users/${userId}/avatar"]`);
    await expect(cardImg).toBeVisible();
    await expect
      .poll(async () => cardImg.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0))
      .toBe(true);
  });
});
