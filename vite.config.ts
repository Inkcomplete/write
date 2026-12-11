import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { defineConfig } from 'vitest/config';
import { execSync } from 'node:child_process';
import { manualSite } from './scripts/manual/plugin.ts';

/**
 * Which copy of the app this is, shown at the foot of Settings: the build day (UTC) and the
 * short commit (git, else GITHUB_SHA shortened, else `dev`). Public facts only; nothing secret.
 * Tests get a fixed copy, so no test depends on the real commit.
 */
function buildVersion(mode: string): { commit: string; day: string } {
  if (mode === 'test') return { commit: 'abc1234', day: '2026-12-08' };
  const shortSha = (sha: string | undefined) => (sha && /^[0-9a-f]{7,40}$/.test(sha.trim()) ? sha.trim().slice(0, 7) : null);
  let commit: string | null = null;
  try {
    commit = shortSha(execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString());
  } catch {
    // Not a git checkout.
  }
  commit ??= shortSha(process.env.GITHUB_SHA) ?? 'dev';
  return { commit, day: new Date().toISOString().slice(0, 10) };
}

export default defineConfig(({ mode }) => {
  const version = buildVersion(mode);
  return {
    base: '/write/',
    define: {
      __APP_COMMIT__: JSON.stringify(version.commit),
      __APP_BUILD_DAY__: JSON.stringify(version.day),
    },
    plugins: [
      react(),
      manualSite(),
      VitePWA({
        registerType: 'autoUpdate',
        injectRegister: false,
        includeAssets: ['icon.svg'],
        workbox: {
          // Precache every build asset, including lazily loaded chunks (the Claude SDK has its own,
          // loaded on the first assistant request) and every typeface (public/fonts, about 1.5 MB),
          // so each face works offline from the first visit. There is deliberately no runtimeCaching:
          // calls to api.anthropic.com always go to the network and are never stored.
          globPatterns: ['**/*.{js,css,html,svg,webmanifest,woff2}'],
          navigateFallback: 'index.html',
          // Microsoft's sign-in redirect (auth.html?code=…) must reach the real page, not the app.
          navigateFallbackDenylist: [/\/auth\.html/, /\/manual(\/|$)/, /\/about(\/|$)/],
          // The manual and the About page are plain pages on the same site: not precached, and never
          // answered by the app shell.
          globIgnores: ['manual/**', 'about/**', 'sw-manual.js'],
          // Sends a tab that an older copy of the app answered at the manual's (or About's) address to the real page.
          importScripts: ['sw-manual.js'],
        },
        manifest: {
          name: 'Inkcomplete',
          short_name: 'Inkcomplete',
          description: 'A free, open-source writing studio for novels and screenplays. Every book starts unfinished.',
          start_url: '/write/',
          scope: '/write/',
          display: 'standalone',
          background_color: '#f4f6f5',
          theme_color: '#ffffff',
          icons: [{ src: 'icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }],
        },
      }),
    ],
    test: {
      environment: 'jsdom',
      setupFiles: ['./src/test-setup.ts'],
      include: ['src/**/*.test.{ts,tsx}', 'scripts/**/*.test.ts'],
      // Shared CI runners are several times slower; one zip test compresses 201 MB.
      testTimeout: 30_000,
    },
  };
});
