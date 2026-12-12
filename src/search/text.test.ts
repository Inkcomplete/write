// Find and replace in one text (step 8, T5; preflight F45, F46, section H): through the editor's
// own Markdown reading, never as a substitution on the file. A match is in one paragraph's plain
// text (the text note anchors use), never in a picture line; a replace rewrites only the
// paragraphs it changes, and the replacement is literal text.
import type { JSONContent } from '@tiptap/core';
import { describe, expect, it } from 'vitest';
import { listMd, mdToBlocks, mdToDoc, type ListLevel } from '../editor/markdown';
import { plainTextOfMarkdown } from '../notes/anchor';
import { writePictureLine } from '../project/pictures';
import { findInText, isSearchable, replaceInText, type Query } from './text';

const ID = 'abcdefghij12';
const ID2 = 'zzzzzzzzzzz9';
/** Two lists (one inside the other), the end marker, and a dash paragraph after it, with marks old and new. */
const LIST = '<!-- list -->\n\n- alpha **beta**\n\n    1. gamma\n\n<!-- end list -->\n\n- delta ~~eps~~';

const q = (text: string, options: Partial<Query> = {}): Query => ({ text, matchCase: false, wholeWords: false, ...options });

describe('findInText', () => {
  it('finds every match, letters compared without case unless Match case is on (Unicode)', () => {
    const body = 'Mara met MARA and mara. Été, ÉTÉ, été.';
    expect(findInText(body, q('mara')).map((m) => m.text)).toEqual(['Mara', 'MARA', 'mara']);
    expect(findInText(body, q('mara', { matchCase: true })).map((m) => m.text)).toEqual(['mara']);
    expect(findInText(body, q('été')).map((m) => m.text)).toEqual(['Été', 'ÉTÉ', 'été']);
  });

  it('Whole words only: no letter, digit or _ directly before or after', () => {
    const body = 'cat cats scat cat_ _cat cat9 catégorie (cat) cat. «cat»';
    expect(findInText(body, q('cat', { wholeWords: true })).map((m) => [m.from, m.to])).toEqual([
      [0, 3],
      [40, 43],
      [45, 48],
      [51, 54],
    ]);
    expect(findInText(body, q('cat'))).toHaveLength(10);
  });

  it('Whole words only: a combining mark is part of the word (a decomposed “é”) (T5 M1)', () => {
    const body = 'cafe\u0301 cafe \u0301cafe';
    expect(findInText(body, q('cafe', { wholeWords: true })).map((m) => m.from)).toEqual([6]);
    expect(findInText(body, q('cafe\u0301', { wholeWords: true })).map((m) => m.from)).toEqual([0]);
  });

  it('offsets are plain-text offsets, the ones note anchors use; the paragraph counts text paragraphs only', () => {
    const body = `First *dark* line.\n\n![A dark heron](images/${ID}.jpg "dark water")\n\nThe **dark** sea\nwent on.`;
    const plain = plainTextOfMarkdown(body);
    const found = findInText(body, q('dark'));
    expect(found.map((m) => plain.slice(m.from, m.to))).toEqual(['dark', 'dark']);
    expect(found.map((m) => m.paragraph)).toEqual([0, 1]);
    expect(found[1]).toMatchObject({ before: 'The ', after: ' sea went on.' });
  });

  it('never looks inside a picture line: its description and caption are not searched', () => {
    const body = `![heron](images/${ID}.jpg "a heron")\n\n![](images/${ID2}.png)`;
    expect(findInText(body, q('heron'))).toEqual([]);
    expect(findInText(body, q('images'))).toEqual([]);
  });

  it('never matches across paragraphs; a soft line break inside a paragraph is a space', () => {
    expect(findInText('The end\n\nof it.', q('end of'))).toEqual([]);
    expect(findInText('The end\nof it.', q('end of'))).toHaveLength(1);
  });

  it('matches the text as the writer sees it: across an italic boundary, and escapes read', () => {
    expect(findInText('A *dark* night.', q('dark night'))).toHaveLength(1);
    expect(findInText('2 \\* 3 and snake\\_case', q('2 * 3'))).toHaveLength(1);
    expect(findInText('2 \\* 3 and snake\\_case', q('snake_case'))).toHaveLength(1);
    expect(findInText('2 \\* 3', q('\\'))).toEqual([]);
  });

  it('gives context of at most 40 characters either side, within the paragraph', () => {
    const long = 'x'.repeat(60);
    const [m] = findInText(`${long} hit ${long}`, q('hit'));
    expect(m!.before).toBe(`${'x'.repeat(39)} `);
    expect(m!.after).toBe(` ${'x'.repeat(39)}`);
  });

  it('an empty find, or one holding a line break, finds nothing', () => {
    expect(isSearchable(q(''))).toBe(false);
    expect(isSearchable(q('a\nb'))).toBe(false);
    expect(isSearchable(q('a\rb'))).toBe(false);
    expect(isSearchable(q(' '))).toBe(true);
    expect(findInText('a b', q(''))).toEqual([]);
    expect(findInText('a\nb', q('a\nb'))).toEqual([]);
  });

  it('a regular expression character in the find is literal text', () => {
    expect(findInText('a.b axb (c) [d] $5 ^x', q('a.b'))).toHaveLength(1);
    for (const s of ['(c)', '[d]', '$5', '^x', '.', '*']) expect(findInText('a.b axb (c) [d] $5 ^x \\*', q(s)), s).toHaveLength(1);
  });
});


