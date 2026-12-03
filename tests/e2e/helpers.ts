// tests/e2e/helpers.ts
//
// Passos comuns dos testes E2E (T34). Os textos vêm de client/src/copy quando
// existem lá; os que estão só no componente ficam aqui com o arquivo de origem
// no comentário (são os seletores mais frágeis).
import { expect } from '@playwright/test';
import type { BrowserContext, Page } from '@playwright/test';

import { LABELS, inCallCount } from '../../client/src/copy/labels';
import { TOOLTIPS } from '../../client/src/copy/tooltips';
import { ONBOARDING_STORAGE_KEY } from '../../client/src/components/onboarding/tourMachine';
import { MAX_ROOM_USERS } from '../../client/src/services/roomLimits';

// Nomes que o servidor dá aos canais de um servidor novo
// (server/internal/api/server_handlers.go:87-88).
export const DEFAULT_TEXT_CHANNEL = 'geral';
export const DEFAULT_VOICE_CHANNEL = 'Sala de voz';

export interface TestUser {
  username: string;
  email: string;
  password: string;
}

export function uniqueUser(prefix: string): TestUser {
  const suffix = `${Date.now().toString(36)}${Math.random().toString(16).slice(2, 6)}`;
  return {
    // authValidation.ts: 3 a 32 caracteres, [A-Za-z0-9_.-]
    username: `${prefix}_${suffix}`.slice(0, 32),
    email: `${prefix}_${suffix}@velt.test`,
    password: 'SenhaForteE2E!123',
  };
}

/** Pula o tour de boas-vindas (T26): o balão fica por cima dos botões. */
export async function skipOnboarding(target: Page | BrowserContext): Promise<void> {
  await target.addInitScript((key) => {
    try {
      window.localStorage.setItem(key, 'done');
    } catch {
      // storage indisponível: o tour aparece, mas não deve quebrar o teste
    }
  }, ONBOARDING_STORAGE_KEY);
}

/** Preenche e envia o cadastro na página atual (/register). Não espera o destino. */
export async function submitRegisterForm(page: Page, user: TestUser): Promise<void> {
  // Rótulos e botão em client/src/pages/RegisterPage.tsx (não estão em copy/).
  await page.getByLabel('Nome de usuário').fill(user.username);
  await page.getByLabel('E-mail').fill(user.email);
  await page.getByLabel('Senha', { exact: true }).fill(user.password);
  // Único checkbox da página: "Li e aceito os Termos de Uso e a Política de Privacidade".
  // Sem ele o botão "Criar conta" fica desabilitado (RegisterPage.tsx:217).
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Criar conta' }).click();
}

export async function register(page: Page, user: TestUser): Promise<void> {
  await page.goto('/register');
  await submitRegisterForm(page, user);
  await expect(page).toHaveURL(/\/app/);
}

export async function login(page: Page, user: TestUser): Promise<void> {
  await page.goto('/login');
  // client/src/pages/LoginPage.tsx
  await page.getByLabel('E-mail').fill(user.email);
  await page.getByLabel('Senha', { exact: true }).fill(user.password);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page).toHaveURL(/\/app/);
}

export async function logout(page: Page): Promise<void> {
  // TopNavBar.tsx (o ChannelSidebar também tem um, por isso o first()).
  await page.getByRole('button', { name: TOOLTIPS.logout, exact: true }).first().click();
  await expect(page).toHaveURL(/\/login/);
}

/** Cria um servidor e espera o hub dele abrir. Devolve o id (da URL). */
export async function createServer(page: Page, name: string): Promise<string> {
  // Barra lateral (aria-label) e estado vazio têm "Criar servidor"; os dois abrem o mesmo diálogo.
  await page.getByRole('button', { name: 'Criar servidor' }).first().click();
  const dialog = page.getByRole('dialog');
  // client/src/components/layout/CreateServerDialog.tsx
  await dialog.getByLabel('Nome do servidor').fill(name);
  await dialog.getByRole('button', { name: 'Criar servidor' }).click();
  await expect(dialog).toBeHidden();
  await expect(serverHeading(page, name)).toBeVisible();
  await expect(page).toHaveURL(/\/app\/[0-9a-f-]{36}/i);
  const match = /\/app\/([0-9a-f-]{36})/i.exec(page.url());
  expect(match).not.toBeNull();
  return match![1];
}

/** Título do hub do servidor (ServerHubView.tsx, h1). */
export function serverHeading(page: Page, serverName: string) {
  return page.getByRole('heading', { level: 1, name: serverName });
}

export function voiceRoomsRegion(page: Page) {
  return page.getByRole('region', { name: LABELS.voiceRooms });
}

/** Botão "Entrar" do RoomCard (aria-label `Entrar em <sala>`, RoomCard.tsx:187). */
export function enterVoiceButton(page: Page, channel: string = DEFAULT_VOICE_CHANNEL) {
  return voiceRoomsRegion(page).getByRole('button', { name: `Entrar em ${channel}`, exact: true });
}

/** ControlsBar.tsx:317: role="toolbar" aria-label="Controles da chamada" (texto local). */
export function callControls(page: Page) {
  return page.getByRole('toolbar', { name: 'Controles da chamada' });
}

export function leaveCallButton(page: Page) {
  return callControls(page).getByRole('button', { name: TOOLTIPS.leaveCall, exact: true });
}

/** Contador do cabeçalho da chamada: "1/6 na chamada" (RoomView.tsx). */
export function inCallCounter(page: Page, n: number) {
  return page.getByText(inCallCount(n, MAX_ROOM_USERS), { exact: true });
}

/** Entra sozinho numa sala de voz pelo hub e espera "1/6 na chamada". */
export async function joinVoiceRoom(page: Page, channel: string = DEFAULT_VOICE_CHANNEL): Promise<void> {
  await enterVoiceButton(page, channel).click();
  await expect(inCallCounter(page, 1)).toBeVisible();
}

/** Sai pela barra da chamada e espera o hub voltar. */
export async function leaveVoiceRoom(page: Page, serverName: string): Promise<void> {
  await leaveCallButton(page).click();
  await expect(leaveCallButton(page)).toHaveCount(0);
  await expect(serverHeading(page, serverName)).toBeVisible();
  await expect(enterVoiceButton(page)).toBeVisible();
}
