import { describe, expect, it } from 'vitest';
import { buildBook, contentsHeading, contentsOf, type BookParts, type Chapter } from './book';
import { NotANovelError, type ManuscriptInput } from './manuscript';
import { createManifest } from '../project/manifest';
import type { BinderNode, FolderLevel, PageKind, SceneMeta } from '../project/types';

const meta = (id: string, title = ''): SceneMeta => ({
  id,
  title,
  synopsis: '',
  status: 'first-draft',
  pov: '',
  place: '',
  wordTarget: null,
  updated: '2026-12-07T00:00:00.000Z',
  facts: [],
  factsEdited: [],
});

const scene = (id: string): BinderNode => ({ id, type: 'scene' });
const folder = (id: string, title: string, children: BinderNode[], level?: FolderLevel): BinderNode =>
  level ? { id, type: 'folder', title, level, children } : { id, type: 'folder', title, children };

function book(
  binder: BinderNode[],
  bodies: Record<string, string>,
  opts: { titles?: Record<string, string>; pages?: Record<string, PageKind>; details?: unknown } = {},
): ManuscriptInput {
  const manifest = { ...createManifest('The Salt Road', 'novel'), binder, ...(opts.details !== undefined ? { details: opts.details } : {}) };
  const ids = Object.keys(bodies);
  return {
    manifest,
    index: ids.map((id) => ({ id, page: opts.pages?.[id] ?? 'text' })),
    scenes: ids.map((id) => ({ meta: meta(id, opts.titles?.[id] ?? ''), body: bodies[id]! })),
  };
}

const OPTS = { sceneTitles: false, fallbackLanguage: 'en-GB' };

/** A chapter in short: id, title, depth, kind and its blocks as text. */
const short = (c: Chapter) => ({
  id: c.id,
  title: c.title,
  label: c.label,
  depth: c.depth,
  kind: c.kind,
  blocks: c.blocks.map((b) =>
    b.kind === 'para' ? b.runs.map((r) => r.text).join('') : b.kind === 'heading' || b.kind === 'sceneTitle' ? `${b.kind}:${b.text}` : b.kind === 'picture' ? `img:${b.id}` : b.kind,
  ),
});

const X = 'abcdefghijkl';
const Y = 'mnopqrstuvwx';