describe('lists and the new marks', () => {
  it('finds inside an item and across a mark', () => {
    expect(findInText(LIST, q('pha be'))).toEqual([{ paragraph: 0, from: 2, to: 8, text: 'pha be', before: 'al', after: 'ta' }]);
    // Items and the paragraph after the list are counted as paragraphs; marker lines are not.
    expect(findInText(LIST, q('eps')).map((m) => m.paragraph)).toEqual([2]);
    expect(findInText(LIST, q('list'))).toEqual([]);
  });

  it('replaces inside an item and keeps every other byte', () => {
    expect(replaceInText(LIST, q('gamma'), 'G')).toEqual({ body: LIST.replace('gamma', 'G'), replaced: 1 });
    expect(replaceInText(LIST, q('eps'), 'E').body).toBe(LIST.replace('eps', 'E'));
    expect(replaceInText(LIST, q('alpha beta'), '').body).toBe(LIST.replace('- alpha **beta**', '-'));
  });

  it('a replace that would turn the paragraph under a list into an item writes the end marker', () => {
    expect(replaceInText('<!-- list -->\n\n- a\n\nx b', q('x'), '-').body).toBe('<!-- list -->\n\n- a\n\n<!-- end list -->\n\n- b');
  });

  it('a replace that makes the end marker needless writes the body again without it', () => {
    expect(replaceInText('<!-- list -->\n\n- a\n\n<!-- end list -->\n\n- b', q('- '), '').body).toBe('<!-- list -->\n\n- a\n\nb');
  });

  it('a replace that makes a literal pair escapes it', () => {
    expect(replaceInText('a ~x~~', q('a '), '~').body).toBe('\\~\\~x\\~\\~');
  });

  it('a lone marker line is a paragraph like any other', () => {
    const body = '<!-- list -->\n\nx';
    expect(findInText(body, q('list')).map((m) => [m.paragraph, m.from])).toEqual([[0, 5]]);
    expect(replaceInText(body, q('x'), 'y').body).toBe('<!-- list -->\n\ny');
    expect(replaceInText(body, q('<!-- list -->'), '').body).toBe('\n\nx');
  });
});

