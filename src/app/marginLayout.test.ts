import { describe, expect, it } from 'vitest';
import { MARGIN_GAP, layoutMargin } from './marginLayout';

const tops = (m: Map<string, number>) => [...m.entries()];

describe('layoutMargin', () => {
  it('puts each post-it at the height of its words when there is room', () => {
    expect(tops(layoutMargin([{ id: 'a', want: 10, height: 50 }, { id: 'b', want: 200, height: 40 }]))).toEqual([
      ['a', 10],
      ['b', 200],
    ]);
  });

  it('pushes a post-it down so it never overlaps the one above, with the gap between them', () => {
    const m = layoutMargin([
      { id: 'a', want: 0, height: 100 },
      { id: 'b', want: 20, height: 60 },
      { id: 'c', want: 30, height: 10 },
    ]);
    expect(tops(m)).toEqual([
      ['a', 0],
      ['b', 100 + MARGIN_GAP],
      ['c', 100 + MARGIN_GAP + 60 + MARGIN_GAP],
    ]);
  });

  it('honours the gap it is given', () => {
    const m = layoutMargin([{ id: 'a', want: 0, height: 10 }, { id: 'b', want: 0, height: 10 }], 20);
    expect(m.get('b')).toBe(30);
  });

  it('keeps the order given, even when a later post-it wants a higher place', () => {
    const m = layoutMargin([{ id: 'a', want: 300, height: 20 }, { id: 'b', want: 0, height: 20 }]);
    expect(m.get('a')).toBe(300);
    expect(m.get('b')).toBe(300 + 20 + MARGIN_GAP);
  });

  it('never places anything above the top of the margin', () => {
    expect(layoutMargin([{ id: 'a', want: -40, height: 20 }]).get('a')).toBe(0);
  });

  it('lets a long list run on below the text: nothing is squeezed', () => {
    const items = Array.from({ length: 50 }, (_, i) => ({ id: `n${i}`, want: 0, height: 100 }));
    const m = layoutMargin(items);
    const values = [...m.values()];
    for (let i = 1; i < values.length; i++) expect(values[i]! - values[i - 1]!).toBe(100 + MARGIN_GAP);
    expect(values.at(-1)).toBe(49 * (100 + MARGIN_GAP));
  });

  it('gives an empty layout for no items', () => {
    expect(layoutMargin([]).size).toBe(0);
  });
});
