import { create } from 'zustand';

// The pictures' polite live region in a book (Replace picture…, 2026-12-13): what a picture action
// in the text did, said once (`Picture replaced. It changed in 3 places.`). It outlives the text's
// own editor, which is built again when a replace shows the text afresh.

const useLive = create<{ text: string; n: number }>()(() => ({ text: '', n: 0 }));

/** Says `text` once through the pictures' live region. */
export function announcePicture(text: string): void {
  useLive.setState((s) => ({ text, n: s.n + 1 }));
}

/** The live region itself: visually hidden, named so it is told apart from a screen's other status lines. */
export function PictureLive() {
  const { text, n } = useLive();
  return (
    <p role="status" aria-label="Picture changes" className="sr-only">
      <span key={n}>{text}</span>
    </p>
  );
}
