// Open notes in a Word file, on request (step 11, plan Task 8 / T3; D11, preflight F25): where
// buildManuscript puts a note's range in the blocks, and the comments exportNotes makes of them.
import { describe, expect, it } from 'vitest';
import { buildManuscript, exportNotes, type Block, type Inline, type ManuscriptInput } from './manuscript';
import { createManifest } from '../project/manifest';
import { findAnchor, makeAnchor, plainTextOfMarkdown } from '../notes/anchor';
import type { Message, Note } from '../notes/fold';
import type { BinderNode, SceneMeta } from '../project/types';
import type { NoteTarget } from '../notes/types';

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

const BODIES: Record<string, string> = {
  s1: 'The river *dropped* overnight.\n\nShe said: **“Now.”** and ran.',
  s2: 'First line.\n\n![A gull](images/abcdefghijkl.jpg)\n\nAfter the picture.',
  s3: 'Mara climbed out.',
  s4: 'At dawn the old ferry left the quay and the river dropped overnight while we slept on deck.',
  n1: 'A note page.',
};
const BINDER: BinderNode[] = [
  { id: 'c1', type: 'folder', title: 'The Crossing', level: 'chapter', children: [{ id: 's1', type: 'scene' }, { id: 's2', type: 'scene' }, { id: 'n1', type: 'scene' }] },
  { id: 'c2', type: 'folder', title: 'Ashore', level: 'chapter', children: [{ id: 's3', type: 'scene' }, { id: 's4', type: 'scene' }] },
];
const BOOK: ManuscriptInput = {
  manifest: { ...createManifest('The Salt Road', 'novel'), binder: BINDER },
  index: Object.keys(BODIES).map((id) => ({ id, page: id === 'n1' ? 'note' : 'text' })),
  scenes: Object.keys(BODIES).map((id) => ({ meta: meta(id, `Title ${id}`), body: BODIES[id]! })),
};

/** An anchor on `quote` (its first occurrence) in scene `id`'s text. */
function on(id: string, quote: string, nth = 0): NoteTarget {
  const plain = plainTextOfMarkdown(BODIES[id]!);
  let at = -1;
  for (let i = 0; i <= nth; i++) at = plain.indexOf(quote, at + 1);
  if (at < 0) throw new Error(`no “${quote}” in ${id}`);
  return { kind: 'scene', id, anchor: makeAnchor(plain, at, at + quote.length) };
}

let seq = 0;
const reply = (text: string, more: Partial<Message> = {}): Message => ({
  id: `r${String(++seq).padStart(11, '0')}`,
  text,
  source: 'writer',
  at: '2026-12-07T11:00:00.000Z',
  leaves: [],
  others: [],
  trashed: false,
  ...more,
});
function note(id: string, text: string, target: NoteTarget | null, more: Partial<Note> = {}): Note {
  return {
    id,
    text,
    source: 'writer',
    at: '2026-12-07T10:00:00.000Z',
    leaves: [id],
    others: [],
    trashed: false,
    target,
    on: '',
    colour: 'yellow',
    status: 'open',
    replies: [],
    updated: '2026-12-07T10:00:00.000Z',
    ...more,
  };
}

const paras = (blocks: Block[]) => blocks.filter((b): b is Extract<Block, { kind: 'para' }> => b.kind === 'para');

/** A paragraph as text with [n and n] marks where ranges start and end. */
function marked(runs: Inline[]): string {
  return runs.map((r) => `${(r.startComments ?? []).map((n) => `[${n}`).join('')}${r.text}${(r.endComments ?? []).map((n) => `${n}]`).join('')}`).join('');
}

const build = (notes: Note[], chapterId?: string) => buildManuscript(BOOK, { sceneTitles: false, author: 'A. Writer', notes, ...(chapterId ? { chapterId } : {}) });