describe('buildBook: what a chapter is (F4)', () => {
  it('refuses a screenplay, as buildManuscript does (F35)', () => {
    const input = book([scene('a')], { a: 'INT. HOUSE' });
    expect(() => buildBook({ ...input, manifest: { ...input.manifest, kind: 'screenplay' } }, OPTS)).toThrow(NotANovelError);
  });

  it('every top-level folder starts a chapter, id ch-<folder id>, its heading as the title and not among the blocks', () => {
    const input = book(
      [folder('c1', 'The Crossing', [scene('a'), scene('b')], 'chapter'), folder('c2', 'Untitled chapter', [scene('c')], 'chapter')],
      { a: 'One.', b: 'Two.', c: 'Three.' },
    );
    expect(buildBook(input, OPTS).chapters.map(short)).toEqual([
      { id: 'ch-c1', title: 'The Crossing', label: 'The Crossing', depth: 1, kind: 'chapter', blocks: ['One.', 'break', 'Two.'] },
      { id: 'ch-c2', title: 'Chapter 2', label: 'Chapter 2', depth: 1, kind: 'chapter', blocks: ['Three.'] },
    ]);
  });

  it('scenes before the first folder form an untitled opening chapter, labelled by its first words', () => {
    const input = book([scene('p'), scene('q'), folder('c1', 'One', [scene('a')], 'chapter')], {
      p: 'The night the river turned, nobody in the village slept at all.',
      q: 'Q.',
      a: 'A.',
    });
    const [opening, one] = buildBook(input, OPTS).chapters;
    expect(short(opening!)).toEqual({
      id: 'ch-p',
      title: null,
      label: 'The night the river turned, nobody in…',
      depth: 1,
      kind: 'chapter',
      blocks: ['The night the river turned, nobody in the village slept at all.', 'break', 'Q.'],
    });
    expect(one!.id).toBe('ch-c1');
  });

  it('a scene between two folders is a chapter of its own, without a break in front', () => {
    const input = book([folder('c1', 'One', [scene('a')], 'chapter'), scene('mid'), folder('c2', 'Two', [scene('b')], 'chapter')], {
      a: 'A.',
      mid: 'Interlude.',
      b: 'B.',
    });
    expect(buildBook(input, OPTS).chapters.map((c) => [c.id, c.title, c.blocks.map((b) => b.kind)])).toEqual([
      ['ch-c1', 'One', ['para']],
      ['ch-mid', null, ['para']],
      ['ch-c2', 'Two', ['para']],
    ]);
  });

  it('a top-level folder with no level and no title (no heading) is still a chapter of its own, id ch-<folder id>', () => {
    const input = book([folder('c1', 'One', [scene('a')], 'chapter'), folder('f1', '', [scene('b'), scene('c')])], { a: 'A.', b: 'B.', c: 'C.' });
    expect(buildBook(input, OPTS).chapters.map(short)).toEqual([
      { id: 'ch-c1', title: 'One', label: 'One', depth: 1, kind: 'chapter', blocks: ['A.'] },
      { id: 'ch-f1', title: null, label: 'B.', depth: 1, kind: 'chapter', blocks: ['B.', 'break', 'C.'] },
    ]);
  });

  it('a part: its own text before its first chapter stays with it; each chapter inside starts one at depth 2; sections do not', () => {
    const input = book(
      [
        folder('p1', 'Book One', [scene('intro'), folder('c1', 'Arrival', [scene('a'), folder('s1', 'Later', [scene('b')], 'section')], 'chapter'), folder('c2', '', [scene('c')], 'chapter'), scene('after')], 'part'),
        folder('a2', 'Act Two', [scene('d')], 'act'),
      ],
      { intro: 'Intro.', a: 'A.', b: 'B.', c: 'C.', after: 'After.', d: 'D.' },
    );
    expect(buildBook(input, OPTS).chapters.map(short)).toEqual([
      { id: 'ch-p1', title: 'Book One', label: 'Book One', depth: 1, kind: 'part', blocks: ['Intro.'] },
      { id: 'ch-c1', title: 'Arrival', label: 'Arrival', depth: 2, kind: 'chapter', blocks: ['A.', 'heading:Later', 'B.'] },
      { id: 'ch-c2', title: 'Chapter 2', label: 'Chapter 2', depth: 2, kind: 'chapter', blocks: ['C.'] },
      { id: 'ch-after', title: null, label: 'After.', depth: 2, kind: 'chapter', blocks: ['After.'] },
      { id: 'ch-a2', title: 'Act Two', label: 'Act Two', depth: 1, kind: 'part', blocks: ['D.'] },
    ]);
  });

  it('a book with no folders: one chapter without scene titles; with them, one per titled scene (an untitled scene stays with the one before)', () => {
    const bodies = { a: 'A.', b: 'B.', c: 'C.' };
    const titles = { a: 'Dawn', b: '  ', c: 'Dusk' };
    const without = buildBook(book([scene('a'), scene('b'), scene('c')], bodies, { titles }), OPTS);
    expect(without.chapters.map(short)).toEqual([{ id: 'ch-a', title: null, label: 'A.', depth: 1, kind: 'chapter', blocks: ['A.', 'break', 'B.', 'break', 'C.'] }]);
    const withTitles = buildBook(book([scene('a'), scene('b'), scene('c')], bodies, { titles }), { ...OPTS, sceneTitles: true });
    expect(withTitles.chapters.map(short)).toEqual([
      { id: 'ch-a', title: 'Dawn', label: 'Dawn', depth: 1, kind: 'chapter', blocks: ['A.', 'break', 'B.'] },
      { id: 'ch-c', title: 'Dusk', label: 'Dusk', depth: 1, kind: 'chapter', blocks: ['C.'] },
    ]);
  });

  it('with folders, scene titles stay inside their chapter as headings', () => {
    const input = book([folder('c1', 'One', [scene('a'), scene('b')], 'chapter')], { a: 'A.', b: 'B.' }, { titles: { a: 'Dawn', b: 'Dusk' } });
    expect(buildBook(input, { ...OPTS, sceneTitles: true }).chapters.map(short)).toEqual([
      { id: 'ch-c1', title: 'One', label: 'One', depth: 1, kind: 'chapter', blocks: ['sceneTitle:Dawn', 'A.', 'sceneTitle:Dusk', 'B.'] },
    ]);
  });

  it('labels are never empty: a chapter with no title and no words takes the book’s title; a long first word is cut', () => {
    const input = book([scene('p'), folder('c1', 'One', [scene('a')], 'chapter'), scene('long')], {
      p: `![A heron](images/${X}.jpg)`,
      a: 'A.',
      long: 'Pneumonoultramicroscopicsilicovolcanoconiosis-and-more words',
    });
    const labels = buildBook(input, OPTS).chapters.map((c) => c.label);
    expect(labels).toEqual(['The Salt Road', 'One', 'Pneumonoultramicroscopicsilicovolcanocon…']);
    expect([...labels[2]!.slice(0, -1)].length).toBe(40);
  });

  it('note pages are left out; a chapter of note pages only is not there', () => {
    const input = book([folder('n', 'Research', [scene('n1')], 'chapter'), folder('c1', 'One', [scene('a'), scene('n2')], 'chapter')], { n1: 'Notes.', a: 'A.', n2: 'More notes.' }, {
      pages: { n1: 'note', n2: 'note' },
    });
    expect(buildBook(input, OPTS).chapters.map(short)).toEqual([{ id: 'ch-c1', title: 'One', label: 'One', depth: 1, kind: 'chapter', blocks: ['A.'] }]);
  });

  it('every block of the manuscript is in one chapter, in order (no title block)', () => {
    const input = book([scene('p'), folder('p1', 'Part', [folder('c1', 'C', [scene('a')], 'chapter'), scene('b')], 'part'), scene('q')], { p: 'P.', a: 'A.', b: 'B.', q: 'Q.' });
    const parts = buildBook(input, OPTS);
    expect(parts.chapters.flatMap((c) => c.blocks.filter((b) => b.kind === 'para').map((b) => (b.kind === 'para' ? b.runs[0]!.text : '')))).toEqual(['P.', 'A.', 'B.', 'Q.']);
    expect(new Set(parts.chapters.map((c) => c.id)).size).toBe(parts.chapters.length);
  });

  it('one part of the book (chapterId): that folder as depth 1, with the same front and back pages', () => {
    const input = book(
      [folder('c1', 'One', [scene('a')], 'chapter'), folder('p1', 'Book Two', [scene('i'), folder('c2', 'Two', [scene('b')], 'chapter')], 'part')],
      { a: 'A.', i: 'I.', b: 'B.' },
      { details: { dedication: 'For R.', aboutAuthor: 'Lives by the sea.' } },
    );
    const whole = buildBook(input, OPTS);
    const part = buildBook(input, { ...OPTS, chapterId: 'p1' });
    expect(part.chapters.map(short)).toEqual([
      { id: 'ch-p1', title: 'Book Two', label: 'Book Two', depth: 1, kind: 'part', blocks: ['I.'] },
      { id: 'ch-c2', title: 'Two', label: 'Two', depth: 2, kind: 'chapter', blocks: ['B.'] },
    ]);
    expect(part.front).toEqual(whole.front);
    expect(part.back).toEqual(whole.back);
  });
});

