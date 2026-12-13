import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './app/App';
import { applyTheme, followOtherTabs } from './app/theme';
import { watchForUpdates } from './app/appUpdate';

// index.html set the theme before the first paint; other tabs' choices are followed from here.
applyTheme();
followOtherTabs();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// The plugin registers the service worker. watchForUpdates makes a long-open tab look for a new
// version when the writer comes back to it, and reloads the page when one takes over.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  void import('virtual:pwa-register').then(({ registerSW }) =>
    registerSW({
      immediate: true,
      onRegisteredSW: (_url, registration) => {
        if (registration) watchForUpdates(registration);
      },
    }),
  );
}