describe('buildManuscript with notes', () => {
  it('without notes, or with none that can go in, the blocks are exactly as before (F25 3)', () => {
    const before = buildManuscript(BOOK, { sceneTitles: false, author: 'A. Writer' });
    expect(build([])).toStrictEqual(before);
    const never = [
      note('resolved0001', 'Resolved.', on('s1', 'river'), { status: 'resolved', resolvedAt: '2026-12-07T12:00:00.000Z' }),
      note('trashed00001', 'Trashed.', on('s1', 'river'), { trashed: true, trashedAt: '2026-12-07T12:00:00.000Z' }),
      note('loose0000001', 'Loose.', null),
      note('folder000001', 'On a chapter.', { kind: 'folder', id: 'c1' }),
      note('entry0000001', 'On an entry.', { kind: 'entry', id: 'e1' }),
      note('cell00000001', 'On a cell.', { kind: 'cell', scene: 's1', line: 'l1' }),
      note('plotline0001', 'On a plot line.', { kind: 'plotline', id: 'p1' }),
      note('notepage0001', 'On a note page.', { kind: 'scene', id: 'n1' }),
      note('missing00001', 'A reply alone.', null, { missingNote: true }),
      note('nowhere00001', 'On a scene not in the book.', { kind: 'scene', id: 'gone' }),
    ];
    expect(build(never)).toStrictEqual(before);
  });

  it('a note on words: its range starts and ends at those words, split out of the run', () => {
    const blocks = build([note('note00000001', 'Too sudden?', on('s1', 'dropped overnight'))]);
    const p = paras(blocks)[0]!;
    expect(marked(p.runs)).toBe('The river [0dropped overnight0].');
    // The marks of the text are kept: "dropped" is still italic, " overnight" still plain.
    expect(p.runs.map((r) => [r.text, !!r.italic])).toEqual([
      ['The river ', false],
      ['dropped', true],
      [' overnight', false],
      ['.', false],
    ]);
    expect(p.comments).toEqual([{ n: 0, note: 'note00000001' }]);
  });

  it('a range across bold and plain runs, and across a paragraph break', () => {
    const blocks = build([
      note('note00000001', 'Across bold.', on('s1', 'Now.” and')),
      note('note00000002', 'Across two paragraphs.', on('s1', 'overnight.\nShe said')),
    ]);
    const [p1, p2] = paras(blocks);
    expect(marked(p1!.runs)).toBe('The river dropped [0overnight.');
    expect(marked(p2!.runs)).toBe('She said0]: “[1Now.” and1] ran.');
    expect(p2!.runs.find((r) => r.text === 'Now.”')?.bold).toBe(true);
    expect(p1!.comments).toEqual([{ n: 0, note: 'note00000002' }]);
    expect(p2!.comments).toEqual([{ n: 1, note: 'note00000001' }]);
  });

  it('two notes on overlapping words', () => {
    const blocks = build([note('note00000001', 'A.', on('s1', 'river dropped')), note('note00000002', 'B.', on('s1', 'dropped overnight'))]);
    expect(marked(paras(blocks)[0]!.runs)).toBe('The [0river [1dropped0] overnight1].');
  });

  it('a picture line between two paragraphs does not move the words (F25 2)', () => {
    const blocks = build([note('note00000001', 'After.', on('s2', 'the picture'))]);
    const p = paras(blocks).find((b) => b.scene === 's2' && b.runs.map((r) => r.text).join('').startsWith('After'))!;
    expect(marked(p.runs)).toBe('After [0the picture0].');
    expect(blocks.some((b) => b.kind === 'picture')).toBe(true);
  });

  it('a whole-scene note sits on the scene’s first paragraph; words not found: the same, marked changed (D11)', () => {
    const lost = { kind: 'scene' as const, id: 's3', anchor: { quote: 'words that are not there at all', prefix: 'zz', suffix: 'qq', start: 2 } };
    const blocks = build([note('note00000001', 'Whole scene.', { kind: 'scene', id: 's3' }), note('note00000002', 'Lost words.', lost)]);
    const p = paras(blocks).find((b) => b.scene === 's3')!;
    expect(marked(p.runs)).toBe('[0[1Mara climbed out.0]1]');
    expect(p.comments).toEqual([
      { n: 0, note: 'note00000001' },
      { n: 1, note: 'note00000002', changed: true },
    ]);
  });

  it('words found only as changed words (match “changed”) count as not found (F25 2)', () => {
    const plain = plainTextOfMarkdown(BODIES.s4!);
    const anchor = { quote: 'the river sank very fast overnight', prefix: 'ferry left the quay and ', suffix: ' while we slept', start: 40 };
    expect(findAnchor(plain, anchor)?.match).toBe('changed');
    const blocks = build([note('note00000001', 'Changed.', { kind: 'scene', id: 's4', anchor })]);
    const p = paras(blocks).find((b) => b.scene === 's4')!;
    expect(marked(p.runs)).toBe(`[0${plain}0]`);
    expect(p.comments).toEqual([{ n: 0, note: 'note00000001', changed: true }]);
  });

  it('numbers the notes in book order, whatever order they come in', () => {
    const blocks = build([
      note('note00000003', 'Third.', on('s3', 'Mara')),
      note('note00000002', 'Second.', on('s1', 'ran')),
      note('note00000001', 'First.', on('s1', 'river')),
    ]);
    expect(paras(blocks).flatMap((p) => p.comments ?? [])).toEqual([
      { n: 0, note: 'note00000001' },
      { n: 1, note: 'note00000002' },
      { n: 2, note: 'note00000003' },
    ]);
  });

  it('one chapter: only the notes on its scenes', () => {
    const blocks = build([note('note00000001', 'In 1.', on('s1', 'river')), note('note00000002', 'In 2.', on('s3', 'Mara'))], 'c2');
    expect(paras(blocks).flatMap((p) => p.comments ?? [])).toEqual([{ n: 0, note: 'note00000002' }]);
    expect(exportNotes([note('note00000001', 'In 1.', on('s1', 'river')), note('note00000002', 'In 2.', on('s3', 'Mara'))], blocks).map((c) => c.paragraphs)).toEqual([['In 2.']]);
  });
});

