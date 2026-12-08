// Which copy of the app is running: set at build time by vite.config.ts (`define`).
declare const __APP_COMMIT__: string;
declare const __APP_BUILD_DAY__: string;

/** The short commit (`dev` when unknown) and the build day as an ISO day (`2026-12-08`, UTC). */
export const APP_VERSION: { readonly commit: string; readonly day: string } = {
  commit: __APP_COMMIT__,
  day: __APP_BUILD_DAY__,
};
