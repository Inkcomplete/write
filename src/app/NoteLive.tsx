import { create } from 'zustand';

// The notes' polite live region (plan D17): each note action says what it did once (`Note added.`).
// One <NoteLive /> is mounted by each screen that shows notes; any note control may announce.

const useLive = create<{ text: string; n: number }>()(() => ({ text: '', n: 0 }));

/** Says `text` once through the notes' live region. */
/** What a note write that failed says, on the control and in Note changes (final review I3). */
export const NOTE_SAVE_FAILED = 'Could not save this note. Try again.';

export function announceNote(text: string): void {
  useLive.setState((s) => ({ text, n: s.n + 1 }));
}

/** The live region itself: visually hidden, named so it is told apart from a screen's other status lines. */
export function NoteLive() {
  const { text, n } = useLive();
  return (
    <p role="status" aria-label="Note changes" className="sr-only">
      <span key={n}>{text}</span>
    </p>
  );
}
