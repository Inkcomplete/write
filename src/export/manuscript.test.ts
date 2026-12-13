import { describe, expect, it } from 'vitest';
import { buildManuscript, chapterChoices, NotANovelError, plainText, type Block, type ManuscriptInput } from './manuscript';
import { createManifest } from '../project/manifest';
import type { BinderNode, FolderLevel, PageKind, SceneMeta } from '../project/types';

const meta = (id: string, title = ''): SceneMeta => ({
  id,
  title,
  synopsis: `synopsis of ${id}`,
  status: 'first-draft',
  pov: '',
  place: '',
  wordTarget: null,
  updated: '2026-12-07T00:00:00.000Z',
  facts: [`fact of ${id}`],
  factsEdited: [],
  labels: ['l1'],
});

const scene = (id: string): BinderNode => ({ id, type: 'scene' });
const folder = (id: string, title: string, children: BinderNode[], level?: FolderLevel): BinderNode =>
  level ? { id, type: 'folder', title, level, children } : { id, type: 'folder', title, children };

function book(
  binder: BinderNode[],
  bodies: Record<string, string>,
  opts: { titles?: Record<string, string>; pages?: Record<string, PageKind> } = {},
): ManuscriptInput {
  const manifest = { ...createManifest('The Salt Road', 'novel'), binder };
  const ids = Object.keys(bodies);
  return {
    manifest,
    index: ids.map((id) => ({ id, page: opts.pages?.[id] ?? 'text' })),
    scenes: ids.map((id) => ({ meta: meta(id, opts.titles?.[id] ?? `Title ${id}`), body: bodies[id]! })),
  };
}

const kinds = (blocks: Block[]) =>
  blocks.map((b) =>
    b.kind === 'heading'
      ? `h${b.depth}:${b.text}`
      : b.kind === 'sceneTitle'
        ? `t${b.depth}:${b.text}`
        : b.kind === 'para'
          ? `p:${b.runs.map((r) => r.text).join('')}`
          : b.kind === 'picture'
            ? `img:${b.id}.${b.ext}`
            : b.kind,
  );

