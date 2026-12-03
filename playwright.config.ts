import { defineConfig } from '@playwright/test';

const appUrl = process.env.E2E_APP_URL ?? 'http://localhost:5199';

export default defineConfig({
  testDir: './tests/e2e',
  // Artefatos de falha (screenshot, vídeo, trace). Fora do git (.gitignore).
  outputDir: './e2e-tests',
  timeout: 90_000,
  expect: {
    timeout: 15_000,
  },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: appUrl,
    channel: process.env.PLAYWRIGHT_CHROME_CHANNEL || 'chrome',
    headless: true,
    viewport: { width: 1366, height: 800 },
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    trace: 'retain-on-failure',
    permissions: ['microphone', 'camera', 'clipboard-read', 'clipboard-write'],
    launchOptions: {
      args: [
        '--use-fake-ui-for-media-stream',
        '--use-fake-device-for-media-stream',
        '--autoplay-policy=no-user-gesture-required',
        '--disable-background-timer-throttling',
        '--disable-renderer-backgrounding',
        '--disable-backgrounding-occluded-windows',
      ],
    },
  },
});
