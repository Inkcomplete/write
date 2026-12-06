import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  base: '/write/',
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: false,
      includeAssets: ['icon.svg'],
      workbox: {
        // Precache every build asset, including lazily loaded chunks (the Claude SDK has its own,
        // loaded on the first assistant request). There is deliberately no runtimeCaching: calls
        // to api.anthropic.com always go to the network and are never stored.
        globPatterns: ['**/*.{js,css,html,svg,webmanifest}'],
        navigateFallback: 'index.html',
        // Microsoft's sign-in redirect (auth.html?code=…) must reach the real page, not the app.
        navigateFallbackDenylist: [/\/auth\.html/],
      },
      manifest: {
        name: 'Inkcomplete',
        short_name: 'Inkcomplete',
        description: 'Novel excuses for not finishing.',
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
    include: ['src/**/*.test.{ts,tsx}'],
    // Shared CI runners are several times slower; one zip test compresses 201 MB.
    testTimeout: 30_000,
  },
});