describe('buildBook: front and back pages (F18)', () => {
  const input = (details?: unknown) => book([folder('c1', 'One', [scene('a')], 'chapter')], { a: 'A.' }, details === undefined ? {} : { details });

  it('a book with no details: the title page only, with the title', () => {
    const parts = buildBook(input(), OPTS);
    expect(parts.front).toEqual([{ role: 'title', id: 'front-title', title: 'The Salt Road' }]);
    expect(parts.back).toEqual([]);
  });

  it('every detail: title page, copyright page, dedication, and the author’s page at the back', () => {
    const parts = buildBook(
      input({
        subtitle: 'A Novel',
        author: 'Ann Writer',
        language: 'sv',
        copyright: '© 2026 Ann Writer.\nAll rights reserved.',
        dedication: 'For R.\nand for the river',
        aboutAuthor: 'Ann lives by the sea.\nShe swims.\n\nHer first book.',
        aboutHeading: 'Om författaren',
        publisher: 'Salt Press',
        isbn: '978-0-306-40615-7',
      }),
      OPTS,
    );
    expect(parts.front).toEqual([
      { role: 'title', id: 'front-title', title: 'The Salt Road', subtitle: 'A Novel', author: 'Ann Writer', publisher: 'Salt Press' },
      { role: 'copyright', id: 'front-copyright', notice: '© 2026 Ann Writer.\nAll rights reserved.', isbn: 'ISBN 978-0-306-40615-7' },
      { role: 'dedication', id: 'front-dedication', text: 'For R.\nand for the river' },
    ]);
    expect(parts.back).toEqual([{ role: 'about', id: 'back-about', heading: 'Om författaren', paragraphs: ['Ann lives by the sea.\nShe swims.', 'Her first book.'] }]);
  });

  it('copyright page with an ISBN only, as typed even when it is not a valid one; about the author with the usual heading', () => {
    const parts = buildBook(input({ isbn: '12-34', aboutAuthor: '  One.\n\n\n\nTwo.  ' }), OPTS);
    expect(parts.front[1]).toEqual({ role: 'copyright', id: 'front-copyright', isbn: 'ISBN 12-34' });
    expect(parts.back).toEqual([{ role: 'about', id: 'back-about', heading: 'About the author', paragraphs: ['One.', 'Two.'] }]);
  });

  it('details are read through detailsOf: a value that is not text, or blank, gives no page', () => {
    const parts = buildBook(input({ dedication: '   ', copyright: 42, aboutAuthor: ['x'], author: { name: 'x' } }), OPTS);
    expect(parts.front).toEqual([{ role: 'title', id: 'front-title', title: 'The Salt Road' }]);
    expect(parts.back).toEqual([]);
  });

  it('Markdown-looking text on a page stays as typed (plain text, never Markdown)', () => {
    const parts = buildBook(input({ dedication: '*For* <you> & **me**' }), OPTS);
    expect(parts.front[1]).toEqual({ role: 'dedication', id: 'front-dedication', text: '*For* <you> & **me**' });
  });
});

