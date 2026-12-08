// Constraint 5: a book without pictures gives byte for byte the Word and Markdown files it gave
// before step 7's picture exports. The digests below were recorded from the build before Task 9a
// (c9b01ae) with this same book and these same options; they must never change.
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { buildDocx } from './docx';
import { buildManuscript, type ManuscriptInput } from './manuscript';
import { buildMarkdown } from './markdown';
import type { Note } from '../notes/fold';
import { createManifest } from '../project/manifest';
import type { BinderNode, SceneMeta } from '../project/types';

const meta = (id: string, title: string): SceneMeta => ({
  id,
  title,
  synopsis: `synopsis of ${id}`,
  status: 'first-draft',
  pov: '',
  place: '',
  wordTarget: null,
  updated: '2026-12-07T00:00:00.000Z',
  facts: [],
  factsEdited: [],
});

const BODIES: Record<string, string> = {
  s1: 'The river *dropped* overnight.\n\nShe said: **“Now.”**\n\n# not a heading\n\n- not a list',
  s2: 'Gulls & ropes <everywhere>. A [link](x) and `code` ~ | &amp;\n\n\\![A typed line](images/abcdefghijkl.jpg)',
  s3: '',
  s4: '1. Numbered\n\n    indented\tline  \n\n***\n\nTabs\there and a trailing backslash\\',
  s5: 'Ünïcödé — “quotes” and an emoji 🌊.\r\nA CRLF line.',
  n1: 'A note page.',
};

const BINDER: BinderNode[] = [
  { id: 'c1', type: 'folder', title: 'The Crossing', level: 'chapter', children: [{ id: 's1', type: 'scene' }, { id: 's2', type: 'scene' }] },
  { id: 'c2', type: 'folder', title: 'Untitled chapter', level: 'chapter', children: [{ id: 's3', type: 'scene' }, { id: 's4', type: 'scene' }, { id: 'n1', type: 'scene' }] },
  { id: 's5', type: 'scene' },
];

const BOOK: ManuscriptInput = {
  manifest: { ...createManifest('The Salt Road', 'novel'), binder: BINDER },
  index: Object.keys(BODIES).map((id) => ({ id, page: id === 'n1' ? 'note' : 'text' })),
  scenes: Object.keys(BODIES).map((id) => ({ meta: meta(id, `Title ${id}`), body: BODIES[id]! })),
};

const sha = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex');

function docx(sceneTitles: boolean, paper: 'a4' | 'letter', author?: string, chapterId?: string) {
  const blocks = buildManuscript(BOOK, { sceneTitles, chapterId, author, titleBlock: true });
  return sha(buildDocx(blocks, { paper, title: BOOK.manifest.title, author }));
}

function md(sceneTitles: boolean, chapterId?: string) {
  return sha(buildMarkdown(buildManuscript(BOOK, { sceneTitles, chapterId, titleBlock: false }), BOOK.scenes));
}

describe('a book without pictures: the exports are byte for byte as before (constraint 5)', () => {
  it('Word', () => {
    expect({
      plain: docx(false, 'a4'),
      titles: docx(true, 'letter', 'A. Writer'),
      chapter: docx(true, 'a4', undefined, 'c2'),
    }).toEqual(RECORDED.docx);
  });

  it('Markdown', () => {
    expect({ plain: md(false), titles: md(true), chapter: md(true, 'c1') }).toEqual(RECORDED.md);
  });
});

// Step 11 (T3): open notes go in a Word file only when the writer ticks `Include open notes`.
// Box off: no notes are given, and an empty list or notes that cannot go in change nothing.
describe('notes: the exports without the box are byte for byte as before (F25 3)', () => {
  const NOTES: Note[] = [
    {
      id: 'note00000001',
      text: 'Check the tide.',
      source: 'writer',
      at: '2026-12-07T10:00:00.000Z',
      leaves: ['note00000001'],
      others: [],
      trashed: false,
      target: { kind: 'scene', id: 's1' },
      on: '',
      colour: 'yellow',
      status: 'resolved',
      replies: [],
      updated: '2026-12-07T10:00:00.000Z',
    },
  ];
  const withNotes = (notes: Note[], sceneTitles: boolean, chapterId?: string, author?: string) =>
    buildManuscript(BOOK, { sceneTitles, chapterId, author, titleBlock: true, notes });

  it('Word: an empty list of notes and of comments, or only notes that cannot go in', () => {
    for (const notes of [[], NOTES]) {
      expect(sha(buildDocx(withNotes(notes, false), { paper: 'a4', title: BOOK.manifest.title, comments: [] }))).toBe(RECORDED.docx.plain);
      expect(sha(buildDocx(withNotes(notes, true, undefined, 'A. Writer'), { paper: 'letter', title: BOOK.manifest.title, author: 'A. Writer' }))).toBe(RECORDED.docx.titles);
    }
  });

  it('Markdown is the scenes as stored, even from blocks that hold an open note', () => {
    const open: Note[] = [{ ...NOTES[0]!, status: 'open' }];
    const blocks = buildManuscript(BOOK, { sceneTitles: false, titleBlock: false, notes: open });
    expect(blocks.some((b) => b.kind === 'para' && b.comments)).toBe(true);
    const markdown = buildMarkdown(blocks, BOOK.scenes);
    expect(sha(markdown)).toBe(RECORDED.md.plain);
    expect(markdown).not.toContain('Check the tide.');
  });
});

const RECORDED = {
  docx: {
    plain: '14e29f083f92af05a93c08969e12e017a0cc86ac502c4ec7d08dfae887784c0f',
    titles: 'c4af862323fda664d47d8d85a752877f59152a7e8387ae57012b50ac34abf548',
    chapter: '214bae5bf7c209f8cdf13d6835a3ee7fcfb7e2a56a43578a89277b0fd8a49aee',
  },
  md: {
    plain: 'd75ecbdf05ea7ca6d7641f2a5050f9761e7196c6a5873b525785672b8a5bcb6e',
    titles: 'e2dc7b4508e2682ec8e18c6bfedc632fca8a8d692cebdc526ab3c3cfabb5f196',
    chapter: '9e0ade7d974f55d04233db31865e6c059ef42e8f5898db1fabb291551111d4c1',
  },
};
