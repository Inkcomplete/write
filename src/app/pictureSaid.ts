import { create } from 'zustand';

// What Replace picture… (2026-12-13) said in the text: `Picture replaced. It changed in 3 places.`,
// and the new picture it is about. The bar of that picture shows it (a muted, polite line). It lives
// here, not in the bar, because the text's editor can be built again when the text is shown afresh.

const useSaid = create<{ text: string; id: string | null; n: number }>()(() => ({ text: '', id: null, n: 0 }));

/** Says `text` in the bar of picture `id` (empty text: nothing to say). */
export function sayAboutPicture(text: string, id: string | null = null): void {
  useSaid.setState((s) => ({ text, id, n: s.n + 1 }));
}

/** What to say in the bar of picture `id`, or ''. */
export function usePictureSaid(id: string | null): string {
  return useSaid((s) => (id !== null && s.id === id ? s.text : ''));
}