describe('buildBook: pictures, language, contents', () => {
  it('pictures used in the text, each once in order of first use; pictures not used are not there', () => {
    const input = book([scene('a'), scene('b')], {
      a: `![Heron](images/${X}.jpg)\n\nText.\n\n![Map](images/${Y}.png "Caption")`,
      b: `![Heron again](images/${X}.jpg)`,
    });
    input.manifest.pictures = [
      { id: X, ext: 'jpg', description: 'h', added: '2026-12-01T00:00:00.000Z' },
      { id: Y, ext: 'png', description: 'm', added: '2026-12-01T00:00:00.000Z' },
      { id: 'zzzzzzzzzzzz', ext: 'jpg', description: 'unused', added: '2026-12-01T00:00:00.000Z' },
    ] as never;
    expect(buildBook(input, OPTS).pictures).toEqual([
      { id: X, ext: 'jpg' },
      { id: Y, ext: 'png' },
    ]);
  });

  it('language: the book’s when chosen; else the fallback for this export only; else en', () => {
    const plain = book([scene('a')], { a: 'A.' });
    const chosen = book([scene('a')], { a: 'A.' }, { details: { language: 'sv' } });
    expect(buildBook(chosen, OPTS)).toMatchObject({ language: 'sv', languageChosen: true, contentsHeading: 'Innehåll' });
    expect(buildBook(plain, { ...OPTS, fallbackLanguage: 'de-AT' })).toMatchObject({ language: 'de-AT', languageChosen: false, contentsHeading: 'Inhalt' });
    expect(buildBook(plain, { ...OPTS, fallbackLanguage: 'not a code' })).toMatchObject({ language: 'en', languageChosen: false, contentsHeading: 'Contents' });
    expect(buildBook(plain, OPTS).title).toBe('The Salt Road');
  });

  it('a book language with only the shape of a code (en-12) gives way to the fallback, as if none were chosen; case is made canonical (T3 review m6)', () => {
    const odd = book([scene('a')], { a: 'A.' }, { details: { language: 'en-12' } });
    expect(buildBook(odd, { ...OPTS, fallbackLanguage: 'fr-CA' })).toMatchObject({ language: 'fr-CA', languageChosen: false, contentsHeading: 'Table des matières' });
    expect(buildBook(odd, { ...OPTS, fallbackLanguage: 'not a code' })).toMatchObject({ language: 'en', languageChosen: false });
    const cased = book([scene('a')], { a: 'A.' }, { details: { language: 'pt-br' } });
    expect(buildBook(cased, { ...OPTS, fallbackLanguage: 'en-gb' })).toMatchObject({ language: 'pt-BR', languageChosen: true });
    expect(buildBook(book([scene('a')], { a: 'A.' }), { ...OPTS, fallbackLanguage: 'en-gb' }).language).toBe('en-GB');
  });

  it('the contents heading by the language’s first subtag (F16); any other language: Contents', () => {
    const table: [string, string][] = [
      ['en-GB', 'Contents'],
      ['sv', 'Innehåll'],
      ['nb', 'Innhold'],
      ['nn', 'Innhald'],
      ['da', 'Indhold'],
      ['fi', 'Sisällys'],
      ['de', 'Inhalt'],
      ['fr', 'Table des matières'],
      ['es', 'Índice'],
      ['it', 'Indice'],
      ['pt-BR', 'Índice'],
      ['nl', 'Inhoud'],
      ['pl', 'Spis treści'],
      ['is', 'Contents'],
      ['EN-us', 'Contents'],
      ['SV-FI', 'Innehåll'],
    ];
    for (const [lang, heading] of table) expect(contentsHeading(lang), lang).toBe(heading);
  });

  it('contentsOf: chapters at depth 2 are listed under the chapter before them; one at the start stays at the top', () => {
    const chapters = [
      { id: 'ch-x', label: 'X', depth: 2 },
      { id: 'ch-p', label: 'P', depth: 1 },
      { id: 'ch-a', label: 'A', depth: 2 },
      { id: 'ch-b', label: 'B', depth: 2 },
      { id: 'ch-q', label: 'Q', depth: 1 },
    ] as Chapter[];
    expect(contentsOf({ chapters } as BookParts)).toEqual([
      { id: 'ch-x', label: 'X', children: [] },
      {
        id: 'ch-p',
        label: 'P',
        children: [
          { id: 'ch-a', label: 'A', children: [] },
          { id: 'ch-b', label: 'B', children: [] },
        ],
      },
      { id: 'ch-q', label: 'Q', children: [] },
    ]);
  });
});