describe('replaceInText', () => {
  it('replaces every match and says how many; nothing to replace gives back the very same text', () => {
    const body = 'Mara ran. mara stopped.';
    expect(replaceInText(body, q('mara'), 'Nell')).toEqual({ body: 'Nell ran. Nell stopped.', replaced: 2 });
    const none = replaceInText(body, q('Tom'), 'Nell');
    expect(none).toEqual({ body, replaced: 0 });
  });

  it('replaces only the matches asked for, by their place in findInText', () => {
    const body = 'one one\n\none';
    expect(replaceInText(body, q('one'), 'two', [1, 2])).toEqual({ body: 'one two\n\ntwo', replaced: 2 });
    expect(replaceInText(body, q('one'), 'two', [])).toEqual({ body, replaced: 0 });
    expect(replaceInText(body, q('one'), 'two', [7])).toEqual({ body, replaced: 0 });
  });

  it('keeps every picture line, escape and mark of the paragraphs it does not change byte for byte', () => {
    const picture = writePictureLine({ description: 'Mara at *dawn*', id: ID, ext: 'jpg', caption: 'Mara, 1922' });
    const body = [
      'Untouched _old style_ and __bold__ with \\* a star,\nsoft-wrapped.',
      picture,
      'Mara looked at the \\#harbour.',
      `![Mara](images/${ID2}.png)`,
      '\\![not a picture](images/abcdefghij12.jpg)',
    ].join('\n\n');
    const out = replaceInText(body, q('Mara'), 'Nell');
    expect(out.replaced).toBe(1);
    const parts = out.body.split('\n\n');
    expect(parts).toEqual([
      'Untouched _old style_ and __bold__ with \\* a star,\nsoft-wrapped.',
      picture,
      'Nell looked at the #harbour.',
      `![Mara](images/${ID2}.png)`,
      '\\![not a picture](images/abcdefghij12.jpg)',
    ]);
    expect(mdToDoc(out.body).content!.map((n) => n.type)).toEqual(['paragraph', 'picture', 'paragraph', 'picture', 'paragraph']);
  });

  it('keeps the line endings of the lines it does not change (CRLF)', () => {
    const body = 'One.\r\n\r\nMara ran.\r\n\r\nTwo\r\nthree.';
    expect(replaceInText(body, q('Mara'), 'Nell').body).toBe('One.\r\n\r\nNell ran.\r\n\r\nTwo\r\nthree.');
  });

  it('a match across an italic boundary is replaced; the replacement takes the marks of its first character', () => {
    expect(replaceInText('A *dark* night.', q('dark night'), 'grey dawn').body).toBe('A *grey dawn*.');
    expect(replaceInText('A **dark** night.', q('a dark'), 'One').body).toBe('One night.');
    expect(replaceInText('See *the sea* now', q('sea'), 'shore').body).toBe('See *the shore* now');
  });

  it('takes the replacement literally: *, _, \\, # and ![ appear as those characters', () => {
    const replacement = '*a* _b_ \\c #d ![e](images/abcdefghij12.jpg)';
    const out = replaceInText('Say x now.', q('x'), replacement);
    expect(plainTextOfMarkdown(out.body)).toBe(`Say ${replacement} now.`);
    expect(mdToDoc(out.body).content!.map((n) => n.type)).toEqual(['paragraph']);
  });

  it('a paragraph that becomes exactly a picture line stays text (the \\! guard)', () => {
    const shape = `![d](images/${ID}.jpg)`;
    const out = replaceInText('Before.\n\nX\n\nAfter.', q('X'), shape);
    expect(out.body).toBe(`Before.\n\n\\${shape}\n\nAfter.`);
    expect(mdToDoc(out.body).content!.map((n) => n.type)).toEqual(['paragraph', 'paragraph', 'paragraph']);
    expect(plainTextOfMarkdown(out.body)).toBe(`Before.\n${shape}\nAfter.`);
  });

  it('a paragraph replaced by nothing goes, as when the writer deletes its words', () => {
    const out = replaceInText('One.\n\nGone\n\nTwo.', q('Gone'), '');
    expect(out.replaced).toBe(1);
    expect(plainTextOfMarkdown(out.body)).toBe('One.\nTwo.');
  });

  it('replacing a text by itself writes nothing', () => {
    const body = 'Old _style_ *Mara* and Mara\nsoft.';
    expect(replaceInText(body, q('Mara', { matchCase: true }), 'Mara')).toEqual({ body, replaced: 2 });
  });

  it('refuses a replacement holding a line break', () => {
    expect(() => replaceInText('a', q('a'), 'b\nc')).toThrow();
  });
});

// ---- Properties over generated bodies ----

