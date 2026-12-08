// A copy of the app installed before the manual (or the About page) existed answers its address with the app itself.
// A newer copy normally waits until every tab is closed, so that it never swaps the app under someone who
// is writing. If the only open tabs are ones that asked for the manual, nobody is writing: take over at once
// and send those tabs to the real page.
const isManual = (tab) => /\/(manual|about)(\/|$)/.test(new URL(tab.url).pathname);

self.addEventListener('install', (event) => {
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((tabs) => {
      if (tabs.length > 0 && tabs.every(isManual)) return self.skipWaiting();
      return undefined;
    }),
  );
});

self.addEventListener('activate', () => {
  // Not waited for: a tab being sent to the real page waits for this copy to finish starting.
  void self.clients
    .matchAll({ type: 'window', includeUncontrolled: true })
    .then((tabs) => Promise.all(tabs.filter(isManual).map((tab) => tab.navigate(tab.url).catch(() => undefined))));
});
