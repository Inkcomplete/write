import { describe, it, expect } from 'vitest';
import { parseBibleFile, serializeBibleFile, BIBLE_TYPES } from './bibleFile';
import type { BibleMeta } from './bibleFile';

const meta: BibleMeta = { id: 'aaaaaaaaaaaa', title: 'Mara', type: 'character', aliases: ['Mar', 'The Ferrywoman'], updated: '2026-01-01T00:00:00.000Z' };

describe('bible file', () => {
  it('lists the types in display order', () => {
    expect(BIBLE_TYPES).toEqual(['character', 'place', 'note', 'research']);
  });

  it('round trips and is byte-stable', () => {
    const once = serializeBibleFile(meta, 'Tall.\n\nScar on left hand.');
    const parsed = parseBibleFile(once);
    expect(parsed.meta).toEqual(meta);
    expect(parsed.body).toBe('Tall.\n\nScar on left hand.');
    expect(serializeBibleFile(parsed.meta, parsed.body)).toBe(once);
  });

  it('keeps unknown front-matter keys', () => {
    const text = '---\nid: a\ntitle: T\ntype: place\nmood: damp\nage: 4\n---\nbody';
    const p = parseBibleFile(text);
    expect(p.meta.extra).toEqual({ mood: 'damp', age: 4 });
    const out = parseBibleFile(serializeBibleFile(p.meta, p.body));
    expect(out.meta.extra).toEqual({ mood: 'damp', age: 4 });
  });

  it('reads a missing or unknown type as note', () => {
    expect(parseBibleFile('---\nid: a\ntitle: T\n---\nx').meta.type).toBe('note');
    expect(parseBibleFile('---\nid: a\ntitle: T\ntype: dragon\n---\nx').meta.type).toBe('note');
  });

  it('reads aliases: missing is empty, one string is one name', () => {
    expect(parseBibleFile('---\nid: a\n---\nx').meta.aliases).toEqual([]);
    expect(parseBibleFile('---\nid: a\naliases: Mar\n---\nx').meta.aliases).toEqual(['Mar']);
  });

  it('drops blank and repeated aliases on write, ignoring case', () => {
    const out = serializeBibleFile({ ...meta, aliases: ['Mar', '', '  ', 'mar', 'MAR', 'Ferry'] }, '');
    expect(parseBibleFile(out).meta.aliases).toEqual(['Mar', 'Ferry']);
  });

  it('text without front matter is all body', () => {
    expect(parseBibleFile('just words')).toEqual({ meta: expect.objectContaining({ id: '', type: 'note' }), body: 'just words' });
  });
});
