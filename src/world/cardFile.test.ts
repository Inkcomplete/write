import { describe, expect, it } from 'vitest';
import { parseCardFile, serializeCardFile } from './cardFile';
import type { CardMeta } from './types';

const meta: CardMeta = { id: 'k3j4h5g6f7d8', title: 'The Emptiness', updated: '2026-12-12T10:00:00.000Z' };

describe('card file', () => {
  it('round trips and is byte-stable', () => {
    const once = serializeCardFile(meta, 'It eats light.\n\nAnd sound.');
    expect(once.startsWith('---\n')).toBe(true);
    const parsed = parseCardFile(once);
    expect(parsed.meta).toEqual(meta);
    expect(parsed.body).toBe('It eats light.\n\nAnd sound.');
    expect(serializeCardFile(parsed.meta, parsed.body)).toBe(once);
  });

  it('writes id, title and updated, nothing of an entry or a scene', () => {
    const text = serializeCardFile(meta, '');
    expect(text).toBe("---\nid: k3j4h5g6f7d8\ntitle: The Emptiness\nupdated: 2026-12-12T10:00:00.000Z\n---\n");
  });

  it('keeps unknown front-matter keys', () => {
    const p = parseCardFile('---\nid: k3j4h5g6f7d8\ntitle: T\nmood: damp\nage: 4\n---\nbody');
    expect(p.meta.extra).toEqual({ mood: 'damp', age: 4 });
    expect(parseCardFile(serializeCardFile(p.meta, p.body)).meta.extra).toEqual({ mood: 'damp', age: 4 });
  });

  it('text without front matter is all body', () => {
    expect(parseCardFile('just words')).toEqual({ meta: { id: '', title: '', updated: '' }, body: 'just words' });
  });

  it('a header it cannot read stays in the body; saving keeps it there once', () => {
    const text = '---\ntitle: [unclosed\n---\nThe words.';
    const p = parseCardFile(text);
    expect(p.body).toBe(text);
    const out = serializeCardFile({ ...p.meta, id: 'k3j4h5g6f7d8', title: 'Mara' }, p.body);
    const again = parseCardFile(out);
    expect(again.body).toBe(text);
    expect(serializeCardFile(again.meta, again.body)).toBe(out);
  });

  it('a title that is not a string is read as text', () => {
    expect(parseCardFile('---\nid: k3j4h5g6f7d8\ntitle: 1984\n---\n').meta.title).toBe('1984');
  });
});
