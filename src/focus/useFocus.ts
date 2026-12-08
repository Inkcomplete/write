import { create } from 'zustand';
import { focusPrefs } from '../goals/prefs';

// Focus mode (step 10, preflight F2, F26–F29): one switch for the open book, with the browser's full
// screen asked for when this device's box says so. The screens hide what is not the text; the
// editors read `on` at run time (focusExtension.ts), so turning it on never remounts an editor.
// A refused or missing full screen is ignored: focus mode carries on without it (F29). Leaving takes
// back only a full screen that focus mode asked for, and the browser leaving that full screen (its
// own Escape, F11) leaves focus mode.

interface FocusState {
  on: boolean;
  /** The last thing said to screen readers (`n` makes the same words a new announcement). */
  said: { text: string; n: number };
  enter(): Promise<void>;
  leave(): Promise<void>;
  toggle(): Promise<void>;
}

export const ENTERED = 'Focus mode. Press Escape to leave.';
export const LEFT = 'Left focus mode.';

/** Whether the full screen now shown is one focus mode asked for. */
let ours = false;
/** Counts entries, so a full screen granted after the writer left again is taken back. */
let entry = 0;

async function exitOurs(): Promise<void> {
  if (!ours) return;
  ours = false;
  if (!document.fullscreenElement) return;
  try {
    await document.exitFullscreen();
  } catch {
    // already gone
  }
}

export const useFocus = create<FocusState>()((set, get) => ({
  on: false,
  said: { text: '', n: 0 },
  async enter() {
    if (get().on) return;
    const mine = ++entry;
    set((s) => ({ on: true, said: { text: ENTERED, n: s.said.n + 1 } }));
    // Asked for at once, inside the writer's click or key press, or the browser refuses it.
    const root = typeof document === 'undefined' ? null : document.documentElement;
    if (!focusPrefs().fullScreen || !root || !document.fullscreenEnabled || document.fullscreenElement || !root.requestFullscreen) return;
    try {
      await root.requestFullscreen();
    } catch {
      return; // refused (no recent gesture, an iframe, a phone): focus mode carries on
    }
    ours = true;
    if (!get().on || mine !== entry) await exitOurs();
  },
  async leave() {
    if (!get().on) return;
    entry++;
    set((s) => ({ on: false, said: { text: LEFT, n: s.said.n + 1 } }));
    await exitOurs();
  },
  async toggle() {
    await (get().on ? get().leave() : get().enter());
  },
}));

if (typeof document !== 'undefined') {
  document.addEventListener('fullscreenchange', () => {
    if (document.fullscreenElement || !ours) return;
    // The browser left the full screen focus mode asked for: focus mode ends with it.
    ours = false;
    void useFocus.getState().leave();
  });
}

/**
 * Ctrl+Alt+F, or Cmd+Option+F on a Mac, matched by the key's place as the notes' chords are, so the
 * character Option types does not matter. Never with Shift (Ctrl+Shift+F is Find and replace) and
 * never AltGr, which Windows reports as Ctrl+Alt and which types letters.
 */
export const isFocusChord = (e: KeyboardEvent): boolean =>
  e.code === 'KeyF' && e.altKey && (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.getModifierState?.('AltGraph');

/**
 * The notes' chords in the text (Ctrl+Alt+M: a note here; Ctrl+Alt+N: go to the note), matched as
 * the editor matches them. In focus mode the margin they open is hidden, so they leave it first.
 */
export const isNoteChord = (e: KeyboardEvent): boolean =>
  (e.code === 'KeyM' || e.code === 'KeyN') && e.altKey && (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.getModifierState?.('AltGraph');

/**
 * Escapes the editor let through. ProseMirror marks every Escape pressed in the text as handled
 * (`preventDefault`), so the page cannot tell from the event alone whether something in the editor
 * (a suggested continuation) took it. The focus extension, asked last, marks those nobody took.
 */
const freeEscapes = new WeakSet<Event>();
export const markEscapeFree = (e: Event): void => void freeEscapes.add(e);
/** An Escape that nothing before focus mode took: not handled, or handled only by the editor's default. */
export const escapeIsFree = (e: KeyboardEvent): boolean => e.key === 'Escape' && !e.isComposing && (!e.defaultPrevented || freeEscapes.has(e));