describe('buildManuscript', () => {
  it('follows the binder’s order, with the title block first and breaks between scenes', () => {
    const input = book(
      [folder('c1', 'The Crossing', [scene('b'), scene('a')], 'chapter'), folder('c2', 'Ashore', [scene('c')], 'chapter')],
      { a: 'Second.', b: 'First.\n\nAnother paragraph.', c: 'Third.' },
    );
    expect(kinds(buildManuscript(input, { sceneTitles: false, author: ' A. Writer ' }))).toEqual([
      'title',
      'h1:The Crossing',
      'p:First.',
      'p:Another paragraph.',
      'break',
      'p:Second.',
      'h1:Ashore',
      'p:Third.',
    ]);
    expect(buildManuscript(input, { sceneTitles: false, author: ' A. Writer ' })[0]).toEqual({ kind: 'title', title: 'The Salt Road', author: 'A. Writer' });
    expect(buildManuscript(input, { sceneTitles: false })[0]).toEqual({ kind: 'title', title: 'The Salt Road' });
    expect(buildManuscript(input, { sceneTitles: false, titleBlock: false })[0]).toEqual({ kind: 'heading', depth: 1, text: 'The Crossing' });
  });

  it('headings: the title as written; the level word and number only for an empty or untouched title (G4)', () => {
    const input = book(
      [
        folder('c1', 'Chapter One', [scene('a')], 'chapter'),
        folder('c2', 'Untitled chapter', [scene('b')], 'chapter'),
        folder('c3', '', [scene('c'), folder('s1', 'Untitled section', [scene('d')], 'section')], 'chapter'),
        folder('p1', '  ', [scene('e')], 'part'),
        folder('f1', 'Interlude', [scene('f')]),
        folder('f2', '', [scene('g')]),
      ],
      { a: 'a', b: 'b', c: 'c', d: 'd', e: 'e', f: 'f', g: 'g' },
    );
    const headings = buildManuscript(input, { sceneTitles: false }).filter((b) => b.kind === 'heading');
    expect(headings).toEqual([
      { kind: 'heading', depth: 1, text: 'Chapter One' },
      { kind: 'heading', depth: 1, text: 'Chapter 2' },
      { kind: 'heading', depth: 1, text: 'Chapter 3' },
      { kind: 'heading', depth: 2, text: 'Section 3.2' },
      { kind: 'heading', depth: 1, text: 'Part 1' },
      { kind: 'heading', depth: 1, text: 'Interlude' },
    ]);
  });

  it('numbers skip a folder of note pages, as the binder does; that folder prints nothing; an empty folder prints its heading', () => {
    const input = book(
      [
        folder('c1', '', [scene('n1')], 'chapter'),
        folder('c2', '', [scene('a')], 'chapter'),
        folder('c3', 'Empty', [], 'chapter'),
      ],
      { n1: 'research notes', a: 'Text.' },
      { pages: { n1: 'note' } },
    );
    expect(kinds(buildManuscript(input, { sceneTitles: true, titleBlock: false }))).toEqual(['h1:Chapter 1', 't2:Title a', 'p:Text.', 'h1:Empty']);
  });

  it('folder depth gives heading depth; deeper than 3 stays 3', () => {
    const input = book(
      [folder('a', 'A', [folder('b', 'B', [folder('c', 'C', [folder('d', 'D', [scene('s')])])])])],
      { s: 'Deep.' },
    );
    expect(kinds(buildManuscript(input, { sceneTitles: true, titleBlock: false }))).toEqual(['h1:A', 'h2:B', 'h3:C', 'h3:D', 't3:Title s', 'p:Deep.']);
  });

  it('scene titles: one level below the folder; heading 2 at the top of the binder; an empty title is a break', () => {
    const input = book(
      [scene('top'), folder('c1', 'One', [scene('a'), scene('b'), scene('c')], 'chapter')],
      { top: 'Prologue.', a: 'A.', b: 'B.', c: 'C.' },
      { titles: { top: 'Before', a: 'Dawn', b: '  ', c: 'Dusk' } },
    );
    expect(kinds(buildManuscript(input, { sceneTitles: true, titleBlock: false }))).toEqual([
      't2:Before',
      'p:Prologue.',
      'h1:One',
      't2:Dawn',
      'p:A.',
      'break',
      'p:B.',
      't2:Dusk',
      'p:C.',
    ]);
  });

  it('no break after a heading or before the next one; an empty scene gives nothing and no doubled break', () => {
    const input = book(
      [folder('c1', 'One', [scene('a'), scene('empty'), scene('blank'), scene('b')], 'chapter'), folder('c2', 'Two', [scene('c')], 'chapter')],
      { a: 'A.', empty: '', blank: '  \n\n\t\n', b: 'B.', c: 'C.' },
    );
    expect(kinds(buildManuscript(input, { sceneTitles: false, titleBlock: false }))).toEqual(['h1:One', 'p:A.', 'break', 'p:B.', 'h1:Two', 'p:C.']);
  });

  it('a paragraph of characters a Word file cannot carry counts as blank: no empty paragraph, no extra break (review M15)', () => {
    const input = book([folder('c1', 'One', [scene('a'), scene('ctrl'), scene('b')], 'chapter')], { a: 'A.', ctrl: '\u0001\u0002', b: 'B.\n\n\u0003' });
    expect(kinds(buildManuscript(input, { sceneTitles: false, titleBlock: false }))).toEqual(['h1:One', 'p:A.', 'break', 'p:B.']);
  });

  it('note pages, trashed scenes and scenes not in the binder are left out; synopsis, facts and labels never appear', () => {
    const input = book([folder('c1', 'One', [scene('a'), scene('note'), scene('b')], 'chapter')], { a: 'A.', note: 'A note page.', b: 'B.', trashed: 'In the trash.' }, { pages: { note: 'note' } });
    const blocks = buildManuscript(input, { sceneTitles: true, titleBlock: false });
    const all = JSON.stringify(blocks);
    expect(plainText(blocks)).toEqual(['A.', 'B.']);
    for (const absent of ['A note page.', 'In the trash.', 'synopsis of', 'fact of', 'Title note']) expect(all).not.toContain(absent);
  });

  it('chapterId: only that folder, from its heading, and no title block', () => {
    const input = book(
      [folder('c1', 'One', [scene('a')], 'chapter'), folder('c2', 'Two', [folder('s', 'Inside', [scene('b')], 'section')], 'chapter')],
      { a: 'A.', b: 'B.' },
    );
    expect(kinds(buildManuscript(input, { sceneTitles: false, chapterId: 'c2' }))).toEqual(['h1:Two', 'h2:Inside', 'p:B.']);
    expect(() => buildManuscript(input, { sceneTitles: false, chapterId: 'nope' })).toThrow();
  });

  it('Markdown is read with the editor’s parser: bold and italic as shown, a literal * stays text, lines join', () => {
    const input = book([scene('a')], { a: 'She *ran* and **shouted**, 2 \\* 3 = 6 * 1.\nSame paragraph.\n\n***Both*** and _under_ a_b_c' });
    const paras = buildManuscript(input, { sceneTitles: false, titleBlock: false }).filter((b) => b.kind === 'para');
    expect(paras.map((p) => p.runs)).toEqual([
      [{ text: 'She ' }, { text: 'ran', italic: true }, { text: ' and ' }, { text: 'shouted', bold: true }, { text: ', 2 * 3 = 6 * 1. Same paragraph.' }],
      [{ text: 'Both', bold: true, italic: true }, { text: ' and ' }, { text: 'under', italic: true }, { text: ' a_b_c' }],
    ]);
  });

  it('first is set on the paragraph after the title, a heading, a scene title or a break, and only there', () => {
    const input = book(
      [scene('top'), folder('c1', 'One', [scene('a'), scene('b')], 'chapter')],
      { top: 'T1.\n\nT2.', a: 'A1.\n\nA2.', b: 'B1.' },
      { titles: { b: 'Named' } },
    );
    for (const sceneTitles of [false, true]) {
      const blocks = buildManuscript(input, { sceneTitles });
      blocks.forEach((b, i) => {
        if (b.kind !== 'para') return;
        expect(b.first, `${sceneTitles} ${i}`).toBe(blocks[i - 1]!.kind !== 'para');
      });
    }
  });

  it('refuses a screenplay (F8)', () => {
    const input = book([scene('a')], { a: 'INT. ROOM - DAY' });
    expect(() => buildManuscript({ ...input, manifest: { ...input.manifest, kind: 'screenplay' } }, { sceneTitles: false })).toThrow(NotANovelError);
  });

  it('each paragraph names the scene it comes from, so the Markdown export can print that scene as stored', () => {
    const input = book([scene('top'), folder('c1', 'One', [scene('a'), scene('b')], 'chapter')], { top: 'T1.\n\nT2.', a: 'A1.', b: '' });
    const paras = buildManuscript(input, { sceneTitles: true }).filter((b) => b.kind === 'para');
    expect(paras.map((p) => p.scene)).toEqual(['top', 'top', 'a']);
  });
});