describe('the contents never list a chapter under one it is not in (T2 review M2)', () => {
  const tops = (input: ManuscriptInput) => contentsOf(buildBook(input, OPTS)).map((e) => [e.label, e.children.map((c) => c.label)]);

  it('a chapter inside a top folder that prints no heading is not listed under the chapter before it', () => {
    const input = book(
      [folder('c1', 'One', [scene('a')], 'chapter'), folder('f1', '', [folder('c2', 'Inner', [scene('b')], 'chapter')])],
      { a: 'A.', b: 'B.' },
    );
    expect(tops(input)).toEqual([
      ['One', []],
      ['Inner', []],
    ]);
  });

  it('nor under a run of loose scenes before it', () => {
    const input = book([scene('a'), folder('f1', '', [folder('c2', 'Inner', [scene('b')], 'chapter'), folder('c3', 'Next', [scene('c')], 'chapter')])], { a: 'Loose words.', b: 'B.', c: 'C.' });
    expect(tops(input)).toEqual([
      ['Loose words.', []],
      ['Inner', []],
      ['Next', []],
    ]);
  });

  it('chapters inside a part are still listed under their part, also after loose scenes of the part', () => {
    const input = book(
      [folder('p1', 'Book One', [folder('c1', 'Arrival', [scene('a')], 'chapter'), scene('x'), folder('c2', 'Departure', [scene('b')], 'chapter')], 'part'), folder('c3', 'Alone', [scene('c')], 'chapter')],
      { a: 'A.', x: 'Between.', b: 'B.', c: 'C.' },
    );
    expect(tops(input)).toEqual([
      ['Book One', ['Arrival', 'Between.', 'Departure']],
      ['Alone', []],
    ]);
  });
});

