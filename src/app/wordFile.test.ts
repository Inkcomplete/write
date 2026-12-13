// makeWordFile: the one builder of a novel's Word file, for the export dialog and for sharing (step 11,
// preflight F10, F25). Notes only when asked; it writes nothing and asks for no sync.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { addScene, freshStore } from './testing';
import { makeWordFile, type WordChoices } from './wordFile';
import { buildDocx, DOCX_PARTS } from '../export/docx';
import { buildManuscript } from '../export/manuscript';
import { loadBookScenes } from './bookScenes';
import { ProjectStore } from '../store/projectStore';
import { requestSync } from '../sync/syncScheduler';
import type { NoteEvent } from '../notes/types';
import { makeAnchor } from '../notes/anchor';

vi.mock('../sync/syncScheduler', async (original) => ({ ...(await original<typeof import('../sync/syncScheduler')>()), requestSync: vi.fn() }));

let store: ProjectStore;
let pid: string;

beforeEach(async () => {
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
  vi.mocked(requestSync).mockClear();
});
afterEach(() => vi.restoreAllMocks());

const JPG = Uint8Array.from({ length: 64 }, (_, i) => [0xff, 0xd8, 0xff, 0xe0][i] ?? (i * 7) & 0xff);
const files = (bytes: Uint8Array) => unzipSync(bytes);
const part = (bytes: Uint8Array, name: string) => strFromU8(files(bytes)[name]!);
const WHOLE: WordChoices = { what: 'book', sceneTitles: false, paper: 'a4', cover: true, author: 'A. Writer', notes: false };

const event = (id: string, more: Partial<NoteEvent> & Pick<NoteEvent, 'kind' | 'note'>): NoteEvent => ({
  id,
  source: 'writer',
  at: '2026-12-07T10:00:00.000Z',
  text: '',
  ...more,
});

/** Two chapters, a note page, a trashed scene; an open note on words, a resolved one, a trashed one, one on a chapter. */
async function salt() {
  const ch = await store.createFolder(pid, null, 'The Crossing', 'chapter');
  const dawn = await addScene(store, pid, ch, 'Dawn', 'The river *dropped* overnight.');
  await addScene(store, pid, ch, 'Ford', 'Nobody spoke.');
  const page = await store.createScene(pid, ch, 'Research', 'note');
  await store.writeScene(pid, page, 'A note page.');
  const ch2 = await store.createFolder(pid, null, 'Back', 'chapter');
  const bank = await addScene(store, pid, ch2, 'Bank', 'Mara climbed out.');
  const gone = await addScene(store, pid, null, 'Cut', 'In the trash.');
  await store.trash(pid, gone);
  const plain = 'The river dropped overnight.';
  await store.addNoteEvent(pid, event('opennote0001', { kind: 'note', note: 'opennote0001', target: { kind: 'scene', id: dawn, anchor: makeAnchor(plain, 10, 17) }, on: 'Dawn', text: 'Too sudden?', author: 'Ann' }));
  await store.addNoteEvent(pid, event('replynote001', { kind: 'reply', note: 'opennote0001', text: 'Agreed.', author: 'Ben', at: '2026-12-08T09:00:00.000Z' }));
  await store.addNoteEvent(pid, event('wholenote001', { kind: 'note', note: 'wholenote001', target: { kind: 'scene', id: bank }, on: 'Bank', text: 'Whole scene note.' }));
  await store.addNoteEvent(pid, event('resolved0001', { kind: 'note', note: 'resolved0001', target: { kind: 'scene', id: dawn }, on: 'Dawn', text: 'Resolved note.' }));
  await store.addNoteEvent(pid, event('resolveev001', { kind: 'resolve', note: 'resolved0001', at: '2026-12-07T11:00:00.000Z' }));
  await store.addNoteEvent(pid, event('trashed00001', { kind: 'note', note: 'trashed00001', target: { kind: 'scene', id: dawn }, on: 'Dawn', text: 'Trashed note.' }));
  await store.addNoteEvent(pid, event('trashev00001', { kind: 'trash', note: 'trashed00001', at: '2026-12-07T11:00:00.000Z' }));
  await store.addNoteEvent(pid, event('chapter00001', { kind: 'note', note: 'chapter00001', target: { kind: 'folder', id: ch }, on: 'The Crossing', text: 'Chapter note.' }));
  return { ch, ch2, dawn, bank };
}