describe('chapterChoices', () => {
  it('lists the top-level folders by their heading, leaving out folders of note pages only', () => {
    const input = book(
      [
        scene('top'),
        folder('c1', 'The Crossing', [scene('a')], 'chapter'),
        folder('n', 'Research', [scene('n1')], 'chapter'),
        folder('c2', 'Untitled chapter', [folder('s', 'Inside', [scene('b')], 'section')], 'chapter'),
        folder('p1', 'Part Two', [], 'part'),
        folder('f', '', [scene('c')]),
      ],
      { top: 'x', a: 'a', n1: 'note', b: 'b', c: 'c' },
      { pages: { n1: 'note' } },
    );
    expect(chapterChoices(input)).toEqual([
      { id: 'c1', title: 'The Crossing' },
      { id: 'c2', title: 'Chapter 2' },
      { id: 'p1', title: 'Part Two' },
      { id: 'f', title: 'Untitled' },
    ]);
  });
});

describe('pictures (step 7, F8, F27)', () => {
  const X = 'abcdefghijkl';
  const Y = 'mnopqrstuv01';

  it('a picture line is a picture block, with the description and caption of that line and the scene it is in', () => {
    const input = book([scene('a')], { a: `Before.\n\n![A heron \\*standing\\*](images/${X}.jpg "At dawn, \\_low\\_ tide")\n\nAfter.` });
    const blocks = buildManuscript(input, { sceneTitles: false, titleBlock: false });
    expect(kinds(blocks)).toEqual(['p:Before.', `img:${X}.jpg`, 'p:After.']);
    expect(blocks[1]).toEqual({ kind: 'picture', id: X, ext: 'jpg', description: 'A heron *standing*', caption: 'At dawn, _low_ tide', scene: 'a' });
  });

  it('the description is the line’s, never the book’s list; a picture without a caption has none', () => {
    const input = book([scene('a')], { a: `![The line’s words](images/${X}.png)` });
    input.manifest.pictures = [{ id: X, ext: 'png', description: 'The list’s words', width: 10, height: 10, bytes: 100 }];
    const [picture] = buildManuscript(input, { sceneTitles: false, titleBlock: false });
    expect(picture).toEqual({ kind: 'picture', id: X, ext: 'png', description: 'The line’s words', scene: 'a' });
  });

  it('a scene that holds only a picture is printed, with the break before it and after it', () => {
    const input = book([folder('c1', 'One', [scene('a'), scene('pic'), scene('b')], 'chapter')], { a: 'A.', pic: `![](images/${X}.jpg)\n`, b: 'B.' });
    expect(kinds(buildManuscript(input, { sceneTitles: false, titleBlock: false }))).toEqual(['h1:One', 'p:A.', 'break', `img:${X}.jpg`, 'break', 'p:B.']);
    const titled = book([scene('pic')], { pic: `![x](images/${Y}.jpg)` }, { titles: { pic: 'The map' } });
    expect(kinds(buildManuscript(titled, { sceneTitles: true, titleBlock: false }))).toEqual(['t2:The map', `img:${Y}.jpg`]);
  });

  it('the paragraph after a picture starts without an indent, as after a break', () => {
    const input = book([scene('a')], { a: `One.\n\nTwo.\n\n![x](images/${X}.jpg)\n\nThree.\n\nFour.` });
    const firsts = buildManuscript(input, { sceneTitles: false, titleBlock: false }).flatMap((b) => (b.kind === 'para' ? [b.first] : []));
    expect(firsts).toEqual([true, false, true, false]);
  });

  it('a typed paragraph in the shape of a picture line (stored with \\!) stays text; other image syntax stays text', () => {
    const input = book([scene('a')], {
      a: `\\![A heron](images/${X}.jpg)\n\n![remote](https://example.com/a.jpg)\n\nInline ![x](images/${X}.jpg) here.`,
    });
    const blocks = buildManuscript(input, { sceneTitles: false, titleBlock: false });
    expect(kinds(blocks)).toEqual([`p:![A heron](images/${X}.jpg)`, 'p:![remote](https://example.com/a.jpg)', `p:Inline ![x](images/${X}.jpg) here.`]);
  });

  it('plainText leaves pictures out', () => {
    const input = book([scene('a')], { a: `Words.\n\n![A heron](images/${X}.jpg "Caption")` });
    expect(plainText(buildManuscript(input, { sceneTitles: false, titleBlock: false }))).toEqual(['Words.']);
  });
});

