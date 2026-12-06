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

  it('a header it cannot read stays in the body, where the writer sees it, as for scenes; saving keeps it there once', () => {
    for (const text of ['---\nid: a\nid: b\ntitle: [unclosed\n---\nThe words.', '---\nSources\n---\nBook A\n\nBook B']) {
      const p = parseBibleFile(text);
      expect(p.body).toBe(text);
      expect(p.meta.extra).toBeUndefined();
      const out = serializeBibleFile({ ...p.meta, id: 'abcabcabcabc', title: 'Mara' }, p.body);
      expect(out.endsWith(`---\n${text}`)).toBe(true);
      const again = parseBibleFile(out);
      expect(again.meta).toMatchObject({ id: 'abcabcabcabc', title: 'Mara' });
      expect(again.body).toBe(text);
      // Saved again and again, the file does not change: no header is stacked on another.
      expect(serializeBibleFile(again.meta, again.body)).toBe(out);
    }
  });

  it('reads CRLF files; the body is kept as it is', () => {
    const p = parseBibleFile('---\r\nid: a\r\ntitle: Mara\r\ntype: character\r\naliases:\r\n  - Mar\r\n---\r\nLine one.\r\nLine two.');
    expect(p.meta).toMatchObject({ id: 'a', title: 'Mara', type: 'character', aliases: ['Mar'] });
    expect(p.body).toBe('Line one.\r\nLine two.');
    const once = serializeBibleFile(p.meta, p.body);
    expect(serializeBibleFile(parseBibleFile(once).meta, parseBibleFile(once).body)).toBe(once);
  });

  it('reads an empty alias list written on disk', () => {
    expect(parseBibleFile('---\nid: a\naliases: []\n---\nx').meta.aliases).toEqual([]);
  });

  const titles = ['Mara: the elder', '"Quoted"', "O'Neil", 'a, b, c', '  spaced  ', 'Ǆ Łódź 東京 Москва', '😀', 'null', 'true', '123', '2026-01-01', '---', '- x', '#x', '&a', '*a', '!t', '|', '>', '{a}', '[a]', ''];
  const bodies = ['', '---', '---\nnot front matter\n---\nafter', 'x\r\ny', '\n\nleading blank lines'];
  it('round trips odd titles and aliases with bodies that look like front matter', () => {
    for (const title of titles) {
      for (const body of bodies) {
        const m: BibleMeta = { ...meta, title, aliases: [title || 'x', 'Other: name', 'Comma, inside'] };
        const once = serializeBibleFile(m, body);
        const p = parseBibleFile(once);
        expect(p.meta.title).toBe(title);
        expect(p.body).toBe(body);
        expect(serializeBibleFile(p.meta, p.body)).toBe(once);
      }
    }
  });

  it('a file from a newer version keeps its extra keys, nested ones too, through a save', () => {
    const text = '---\nid: a\ntitle: T\ntype: place\nzz: [1, 2]\nmap:\n  inner: yes\n---\nbody';
    const p = parseBibleFile(text);
    const again = parseBibleFile(serializeBibleFile(p.meta, p.body));
    expect(again.meta.extra).toEqual({ zz: [1, 2], map: { inner: 'yes' } });
    expect(again.meta).toMatchObject({ id: 'a', title: 'T', type: 'place' });
  });
});
