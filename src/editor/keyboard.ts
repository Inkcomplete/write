// Whether this device has a hardware keyboard, as far as a web page can tell. Continue offers
// suggestions by itself only where its keys (Tab to accept, Ctrl/Cmd+Enter to ask) can be used.
//
// How it is told, erring towards "a keyboard is there":
// - A device whose pointers are all coarse (`(pointer: coarse)` matches and `(any-pointer: fine)`
//   does not: a phone or tablet with nothing attached) counts as having no keyboard until a key
//   press only a hardware keyboard makes is seen in this session.
// - Such a key press is a keydown, not part of a composition and not the `Unidentified` /
//   keyCode 229 that on-screen keyboards send, of a key on-screen keyboards do not have (Tab,
//   Escape, the arrows, Home, End, Page Up/Down, Insert, Delete, F1–F24, Control, Alt, Meta,
//   Caps Lock), or any key held with Control, Alt or Meta. Letters, digits, Space, Backspace,
//   Enter and Shift prove nothing: on-screen keyboards send those too.
// - Every other device (any fine pointer, or a browser without matchMedia) counts as having one.
import { create } from 'zustand';

const HARDWARE_ONLY = new Set([
  'Tab',
  'Escape',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Home',
  'End',
  'PageUp',
  'PageDown',
  'Insert',
  'Delete',
  'Control',
  'Alt',
  'AltGraph',
  'Meta',
  'CapsLock',
]);

/** Whether `e` came from a key that only a hardware keyboard has. */
export function isHardwareKey(e: KeyboardEvent): boolean {
  if (e.isComposing || e.keyCode === 229 || e.key === 'Unidentified' || !e.key) return false;
  return HARDWARE_ONLY.has(e.key) || /^F\d{1,2}$/.test(e.key) || e.ctrlKey || e.altKey || e.metaKey;
}

function touchOnly(): boolean {
  if (typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(pointer: coarse)').matches && !window.matchMedia('(any-pointer: fine)').matches;
}

const useStore = create<{ seen: boolean }>(() => ({ seen: false }));
let listening = false;

function onKeyDown(e: KeyboardEvent): void {
  if (!useStore.getState().seen && isHardwareKey(e)) useStore.setState({ seen: true });
}

/** Starts watching key presses (once per page). */
export function watchKeyboard(): void {
  if (listening) return;
  listening = true;
  window.addEventListener('keydown', onKeyDown, true);
}

/** Whether to treat this device as having a hardware keyboard now. */
export function hasHardwareKeyboard(): boolean {
  watchKeyboard();
  return useStore.getState().seen || !touchOnly();
}

/** Calls `listener` once a hardware key press is first seen. */
export function subscribeKeyboard(listener: () => void): () => void {
  return useStore.subscribe((now, before) => {
    if (now.seen && !before.seen) listener();
  });
}

/** As hasHardwareKeyboard; re-renders when a hardware key press is first seen. */
export function useHardwareKeyboard(): boolean {
  watchKeyboard();
  const seen = useStore((s) => s.seen);
  return seen || !touchOnly();
}

export function resetKeyboardForTests(): void {
  useStore.setState({ seen: false });
}