describe('buildManuscript for the book model (step 9, F3)', () => {
  it('withIds (for buildBook): headings carry their folder and its level, scene titles their scene; without it, nothing changes', () => {
    const input = book(
      [scene('top'), folder('p1', 'One', [scene('a'), folder('c1', '', [scene('b')], 'chapter')], 'part'), folder('f1', 'Loose', [scene('c')])],
      { top: 'T.', a: 'A.', b: 'B.', c: 'C.' },
    );
    const marked = buildManuscript(input, { sceneTitles: true, titleBlock: false, withIds: true });
    expect(marked.filter((b) => b.kind === 'heading' || b.kind === 'sceneTitle')).toEqual([
      { kind: 'sceneTitle', depth: 2, text: 'Title top', scene: 'top' },
      { kind: 'heading', depth: 1, text: 'One', id: 'p1', level: 'part' },
      { kind: 'sceneTitle', depth: 2, text: 'Title a', scene: 'a' },
      { kind: 'heading', depth: 2, text: 'Chapter 1', id: 'c1', level: 'chapter' },
      { kind: 'sceneTitle', depth: 3, text: 'Title b', scene: 'b' },
      { kind: 'heading', depth: 1, text: 'Loose', id: 'f1' },
      { kind: 'sceneTitle', depth: 2, text: 'Title c', scene: 'c' },
    ]);
    const plain = buildManuscript(input, { sceneTitles: true, titleBlock: false });
    expect(plain.filter((b) => b.kind === 'heading' || b.kind === 'sceneTitle').every((b) => !('id' in b) && !('level' in b) && !('scene' in b))).toBe(true);
    // The same blocks otherwise.
    const strip = (bs: Block[]) => bs.map((b) => (b.kind === 'heading' ? { kind: b.kind, depth: b.depth, text: b.text } : b.kind === 'sceneTitle' ? { kind: b.kind, depth: b.depth, text: b.text } : b));
    expect(strip(marked)).toEqual(plain);
  });
});

