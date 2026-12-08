import { describe, expect, it } from 'vitest';
import { TYPED_MS, typed } from './typed';

/** Types `word`, a key every `gap` ms from `t0`; whether the last key completed it. */
function typeWord(word: string, gap = 100, t0 = 0) {
  let s = typed.none;
  let done = false;
  [...word].forEach((k, i) => {
    const r = typed.key(s, k, t0 + i * gap);
    s = r.state;
    done = r.done;
  });
  return done;
}

describe('typing p l o t r i s', () => {
  it('in a row opens the game', () => {
    expect(typeWord('plotris')).toBe(true);
    expect(typeWord('PLOTRIS')).toBe(true);
  });

  it('within 3 s, counted from the first letter', () => {
    expect(TYPED_MS).toBe(3000);
    expect(typeWord('plotris', 500)).toBe(true); // 3 s exactly
    expect(typeWord('plotris', 501)).toBe(false);
  });

  it('any other key starts it again; a p starts it afresh', () => {
    expect(typeWord('plotxris')).toBe(false);
    expect(typeWord('plotplotris')).toBe(true);
    expect(typeWord('pplotris')).toBe(true);
  });

  it('a late start is no start: the letters after 3 s begin again', () => {
    let s = typed.none;
    for (const k of 'plo') s = typed.key(s, k, 0).state;
    // 4 s later: “plotris” typed from scratch still opens it.
    let done = false;
    [...'plotris'].forEach((k, i) => {
      const r = typed.key(s, k, 4000 + i * 10);
      s = r.state;
      done = r.done;
    });
    expect(done).toBe(true);
  });
});
