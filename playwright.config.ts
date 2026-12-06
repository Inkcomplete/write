import { defineConfig } from '@playwright/test';

const executablePath = process.env.PW_CHROMIUM_PATH;

export default defineConfig({
  testDir: 'e2e',
  workers: 1,
  use: {
    baseURL: 'http://localhost:4173/write/',
    trace: 'off',
    ...(executablePath ? { launchOptions: { executablePath } } : {}),
  },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
  webServer: {
    command: 'npm run build && npm run preview -- --port 4173 --strictPort',
    url: 'http://localhost:4173/write/',
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
    // The tests talk to a fake Google and a fake Microsoft only. This overrides the real ids in
    // .env.production for the test build, wherever the tests run (Vite never lets a .env file
    // override the environment).
    env: { VITE_GOOGLE_CLIENT_ID: 'test', VITE_MICROSOFT_CLIENT_ID: 'test' },
  },
});