describe('buildBook: chapter ids whatever the binder ids are (T2 review M5)', () => {
  it('a hand-edited folder or scene id gives a valid XML id; app ids are kept; ids are unique and the same in two builds', () => {
    const input = book(
      [
        folder('a b:c', 'One', [scene('s1')], 'chapter'),
        scene('1 x'),
        folder('ab', 'Two', [scene('s2')], 'chapter'),
        folder('ab', 'Three', [scene('s3')], 'chapter'),
        folder(X, 'Four', [scene('s4')], 'chapter'),
        folder('a_b', 'Five', [scene('s5')], 'chapter'),
      ],
      { s1: 'A.', '1 x': 'B.', s2: 'C.', s3: 'D.', s4: 'E.', s5: 'F.' },
    );
    const ids = buildBook(input, OPTS).chapters.map((c) => c.id);
    for (const id of ids) expect(id).toMatch(/^[A-Za-z_][\w.-]*$/);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain(`ch-${X}`);
    expect(buildBook(input, OPTS).chapters.map((c) => c.id)).toEqual(ids);
  });

  it('ids that differ only in case give file names that differ without it (T3 review m3)', () => {
    const input = book([folder('Ab', 'One', [scene('s1')], 'chapter'), folder('ab', 'Two', [scene('s2')], 'chapter'), folder('AB', 'Three', [scene('s3')], 'chapter')], { s1: 'A.', s2: 'B.', s3: 'C.' });
    const ids = buildBook(input, OPTS).chapters.map((c) => c.id);
    for (const id of ids) expect(id).toMatch(/^[a-z_][a-z0-9_.-]*$/);
    expect(new Set(ids.map((id) => id.toLowerCase())).size).toBe(3);
    expect(ids).toContain('ch-ab');
  });
});

describe('buildBook: titles and labels with nothing to show (T2 review M1)', () => {
  it('a folder title made only of characters XML cannot carry, or invisible ones, gets its level word and number', () => {
    const input = book(
      [folder('p1', '\u200B', [folder('c1', '\u0001', [scene('s1')], 'chapter')], 'part'), folder('c2', '\u00AD', [scene('s2')])],
      { s1: 'A.', s2: 'B.' },
    );
    const chapters = buildBook(input, OPTS).chapters;
    expect(chapters.map((c) => [c.title, c.label])).toEqual([
      ['Part 1', 'Part 1'],
      ['Chapter 2', 'Chapter 2'],
      ['Chapter 3', 'Chapter 3'],
    ]);
  });

  it('an untitled chapter takes its label from the first block with something to show, else the book’s title', () => {
    const input = book([scene('s1'), folder('c1', 'One', [scene('s2')], 'chapter'), scene('s3')], {
      s1: '\u200B\n\nReal words here.',
      s2: 'A.',
      s3: '\u2060',
    });
    expect(buildBook(input, OPTS).chapters.map((c) => c.label)).toEqual(['Real words here.', 'One', 'The Salt Road']);
  });

  it('a book title with nothing to show is Untitled, on the title page and as a label', () => {
    const input = book([scene('s1')], { s1: '\u200B' });
    const parts = buildBook({ ...input, manifest: { ...input.manifest, title: '\u0001\u200B' } }, OPTS);
    expect(parts.title).toBe('Untitled');
    expect(parts.front[0]).toMatchObject({ role: 'title', title: 'Untitled' });
    expect(parts.chapters.map((c) => c.label)).toEqual(['Untitled']);
  });

  it('scene titles as chapters (a book without folders): one with nothing to show gets a number', () => {
    const input = book([scene('s1'), scene('s2')], { s1: 'A.', s2: 'B.' }, { titles: { s1: 'Dawn', s2: '\u200B' } });
    expect(buildBook(input, { ...OPTS, sceneTitles: true }).chapters.map((c) => c.title)).toEqual(['Dawn', 'Chapter 2']);
  });
});
