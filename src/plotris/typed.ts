// Opening the game from the keyboard: the letters p l o t r i s typed in a row within 3 s, counted
// from the first letter. Pure, so it is tested without a page.
const WORD = 'plotris';
export const TYPED_MS = 3000;

export interface Typed {
  /** How many letters of the word are typed so far. */
  readonly n: number;
  /** When the first of them was typed. */
  readonly at: number;
}

export const typed = {
  none: { n: 0, at: 0 } as Typed,
  /** The state after `key` at `now`; `done` when it completes the word in time. */
  key(s: Typed, key: string, now: number): { state: Typed; done: boolean } {
    const k = key.toLowerCase();
    const going = s.n > 0 && now - s.at <= TYPED_MS ? s : typed.none;
    if (k === WORD[going.n]) {
      const next = { n: going.n + 1, at: going.n === 0 ? now : going.at };
      if (next.n === WORD.length) return { state: typed.none, done: true };
      return { state: next, done: false };
    }
    return { state: k === WORD[0] ? { n: 1, at: now } : typed.none, done: false };
  },
};
