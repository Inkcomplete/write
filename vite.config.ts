import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { defineConfig } from 'vitest/config';
import { manualSite } from './scripts/manual/plugin.ts';

export default defineConfig({
  base: '/write/',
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
        navigateFallbackDenylist: [/\/auth\.html/, /\/manual(\/|$)/],
        // The manual is plain pages on the same site: not precached, and never answered by the app shell.
        globIgnores: ['manual/**', 'sw-manual.js'],
        // Sends a tab that an older copy of the app answered at the manual's address to the real page.
        importScripts: ['sw-manual.js'],
      },
      manifest: {
        name: 'Inkcomplete',
        short_name: 'Inkcomplete',
        description: 'Every book starts unfinished.',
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
});