describe('makeWordFile', () => {
  it('notes off: the bytes are exactly buildDocx of the book without notes, and notes/ is never read', async () => {
    await salt();
    const list = vi.spyOn(store, 'listNoteFiles');
    const file = (await makeWordFile(pid, WHOLE))!;
    expect(list).not.toHaveBeenCalled();
    expect(file.name).toBe('The Salt Road.docx');
    expect(file.type).toBe('application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    expect(file.words).toBe(9);
    expect(file.leftOut).toBe('');
    const loaded = await loadBookScenes(pid);
    const expected = buildDocx(buildManuscript(loaded, { sceneTitles: false, author: 'A. Writer', titleBlock: true }), { paper: 'a4', title: 'The Salt Road', author: 'A. Writer' });
    expect(file.bytes).toEqual(expected);
    expect(Object.keys(files(file.bytes))).toEqual([...DOCX_PARTS]);
  });

  it('notes on: open notes on scenes as comments, with replies; resolved, trashed and chapter notes left out', async () => {
    await salt();
    const file = (await makeWordFile(pid, { ...WHOLE, notes: true }))!;
    expect(Object.keys(files(file.bytes))).toEqual([...DOCX_PARTS, 'word/comments.xml']);
    const comments = part(file.bytes, 'word/comments.xml');
    expect(comments).toContain('Too sudden?');
    expect(comments).toContain('Ben, 8 Dec 2026: Agreed.');
    expect(comments).toContain('Whole scene note.');
    for (const absent of ['Resolved note.', 'Trashed note.', 'Chapter note.']) expect(comments).not.toContain(absent);
    expect(comments).toContain('w:author="Ann"');
    expect(comments).toContain('w:author="A. Writer"'); // a note without a name: the file's author
    const doc = part(file.bytes, 'word/document.xml');
    expect(doc).toContain('<w:commentRangeStart w:id="0"/>');
    expect(doc).not.toContain('Too sudden?');
    expect(file.words).toBe(9);
  });

  it('one chapter: only its scenes’ notes', async () => {
    const { ch2 } = await salt();
    const file = (await makeWordFile(pid, { ...WHOLE, what: ch2, notes: true }))!;
    expect(file.name).toBe('The Salt Road - Back.docx');
    const comments = part(file.bytes, 'word/comments.xml');
    expect(comments).toContain('Whole scene note.');
    expect(comments).not.toContain('Too sudden?');
  });

  it('notes on, but none that can go in: the same bytes as notes off', async () => {
    await addScene(store, pid, null, 'One', 'Hello there.');
    expect((await makeWordFile(pid, { ...WHOLE, notes: true }))!.bytes).toEqual((await makeWordFile(pid, WHOLE))!.bytes);
  });

  it('the cover and pictures as in the export; pictures not here are counted', async () => {
    const ch = await store.createFolder(pid, null, 'One', 'chapter');
    const cover = await store.addPicture(pid, { bytes: JPG, ext: 'jpg', width: 10, height: 10 }, 'Cover');
    await store.setCover(pid, cover.id);
    await addScene(store, pid, ch, 'Pic', `Text.\n\n![A gull](images/${cover.id}.jpg)\n\n![Away](images/abcdefghijkl.png)`);
    const file = (await makeWordFile(pid, WHOLE))!;
    expect(Object.keys(files(file.bytes))).toContain('word/media/image1.jpg');
    expect(file.leftOut).not.toBe('');
    const without = (await makeWordFile(pid, { ...WHOLE, cover: false }))!;
    expect(part(without.bytes, 'word/document.xml')).not.toContain('<w:vAlign w:val="center"/>');
    expect(part(file.bytes, 'word/document.xml')).toContain('<w:vAlign w:val="center"/>');
  });

  it('nothing to export: null; a part not in the book is refused', async () => {
    expect(await makeWordFile(pid, WHOLE)).toBeNull();
    await expect(makeWordFile(pid, { ...WHOLE, what: 'nosuchfolder' })).rejects.toThrow();
  });

  it('writes nothing and asks for no sync, notes on or off', async () => {
    await salt();
    const called = new Set<string>();
    for (const name of Object.getOwnPropertyNames(ProjectStore.prototype)) {
      const value = (store as unknown as Record<string, unknown>)[name];
      if (name === 'constructor' || typeof value !== 'function') continue;
      vi.spyOn(store as unknown as Record<string, (...a: unknown[]) => unknown>, name).mockImplementation(function (this: unknown, ...args: unknown[]) {
        called.add(name === 'tx' ? `tx:${String(args[0])}` : name);
        return (value as (...a: unknown[]) => unknown).apply(store, args);
      });
    }
    await makeWordFile(pid, WHOLE);
    await makeWordFile(pid, { ...WHOLE, notes: true });
    const writing = /^(set|write|save|update|add|create|delete|trash|mark|apply|restore|remove|clear|keep|mend|describe|withdraw|reset|record|resolve|adopt|reconcile|empty|rename|move|put)|^tx:rw$/i;
    expect([...called].filter((n) => writing.test(n))).toEqual([]);
    expect(called).toContain('listNoteFiles');
    expect(requestSync).not.toHaveBeenCalled();
  });
});

describe('lists, strike-through and underline (plan 2026-12-12-text-formatting, Task 5)', () => {
  it('the Word file (the export’s and every shared copy’s) holds real lists, struck and underlined runs', async () => {
    const ch = await store.createFolder(pid, null, 'Lists', 'chapter');
    await addScene(store, pid, ch, 'One', 'Intro.\n\n<!-- list -->\n\n1. one ~~two~~\n\n    - <u>three</u>\n\n2. four\n\nAfter.');
    const file = (await makeWordFile(pid, { ...WHOLE, cover: false }))!;
    expect(Object.keys(files(file.bytes))).toEqual([...DOCX_PARTS, 'word/numbering.xml']);
    const doc = part(file.bytes, 'word/document.xml');
    expect(doc).toContain('<w:numPr><w:ilvl w:val="1"/><w:numId w:val="1"/></w:numPr>');
    expect(doc).toContain('<w:rPr><w:strike/></w:rPr><w:t xml:space="preserve">two</w:t>');
    expect(doc).toContain('<w:rPr><w:u w:val="single"/></w:rPr><w:t xml:space="preserve">three</w:t>');
    // The marker line is no text; every word of the list is counted.
    expect(doc).not.toContain('list --');
    expect(file.words).toBe(6);
  });
});
