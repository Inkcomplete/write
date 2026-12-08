import { describe, expect, it } from 'vitest';
import { PIECES, PIECE_KINDS, rotateShape, type Shape } from './pieces';

/** A shape drawn as rows of `#` and `.`, for reading the tests. */
const draw = (s: Shape): string[] => {
  const rows = Array.from({ length: s.h }, () => Array.from({ length: s.w }, () => '.'));
  for (const [r, c] of s.cells) rows[r]![c] = '#';
  return rows.map((r) => r.join(''));
};

const turns = (s: Shape, n: number): Shape => {
  let t = s;
  for (let i = 0; i < n; i++) t = rotateShape(t);
  return t;
};

describe('the eight pieces', () => {
  it('are our own set of eight, with 1 to 5 cells', () => {
    expect(PIECE_KINDS).toEqual(['one', 'two', 'three', 'corner', 'square', 'step', 'plus', 'u']);
    expect(PIECE_KINDS.map((k) => PIECES[k].cells.length)).toEqual([1, 2, 3, 3, 4, 4, 5, 5]);
  });

  it('draw as described', () => {
    expect(draw(PIECES.one)).toEqual(['#']);
    expect(draw(PIECES.two)).toEqual(['##']);
    expect(draw(PIECES.three)).toEqual(['###']);
    expect(draw(PIECES.corner)).toEqual(['#.', '##']);
    expect(draw(PIECES.square)).toEqual(['##', '##']);
    expect(draw(PIECES.step)).toEqual(['.##', '##.']);
    expect(draw(PIECES.plus)).toEqual(['.#.', '###', '.#.']);
    expect(draw(PIECES.u)).toEqual(['#.#', '###']);
  });

  it('rotate a quarter turn clockwise about the bounding box', () => {
    expect(draw(rotateShape(PIECES.two))).toEqual(['#', '#']);
    expect(draw(rotateShape(PIECES.three))).toEqual(['#', '#', '#']);
    expect([1, 2, 3].map((n) => draw(turns(PIECES.corner, n)))).toEqual([
      ['##', '#.'],
      ['##', '.#'],
      ['.#', '##'],
    ]);
    expect(draw(rotateShape(PIECES.step))).toEqual(['#.', '##', '.#']);
    expect([1, 2, 3].map((n) => draw(turns(PIECES.u, n)))).toEqual([
      ['##', '#.', '##'],
      ['###', '#.#'],
      ['##', '.#', '##'],
    ]);
  });

  it('the plus and the square do not change when turned', () => {
    expect(draw(rotateShape(PIECES.plus))).toEqual(draw(PIECES.plus));
    expect(draw(rotateShape(PIECES.square))).toEqual(draw(PIECES.square));
    expect(draw(rotateShape(PIECES.one))).toEqual(['#']);
  });

  it('four quarter turns bring every piece back', () => {
    for (const k of PIECE_KINDS) expect(draw(turns(PIECES[k], 4))).toEqual(draw(PIECES[k]));
  });
});