// ---- lists, strike-through and underline (plan 2026-12-12-text-formatting, Task 5) ----

/** A body with a numbered list holding a bullet list, struck and underlined words, between two paragraphs. */
const LIST_BODY = 'Intro.\n\n<!-- list -->\n\n1. one ~~two~~\n\n    - <u>three</u>\n\n2. four\n\nAfter.';

describe('lists, strike-through and underline in the blocks', () => {
  it('an item is a paragraph block with its list place; marker lines give nothing', () => {
    const input = book([scene('a')], { a: LIST_BODY });
    const paras = buildManuscript(input, { sceneTitles: false, titleBlock: false }).filter((b): b is Extract<Block, { kind: 'para' }> => b.kind === 'para');
    expect(paras.map((p) => [p.runs.map((r) => r.text).join(''), p.first, p.list ?? null])).toEqual([
      ['Intro.', true, null],
      ['one two', false, { level: 0, ordered: true, number: 1, list: 1 }],
      ['three', false, { level: 1, ordered: false, number: 1, list: 2 }],
      ['four', false, { level: 0, ordered: true, number: 2, list: 1 }],
      ['After.', false, null],
    ]);
    expect(paras[1]!.runs).toEqual([{ text: 'one ' }, { text: 'two', strike: true }]);
    expect(paras[2]!.runs).toEqual([{ text: 'three', underline: true }]);
    // The marker lines and the list numbers are no text.
    expect(plainText(buildManuscript(input, { sceneTitles: false, titleBlock: false }))).toEqual(['Intro.', 'one two', 'three', 'four', 'After.']);
  });

  it('a body that is only a list prints; an empty item stays in its list; a lone marker line is text', () => {
    const input = book([scene('a'), scene('b')], { a: '<!-- list -->\n\n- one\n\n-\n\n    - deep', b: '<!-- list -->\n\nNot an item.' });
    const paras = buildManuscript(input, { sceneTitles: false, titleBlock: false }).filter((b): b is Extract<Block, { kind: 'para' }> => b.kind === 'para');
    expect(paras.map((p) => [p.runs.map((r) => r.text).join(''), p.list?.level ?? null, p.list?.number ?? null])).toEqual([
      ['one', 0, 1],
      ['', 0, 2],
      ['deep', 1, 1],
      ['<!-- list -->', null, null],
      ['Not an item.', null, null],
    ]);
  });
});
