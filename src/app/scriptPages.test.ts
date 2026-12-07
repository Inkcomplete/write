import { describe, expect, it } from 'vitest';
import { layOutBook, type ParseCache } from './scriptPages';
import { parseFountain } from '../screenplay/fountain';
import { layoutScript } from '../screenplay/layout';

const long = Array.from({ length: 60 }, (_, i) => `Row ${i}.`).join('\n');

describe('layOutBook', () => {
  it('is the full layout of the scenes in order: the same pages the PDF prints (F20)', () => {
    const bodies: Record<string, string> = { a: 'INT. A\n\nOne.', b: long, c: 'EXT. C\n\nTwo.' };
    const pages = layOutBook(['a', 'b', 'c'], (id) => bodies[id], new Map());
    const direct = layoutScript(['a', 'b', 'c'].map((id) => parseFountain(bodies[id]!)));
    expect(pages.pages).toBe(direct.pages.length);
    expect([...pages.pageOf]).toEqual([['a', 1], ['b', 1], ['c', 2]]);
    expect([...pages.rowsOf]).toEqual([['a', 3], ['b', 61], ['c', 5]]);
  });

  it('a scene whose start moves gets its new page: nothing per scene is cached but the parse', () => {
    const cache: ParseCache = new Map();
    const bodies: Record<string, string> = { a: 'One.', b: 'EXT. C\n\nTwo.' };
    expect(layOutBook(['a', 'b'], (id) => bodies[id], cache).pageOf.get('b')).toBe(1);
    const parsedB = cache.get('b')!.script;
    bodies.a = long;
    const after = layOutBook(['a', 'b'], (id) => bodies[id], cache);
    expect(after.pageOf.get('b')).toBe(2);
    expect(cache.get('b')!.script).toBe(parsedB); // b's text did not change: its parse is reused
    expect(cache.get('a')!.text).toBe(long);
  });

  it('leaves out scenes with no body; no scenes is one page', () => {
    const pages = layOutBook(['a', 'gone'], (id) => (id === 'a' ? 'One.' : undefined), new Map());
    expect([...pages.pageOf.keys()]).toEqual(['a']);
    expect(layOutBook([], () => undefined, new Map()).pages).toBe(1);
  });
});
