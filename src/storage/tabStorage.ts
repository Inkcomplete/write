// The browser tab's sessionStorage, as the storage sign-ins use it (microsoftAuth.ts,
// googleAuth.ts): each keeps one key there so that a reload of the same tab stays signed in. A tab's
// sessionStorage is not shared with other tabs or windows, and the browser empties it when the tab
// closes. Never localStorage, never IndexedDB.

/** The part of sessionStorage a sign-in uses. */
export type SignInStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** This tab's sessionStorage, or null where the browser has none or refuses it (private modes, storage switched off). */
export function tabStorage(): SignInStorage | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  } catch {
    return null;
  }
}
