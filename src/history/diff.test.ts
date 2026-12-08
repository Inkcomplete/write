import { describe, expect, it } from 'vitest';
import { diffWords, type DiffPart } from './diff';

const join = (parts: DiffPart[], drop: DiffPart['kind']) =>
  parts
    .filter((p) => p.kind !== drop)
    .map((p) => p.text)
    .join('');

function expectRoundTrip(before: string, after: string): DiffPart[] {
  const parts = diffWords(before, after);
  expect(join(parts, 'removed')).toBe(after);
  expect(join(parts, 'added')).toBe(before);
  for (const p of parts) expect(p.text).not.toBe('');
  for (let i = 1; i < parts.length; i++) expect(parts[i]!.kind === parts[i - 1]!.kind && parts[i]!.kind === 'same').toBe(false);
  return parts;
}

describe('diffWords', () => {
  it('identical texts are one same part; two empty texts are none', () => {
    expect(diffWords('The river dropped.\n\nMara waited.', 'The river dropped.\n\nMara waited.')).toEqual([
      { kind: 'same', text: 'The river dropped.\n\nMara waited.' },
    ]);
    expect(diffWords('', '')).toEqual([]);
  });

  it('from nothing, and to nothing', () => {
    expect(diffWords('', 'New words.')).toEqual([{ kind: 'added', text: 'New words.' }]);
    expect(diffWords('Old words.', '')).toEqual([{ kind: 'removed', text: 'Old words.' }]);
  });

  it('wholly different texts', () => {
    const parts = expectRoundTrip('cat sat', 'dog ran');
    expect(parts.some((p) => p.kind === 'removed')).toBe(true);
    expect(parts.some((p) => p.kind === 'added')).toBe(true);
  });

  it('an inserted word', () => {
    expect(diffWords('The river dropped.', 'The brown river dropped.')).toEqual([
      { kind: 'same', text: 'The ' },
      { kind: 'added', text: 'brown ' },
      { kind: 'same', text: 'river dropped.' },
    ]);
  });

  it('a deleted word', () => {
    expect(diffWords('The brown river dropped.', 'The river dropped.')).toEqual([
      { kind: 'same', text: 'The ' },
      { kind: 'removed', text: 'brown ' },
      { kind: 'same', text: 'river dropped.' },
    ]);
  });

  it('a changed word is removed, then added; punctuation is its own token', () => {
    expect(diffWords('The river dropped.', 'The river rose!')).toEqual([
      { kind: 'same', text: 'The river ' },
      { kind: 'removed', text: 'dropped.' },
      { kind: 'added', text: 'rose!' },
    ]);
  });

  it('wholly unchanged paragraphs collapse to one same part', () => {
    const before = 'One one.\n\nTwo two.\n\nThree three.\n\nFour four.';
    const after = 'One one.\n\nTwo two.\n\nThree changed.\n\nFour four.';
    const parts = expectRoundTrip(before, after);
    expect(parts[0]).toEqual({ kind: 'same', text: 'One one.\n\nTwo two.\n\nThree ' });
    expect(parts.at(-1)).toEqual({ kind: 'same', text: '.\n\nFour four.' });
  });

  it('a moved paragraph shows as removed and added', () => {
    const before = 'Alpha paragraph here.\n\nBeta paragraph here.\n\nGamma paragraph here.';
    const after = 'Beta paragraph here.\n\nGamma paragraph here.\n\nAlpha paragraph here.';
    const parts = expectRoundTrip(before, after);
    expect(parts.find((p) => p.kind === 'removed')!.text).toContain('Alpha paragraph here.');
    expect(parts.find((p) => p.kind === 'added')!.text).toContain('Alpha paragraph here.');
  });

  it('does not split Unicode words or emoji', () => {
    const parts = expectRoundTrip('Ära naïve café 👍🏽 👨‍👩‍👧 🇸🇪 end', 'Ära naïf café 👍🏿 👨‍👩‍👧 🇳🇴 end');
    const changed = parts.filter((p) => p.kind !== 'same').map((p) => p.text.trim());
    expect(changed).toEqual(expect.arrayContaining(['naïve', 'naïf', '👍🏽', '👍🏿', '🇸🇪', '🇳🇴']));
    expect(parts.filter((p) => p.kind === 'same').map((p) => p.text).join('|')).toContain('👨‍👩‍👧');
  });

  it('keeps the round trip on generated texts (property)', () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    const pool = ['the', 'river', 'Mara', 'café', '👍🏽', ',', '.', ' ', '  ', '\n', '\n\n', 'rose', 'fell', '—', '“', '”', '*', 'x'];
    const gen = (n: number) => Array.from({ length: n }, () => pool[Math.floor(rnd() * pool.length)]).join('');
    for (let i = 0; i < 300; i++) {
      const a = gen(Math.floor(rnd() * 40));
      // b: a with a few random edits, or an unrelated text
      let b: string;
      if (rnd() < 0.2) b = gen(Math.floor(rnd() * 40));
      else {
        const chars = [...a];
        for (let e = 0; e < 3; e++) {
          const at = Math.floor(rnd() * (chars.length + 1));
          if (rnd() < 0.5) chars.splice(at, 1);
          else chars.splice(at, 0, gen(2));
        }
        b = chars.join('');
      }
      expectRoundTrip(a, b);
    }
  });

  it('a 20,000-word scene with scattered edits in under 300 ms', () => {
    const words = ['river', 'Mara', 'stone', 'water', 'the', 'and', 'quietly', 'bridge', 'salt', 'road'];
    const paragraphs: string[] = [];
    for (let p = 0; p < 400; p++) paragraphs.push(Array.from({ length: 50 }, (_, i) => words[(p * 7 + i * 3) % words.length]).join(' ') + '.');
    const before = paragraphs.join('\n\n');
    const edited = [...paragraphs];
    for (let p = 5; p < 400; p += 37) edited[p] = edited[p]!.replace('stone', 'granite').replace('quietly', 'at once');
    edited.splice(200, 0, 'A paragraph that was not there before.');
    edited.splice(100, 1);
    const after = edited.join('\n\n');
    const t = performance.now();
    const parts = diffWords(before, after);
    const ms = performance.now() - t;
    expect(join(parts, 'removed')).toBe(after);
    expect(join(parts, 'added')).toBe(before);
    expect(parts.some((p) => p.kind === 'added' && p.text.includes('granite'))).toBe(true);
    expect(ms).toBeLessThan(300);
  });

  it('one changed word in a 20,000-word paragraph is shown as that word', () => {
    const words = Array.from({ length: 20_000 }, (_, i) => `w${i % 97}`);
    const before = words.join(' ');
    words[12_345] = 'changed';
    const parts = expectRoundTrip(before, words.join(' '));
    expect(parts.filter((p) => p.kind !== 'same')).toEqual([
      { kind: 'removed', text: 'w26' },
      { kind: 'added', text: 'changed' },
    ]);
  });

  it('a large wholly rewritten text still returns quickly, paragraph by paragraph', () => {
    const before = Array.from({ length: 2000 }, (_, i) => `Old paragraph ${i} with some words in it.`).join('\n\n');
    const after = Array.from({ length: 2000 }, (_, i) => `New line ${i * 3} saying other things entirely.`).join('\n\n');
    const t = performance.now();
    const parts = diffWords(before, after);
    expect(performance.now() - t).toBeLessThan(1000);
    expect(join(parts, 'removed')).toBe(after);
    expect(join(parts, 'added')).toBe(before);
  });
});
