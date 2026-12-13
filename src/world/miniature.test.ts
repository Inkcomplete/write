// A board's miniature in the column of boards: the board fitted in a 16:10 frame, its areas, cards
// and lines as shapes, worked out from the board's own data (no picture is taken or stored).
import { describe, expect, it } from 'vitest';
import { MINI_ASPECT, MINI_HEIGHT, miniatureOf, type MiniCard } from './miniature';
import { routeLines, routePath } from './route';
import { CARD_W } from './layout';

const card = (id: string, x: number, y: number, extra: Partial<MiniCard> = {}): MiniCard => ({ id, x, y, width: 'm', state: 'idea', ...extra });
const box = (viewBox: string) => {
  const [x, y, w, h] = viewBox.split(' ').map(Number) as [number, number, number, number];
  return { x, y, w, h };
};

describe('miniatureOf', () => {
  it('an empty board is an empty 16:10 frame', () => {
    const m = miniatureOf({ cards: [], areas: [], lines: [] });
    expect(m.cards).toEqual([]);
    expect(m.areas).toEqual([]);
    expect(m.lines).toEqual([]);
    const v = box(m.viewBox);
    expect(v.w / v.h).toBeCloseTo(MINI_ASPECT);
  });

  it('one card: at its place and size, the frame round it with a margin, 16:10', () => {
    const m = miniatureOf({ cards: [card('a', 100, 200, { width: 'l', state: 'settled' })], areas: [], lines: [] });
    expect(m.cards).toEqual([{ id: 'a', x: 100, y: 200, w: CARD_W.l, h: MINI_HEIGHT.l, state: 'settled' }]);
    const v = box(m.viewBox);
    expect(v.w / v.h).toBeCloseTo(MINI_ASPECT);
    expect(v.x).toBeLessThan(100);
    expect(v.y).toBeLessThan(200);
    expect(v.x + v.w).toBeGreaterThan(100 + CARD_W.l);
    expect(v.y + v.h).toBeGreaterThan(200 + MINI_HEIGHT.l);
    // Centred on the card.
    expect(v.x + v.w / 2).toBeCloseTo(100 + CARD_W.l / 2);
    expect(v.y + v.h / 2).toBeCloseTo(200 + MINI_HEIGHT.l / 2);
  });

  it('a height the board has measured is used; otherwise the default for the width', () => {
    const m = miniatureOf({ cards: [card('a', 0, 0), card('b', 400, 0, { width: 's' })], areas: [], lines: [], heights: new Map([['a', 77]]) });
    expect(m.cards.map((c) => c.h)).toEqual([77, MINI_HEIGHT.s]);
  });

  it('the frame takes in the areas and the lines’ routes as well as the cards', () => {
    const area = { x: -500, y: -300, w: 200, h: 100 };
    const m = miniatureOf({ cards: [card('a', 0, 0)], areas: [area], lines: [] });
    expect(m.areas).toEqual([area]);
    const v = box(m.viewBox);
    expect(v.x).toBeLessThan(-500);
    expect(v.y).toBeLessThan(-300);
    expect(v.x + v.w).toBeGreaterThan(CARD_W.m);
  });

  it('lines follow the routes the board draws, a pair of opposite lines apart', () => {
    const cards = [card('a', 0, 0), card('b', 600, 400)];
    const m = miniatureOf({ cards, areas: [], lines: [{ from: 'a', to: 'b' }, { from: 'b', to: 'a' }] });
    const rect = (c: MiniCard) => ({ x: c.x, y: c.y, w: CARD_W[c.width], h: MINI_HEIGHT[c.width] });
    const routes = routeLines([
      { key: 'a b', from: 'a', to: 'b', a: rect(cards[0]!), b: rect(cards[1]!), offset: 8 },
      { key: 'b a', from: 'b', to: 'a', a: rect(cards[1]!), b: rect(cards[0]!), offset: -8 },
    ]);
    expect(m.lines).toEqual([routePath(routes.get('a b')!), routePath(routes.get('b a')!)]);
    // A line to a card not on the board is not drawn here.
    expect(miniatureOf({ cards, areas: [], lines: [{ from: 'a', to: 'elsewhere' }] }).lines).toEqual([]);
  });

  it('never gives NaN, whatever it is handed', () => {
    const m = miniatureOf({ cards: [card('a', Number.NaN, 0), card('b', 0, Infinity), card('c', 10, 10)], areas: [{ x: Number.NaN, y: 0, w: 10, h: 10 }], lines: [{ from: 'a', to: 'c' }] });
    expect(m.viewBox).not.toMatch(/NaN|Infinity/);
    expect(m.cards.map((c) => c.id)).toEqual(['c']);
    expect(m.areas).toEqual([]);
    expect(m.lines.join(' ')).not.toMatch(/NaN|Infinity/);
  });
});
