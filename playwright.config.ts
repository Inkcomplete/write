import { defineConfig } from '@playwright/test';
import { APP_PORT, APP_URL } from './e2e/helpers/app';

const executablePath = process.env.PW_CHROMIUM_PATH;

export default defineConfig({
  testDir: 'e2e',
  workers: 1,
  use: {
    baseURL: APP_URL,
    trace: 'off',
    ...(executablePath ? { launchOptions: { executablePath } } : {}),
  },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
  webServer: {
    // Port 4173, or PW_PORT for a second run on the same machine.
    command: `npm run build && npm run preview -- --port ${APP_PORT} --strictPort`,
    url: APP_URL,
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
    // The tests talk to a fake Google and a fake Microsoft only. This overrides the real ids in
    // .env.production for the test build, wherever the tests run (Vite never lets a .env file
    // override the environment).
    env: { VITE_GOOGLE_CLIENT_ID: 'test', VITE_MICROSOFT_CLIENT_ID: 'test' },
  },
});
