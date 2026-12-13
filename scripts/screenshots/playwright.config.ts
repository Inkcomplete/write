// The screenshots of docs/screenshots and root-site (npm run screenshots). Not part of the e2e suite:
// its own config, its own folder and its own file name (*.shots.ts), which no other config matches.
// The app is served by Vite's dev server, so the script can write its demo books through the app's
// own store (demo.ts). Port 4331 unless SHOTS_PORT says otherwise; Chromium from PW_CHROMIUM_PATH if set.
import { defineConfig } from '@playwright/test';

const port = Number(process.env.SHOTS_PORT) || 4331;
const executablePath = process.env.PW_CHROMIUM_PATH;

export default defineConfig({
  testDir: '.',
  testMatch: '*.shots.ts',
  workers: 1,
  timeout: 90_000,
  expect: { timeout: 10_000 },
  reporter: 'list',
  use: {
    baseURL: `http://localhost:${port}/write/`,
    trace: 'off',
    // British English throughout, date fields included.
    launchOptions: {
      args: ['--lang=en-GB'],
      env: { ...process.env, LANG: 'en_GB.UTF-8', LANGUAGE: 'en_GB' },
      ...(executablePath ? { executablePath } : {}),
    },
  },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
  webServer: {
    command: `npx vite --port ${port} --strictPort`,
    cwd: '../..',
    url: `http://localhost:${port}/write/`,
    reuseExistingServer: false,
    timeout: 180_000,
    // No real sign-in ids: nothing here talks to Google or Microsoft.
    env: { VITE_GOOGLE_CLIENT_ID: 'test', VITE_MICROSOFT_CLIENT_ID: 'test' },
  },
});