describe('exportNotes', () => {
  it('one comment per note placed, in book order: the text, then each reply as “<name>, <date>: <text>” (D11)', () => {
    const notes = [
      note('note00000001', 'Too sudden?\nSecond line.', on('s1', 'dropped'), {
        author: 'Ann',
        replies: [
          reply('Agreed.', { author: 'Ben', at: '2026-12-08T09:00:00.000Z' }),
          reply('No name.', { at: '2026-12-09T09:00:00.000Z' }),
          reply('Thrown away.', { trashed: true }),
        ],
      }),
    ];
    const comments = exportNotes(notes, build(notes), 'A. Writer');
    expect(comments).toEqual([
      {
        n: 0,
        author: 'Ann',
        at: '2026-12-07T10:00:00.000Z',
        paragraphs: ['Too sudden?', 'Second line.', 'Ben, 8 Dec 2026: Agreed.', '9 Dec 2026: No name.'],
      },
    ]);
  });

  it('words not found: the comment starts “(The words this note was on have changed.)”', () => {
    const lost = { kind: 'scene' as const, id: 's3', anchor: { quote: 'not there', prefix: '', suffix: '', start: 0 } };
    const notes = [note('note00000001', 'Lost.', lost)];
    expect(exportNotes(notes, build(notes))[0]!.paragraphs).toEqual(['(The words this note was on have changed.) Lost.']);
  });

  it('the author: the note’s name; else Claude for a note of Claude’s; else the Word file’s author; else Note (F25 5)', () => {
    const notes = [
      note('note00000001', 'A.', on('s1', 'river'), { author: ' Ann ' }),
      note('note00000002', 'B.', on('s1', 'dropped'), { source: 'claude' }),
      note('note00000003', 'C.', on('s1', 'overnight')),
    ];
    const blocks = build(notes);
    expect(exportNotes(notes, blocks, 'A. Writer').map((c) => c.author)).toEqual(['Ann', 'Claude', 'A. Writer']);
    expect(exportNotes(notes, blocks, '  ').map((c) => c.author)).toEqual(['Ann', 'Claude', 'Note']);
    expect(exportNotes(notes, blocks).map((c) => c.author)).toEqual(['Ann', 'Claude', 'Note']);
  });

  it('nothing without notes in the blocks', () => {
    expect(exportNotes([note('note00000001', 'A.', on('s1', 'river'))], buildManuscript(BOOK, { sceneTitles: false }))).toEqual([]);
  });
});

describe('notes on list items (plan 2026-12-12-text-formatting, Task 5; Review Focus 4)', () => {
  const S = 'Intro.\n\n<!-- list -->\n\n1. one ~~two~~\n\n    - <u>three</u>\n\n2. four\n\nAfter.';
  const LISTS: ManuscriptInput = {
    manifest: { ...createManifest('The Salt Road', 'novel'), binder: [{ id: 'l1', type: 'scene' }] },
    index: [{ id: 'l1', page: 'text' }],
    scenes: [{ meta: meta('l1', 'Lists'), body: S }],
  };
  const onList = (quote: string): NoteTarget => {
    const plain = plainTextOfMarkdown(S);
    const at = plain.indexOf(quote);
    if (at < 0) throw new Error(`no “${quote}”`);
    return { kind: 'scene', id: 'l1', anchor: makeAnchor(plain, at, at + quote.length) };
  };

  it('a note from one item into the next is one comment range over both', () => {
    const blocks = buildManuscript(LISTS, { sceneTitles: false, notes: [note('note00000001', 'Across items.', onList('two\nthree'))] });
    const [, one, three, four, after] = paras(blocks);
    expect(marked(one!.runs)).toBe('one [0two');
    expect(one!.runs.find((r) => r.text === 'two')).toMatchObject({ strike: true, startComments: [0] });
    expect(marked(three!.runs)).toBe('three0]');
    expect(three!.runs[0]).toMatchObject({ underline: true, endComments: [0] });
    expect(one!.comments).toEqual([{ n: 0, note: 'note00000001' }]);
    expect(one!.list).toEqual({ level: 0, ordered: true, number: 1, list: 1 });
    expect(three!.list).toEqual({ level: 1, ordered: false, number: 1, list: 2 });
    expect(marked(four!.runs)).toBe('four');
    expect(marked(after!.runs)).toBe('After.');
  });

  it('a whole-scene note on a scene that starts with an empty item sits on the first item with words', () => {
    const input: ManuscriptInput = { ...LISTS, scenes: [{ meta: meta('l1', 'Lists'), body: '<!-- list -->\n\n-\n\n- words' }] };
    const blocks = buildManuscript(input, { sceneTitles: false, notes: [note('note00000001', 'Whole.', { kind: 'scene', id: 'l1' })] });
    expect(paras(blocks).map((p) => marked(p.runs))).toEqual(['', '[0words0]']);
    expect(paras(blocks)[1]!.comments).toEqual([{ n: 0, note: 'note00000001' }]);
  });

  it('a note on words after the list is found where it is (the marker lines take no room)', () => {
    const blocks = buildManuscript(LISTS, { sceneTitles: false, notes: [note('note00000001', 'After.', onList('four\nAfter'))] });
    const ps = paras(blocks);
    expect(marked(ps[3]!.runs)).toBe('[0four');
    expect(marked(ps[4]!.runs)).toBe('After0].');
  });
});