function random(seed: number) {
  let s = seed;
  return () => (s = (s * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
}

const PIECES = ['Mara', 'mara', 'sea', ' ', ' ', ' ', 'the', 'é', 'ß', '😀', '*', '**', '_', '\\', '\\*', '#', '!', '[', ']', '(', ')', '.', ',', '\t', 'x_y', '\n', '\n\n', '\r\n'];

function generator(seed: number) {
  const next = random(seed);
  const pick = <T,>(list: readonly T[]) => list[Math.floor(next() * list.length)]!;
  const text = (max: number) => Array.from({ length: Math.floor(next() * max) }, () => pick(PIECES)).join('');
  const body = () => {
    const blocks: string[] = [];
    for (let i = Math.floor(next() * 6); i >= 0; i--) {
      blocks.push(
        next() < 0.2
          ? writePictureLine({ description: text(6), id: next() < 0.5 ? ID : ID2, ext: 'jpg', ...(next() < 0.5 ? { caption: text(4) } : {}) })
          : text(14),
      );
    }
    return blocks.join(next() < 0.8 ? '\n\n' : '\r\n\r\n');
  };
  const query = (b: string): Query => {
    const plain = plainTextOfMarkdown(b).replace(/\n/g, ' ');
    const from = Math.floor(next() * plain.length);
    const word = next() < 0.7 && plain.length ? plain.slice(from, from + 1 + Math.floor(next() * 5)) : pick(['Mara', 'sea', '*', '\\', 'the s']);
    return { text: word.trim() || 'Mara', matchCase: next() < 0.5, wholeWords: next() < 0.3 };
  };
  return { next, pick, text, body, query };
}

type Char = [string, string];
/** Each text paragraph's characters with their marks; picture nodes left out. */
function charsOf(doc: JSONContent): Char[][] {
  return (doc.content ?? [])
    .filter((n) => n.type === 'paragraph')
    .map((p) =>
      (p.content ?? []).flatMap((t) => {
        const marks = (t.marks ?? []).map((m) => m.type).sort().join('+');
        return [...(t.text ?? '')].map((c): Char => [c, marks]);
      }),
    )
    .filter((cs) => cs.length > 0);
}
/** Marks on white space are not kept by the Markdown writer (it writes edge spaces outside the mark). */
const comparable = (paragraphs: Char[][]) => paragraphs.map((cs) => cs.map(([c, m]) => (/\s/.test(c) ? [c, ''] : [c, m])));

/** What the document must be after the replace: worked out on the document, not on the Markdown. */
function expectedChars(body: string, query: Query, replacement: string): Char[][] {
  const doc = mdToDoc(body);
  const flags = `gu${query.matchCase ? '' : 'i'}`;
  const esc = query.text.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&');
  const re = new RegExp(query.wholeWords ? `(?<![\\p{L}\\p{N}_])${esc}(?![\\p{L}\\p{N}_])` : esc, flags);
  return charsOf(doc)
    .map((cs) => {
      const units = cs.flatMap(([c, m]) => [...c].length === 1 && c.length === 2 ? [[c[0]!, m], [c[1]!, m]] as Char[] : [[c, m] as Char]);
      const plain = units.map(([c]) => c).join('');
      const out: Char[] = [];
      let at = 0;
      for (const m of plain.matchAll(re)) {
        out.push(...units.slice(at, m.index));
        out.push(...[...replacement].map((c): Char => [c, units[m.index]![1]]));
        at = m.index + m[0].length;
      }
      out.push(...units.slice(at));
      // Back to whole characters.
      const joined: Char[] = [];
      for (const ch of out) {
        const last = joined[joined.length - 1];
        if (last && /[\ud800-\udbff]$/.test(last[0]) && last[0].length === 1) last[0] += ch[0];
        else joined.push([ch[0], ch[1]]);
      }
      return joined;
    })
    .filter((cs) => !cs.every(([c]) => c === ' ' || c === '\t'))
    .filter((cs) => cs.length > 0);
}

const pictureLines = (body: string) => body.split(/\r\n|\r|\n/).filter((l) => mdToDoc(l).content?.[0]?.type === 'picture');

describe('properties over generated bodies', () => {
  it('replacing something that is not there changes nothing, byte for byte', () => {
    const g = generator(7);
    for (let n = 0; n < 2000; n++) {
      const body = g.body();
      const out = replaceInText(body, q('Zebedee'), g.text(5).replace(/[\r\n]/g, ''));
      expect(out.replaced).toBe(0);
      expect(out.body).toBe(body);
    }
  });

  it('the count replaced equals the count found, and the document is the one worked out on the document', () => {
    const g = generator(23);
    for (let n = 0; n < 2000; n++) {
      const body = g.body();
      const query = g.query(body);
      const replacement = g.text(4).replace(/[\r\n]/g, '');
      const found = findInText(body, query);
      const out = replaceInText(body, query, replacement);
      const label = JSON.stringify({ body, query, replacement });
      expect(out.replaced, label).toBe(found.length);
      expect(comparable(charsOf(mdToDoc(out.body))), label).toEqual(comparable(expectedChars(body, query, replacement)));
      // Every picture line is still there, byte for byte, as a picture.
      expect(pictureLines(out.body), label).toEqual(pictureLines(body));
    }
  });

  it('replacing a text by itself (Match case) changes no letter; the bytes stay unless a match spans a change of marks', () => {
    const g = generator(41);
    for (let n = 0; n < 2000; n++) {
      const body = g.body();
      const query = { ...g.query(body), matchCase: true };
      const out = replaceInText(body, query, query.text);
      const label = JSON.stringify({ body, query });
      expect(plainTextOfMarkdown(out.body), label).toBe(plainTextOfMarkdown(body));
      const doc = charsOf(mdToDoc(body));
      const plainParas = doc.map((cs) => cs.map(([c]) => c).join(''));
      const spans = findInText(body, query).some((m) => {
        const cs = doc[m.paragraph]!;
        const start = m.from - plainParas.slice(0, m.paragraph).reduce((s, p) => s + p.length + 1, 0);
        const units = cs.flatMap(([c, mk]) => [...Array(c.length)].map(() => mk));
        return units.slice(start, start + (m.to - m.from)).some((mk) => mk !== units[start]);
      });
      if (!spans) expect(out.body, label).toBe(body);
    }
  });
});

describe('properties over generated bodies with lists', () => {
  const LIST_PIECES = ['Mara', 'sea', ' ', ' ', 'the', '- ', '1. ', '2. ', '~', '~~', '<u>', '</u>', '*', '**', '\\', '#', '<!-- list -->', '<!-- end list -->'];
  const REPLACEMENTS = ['', ' ', '-', '- ', '1. ', '2. ', '~', '~~', '<u>', '</u>', '**', 'Mara', '<!-- list -->', '<!-- end list -->', '    - '];

  function listBody(next: () => number) {
    const pick = <T,>(list: readonly T[]) => list[Math.floor(next() * list.length)]!;
    const text = (max: number) => Array.from({ length: Math.floor(next() * max) }, () => pick(LIST_PIECES)).join('');
    const blocks: string[] = [];
    for (let i = Math.floor(next() * 6); i >= 0; i--) {
      if (next() < 0.4) {
        let level = 0;
        const items = Array.from({ length: 1 + Math.floor(next() * 4) }, (_, k) => {
          level = k === 0 ? 0 : Math.max(0, Math.min(2, level + pick([-1, 0, 0, 1])));
          return { level: level as ListLevel, ordered: next() < 0.5, md: text(5).trim() };
        });
        blocks.push(listMd(items));
      } else blocks.push(pick(['', '', '- ', '1. ', '    - ']) + text(6).trim());
    }
    // Written as the editor's writer would, so the end marker is where it belongs.
    return blocks.filter((b) => b !== '').join('\n\n');
  }

  /** Each paragraph and item: what it is, and its text (a paragraph of only spaces is no block; an item of only spaces is empty). */
  const shape = (body: string) =>
    mdToBlocks(body).flatMap((b) => {
      if (b.kind !== 'paragraph' && b.kind !== 'item') return [];
      const text = (b.node.content ?? []).map((n) => n.text ?? '').join('');
      if (b.kind === 'paragraph') return /^[ \t]*$/.test(text) ? [] : [`p ${text}`];
      return [`${b.item.level}${b.item.ordered ? 'o' : 'b'} ${/^[ \t]*$/.test(text) ? '' : text}`];
    });

  it('a replace changes only the text of the paragraphs and items it matches: none changes what it is', () => {
    const next = random(1212);
    for (let n = 0; n < 3000; n++) {
      const body = listBody(next);
      const plain = plainTextOfMarkdown(body);
      const from = Math.floor(next() * plain.length);
      const text = plain.slice(from, from + 1 + Math.floor(next() * 4)).replace(/\n/g, '').trim() || '-';
      const query = q(text, { matchCase: true });
      const replacement = REPLACEMENTS[Math.floor(next() * REPLACEMENTS.length)]!;
      const out = replaceInText(body, query, replacement);
      const label = JSON.stringify({ body, text, replacement, out: out.body });
      expect(out.replaced, label).toBe(findInText(body, query).length);
      const expected = shape(body).flatMap((line) => {
        const [kind, ...rest] = line.split(' ');
        const after = rest.join(' ').split(text).join(replacement);
        if (kind === 'p') return /^[ \t]*$/.test(after) ? [] : [`p ${after}`];
        return [`${kind} ${/^[ \t]*$/.test(after) ? '' : after}`];
      });
      expect(shape(out.body), label).toEqual(expected);
      // Written again, the result keeps its bytes: it is in the stored form.
      expect(replaceInText(out.body, q('Zebedee'), 'x').body, label).toBe(out.body);
    }
  });
});
