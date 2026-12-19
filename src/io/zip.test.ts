import { describe, it, expect, vi, afterEach } from 'vitest';
import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate';
import { ProjectStore } from '../store/projectStore';
import { InvalidProjectError, UnsupportedVersionError, createManifest, serializeManifest } from '../project/manifest';
import { serializeSceneFile } from '../project/sceneFile';
import { parseBibleFile, serializeBibleFile } from '../project/bibleFile';
import { exportZip, importZip, settingsInZip } from './zip';
import { isNotePath, isPicturePath, noteIdOf, notePath, splitBookPath } from '../project/paths';
import { parseNoteFile, serializeNoteFile } from '../notes/noteFile';
import { foldNotes } from '../notes/fold';
import { serializeShareRecord } from '../share/shareRecord';
import type { ShareRecord } from '../share/types';
import { boardFilePath, cardPlacingPath, cardTextPath } from '../project/paths';
import { parseCardFile, serializeCardFile } from '../world/cardFile';
import { newBoardFile, newPlacing, serializeWorldRecord } from '../world/records';
import type { Placing } from '../world/types';
import { columnPath, happeningPath, inPlotFolder, storylinePath } from '../project/paths';
import { newColumn, serializePlotRecord } from '../plot/records';

afterEach(() => vi.restoreAllMocks());

let n = 0;
async function fresh(): Promise<ProjectStore> {
  const store = new ProjectStore(`zip-${Date.now()}-${n++}`);
  await store.open();
  return store;
}

const ID_A = 'aaaaaaaaaaaa';
const ID_B = 'bbbbbbbbbbbb';
const ID_F = 'ffffffffffff';

function manifestText(over: Record<string, unknown> = {}): string {
  return serializeManifest({ ...createManifest('Imported', 'novel'), ...over } as never);
}

function sceneText(id: string, body = 'x'): string {
  return serializeSceneFile(
    { id, title: 't', synopsis: '', status: 'to-write', pov: '', place: '', wordTarget: null, updated: '', facts: [], factsEdited: [] },
    body,
  );
}

async function build(store: ProjectStore) {
  const m = await store.createProject('The Salt Road', 'novel');
  const folder = await store.createFolder(m.id, null, 'Part one', 'part');
  const s1 = await store.createScene(m.id, folder, 'One');
  const s2 = await store.createScene(m.id, null, 'Two');
  const s3 = await store.createScene(m.id, null, 'Gone');
  await store.writeScene(m.id, s1, 'First body.');
  await store.writeScene(m.id, s2, 'Second body: é — 😀 日本');
  await store.writeRawFile(m.id, `bible/${ID_B}.md`, sceneText(ID_B, 'Bible é — 😀 日本'));
  await store.trash(m.id, s3.id);
  return { id: m.id, s1, s2, s3 };
}

describe('zip export/import', () => {
  it('export then import gives an identical project under a new id', async () => {
    const store = await fresh();
    const { id, s2 } = await build(store);
    const id2 = await importZip(store, await exportZip(store, id));
    expect(id2).not.toBe(id);
    const norm = async (pid: string) =>
      (await store.listFiles(pid))
        .map((f) => (f.path === 'project.json' ? { ...f, text: f.text.replace(/"id": "[a-z0-9]{12}"/, '"id": "X"') } : f))
        .sort((a, b) => (a.path < b.path ? -1 : 1));
    expect(await norm(id2)).toEqual(await norm(id));
    expect(await store.listProjects()).toHaveLength(2);
    expect((await store.loadManifest(id2)).id).toBe(id2);
    expect(await store.sceneIndex(id2)).toHaveLength(2);
    expect((await store.readScene(id2, s2.id)).body).toBe('Second body: é — 😀 日本');
  });

  // Step 9, T1 (owner default G1): a novel's details are in project.json, so they travel in the zip.
  it('a book’s details are in the zip’s project.json and come back on import; a book without any has no key', async () => {
    const a = await fresh();
    const m = await a.createProject('The Salt Road', 'novel');
    expect(strFromU8(unzipSync(await exportZip(a, m.id))['project.json']!)).not.toContain('details');
    await a.setDetail(m.id, 'author', 'Mara Quill');
    await a.setDetail(m.id, 'copyright', '© 2026 Mara Quill.\nAll rights reserved.');
    const zip = await exportZip(a, m.id);
    expect(strFromU8(unzipSync(zip)['project.json']!)).toBe((await a.db.files.get([m.id, 'project.json']))!.text);
    const b = await fresh();
    const id = await importZip(b, zip);
    expect((await b.loadManifest(id)).details).toEqual({ author: 'Mara Quill', copyright: '© 2026 Mara Quill.\nAll rights reserved.' });
  });

  it('strips a single leading BOM from every imported text file', async () => {
    const store = await fresh();
    const bytes = zipSync({
      'project.json': strToU8('\uFEFF' + manifestText({ binder: [{ id: ID_A, type: 'scene' }] })),
      [`manuscript/${ID_A}.md`]: strToU8('\uFEFF' + sceneText(ID_A, 'bom é')),
    });
    const id = await importZip(store, bytes);
    const files = await store.listFiles(id);
    expect(files.every((f) => !f.text.startsWith('\uFEFF'))).toBe(true);
    const s = await store.readScene(id, ID_A);
    expect(s.meta.title).toBe('t');
    expect(s.body).toBe('bom é');
  });

  it('reports invalid UTF-8 in a scene file as InvalidProjectError and creates nothing', async () => {
    const store = await fresh();
    const bytes = zipSync({
      'project.json': strToU8(manifestText()),
      [`manuscript/${ID_A}.md`]: new Uint8Array([0x2d, 0x2d, 0x2d, 0xff, 0xfe, 0xc0]),
    });
    await expect(importZip(store, bytes)).rejects.toBeInstanceOf(InvalidProjectError);
    expect(await store.listProjects()).toHaveLength(0);
  });

  it('zip has project.json first and one file per scene, without bookkeeping', async () => {
    const store = await fresh();
    const { id, s1, s2, s3 } = await build(store);
    const files = unzipSync(await exportZip(store, id));
    expect(Object.keys(files)[0]).toBe('project.json');
    expect(Object.keys(files).sort()).toEqual(
      ['project.json', `bible/${ID_B}.md`, `manuscript/${s1.id}.md`, `manuscript/${s2.id}.md`, `trash/${s3.id}.md`].sort(),
    );
    expect(strFromU8(files[`manuscript/${s1.id}.md`])).toContain('First body.');
    expect(strFromU8(files['project.json'])).not.toContain('localRev');
  });

  it('rejects a zip without project.json and creates nothing', async () => {
    const store = await fresh();
    await expect(importZip(store, zipSync({ 'notes.txt': strToU8('hi') }))).rejects.toBeInstanceOf(InvalidProjectError);
    expect(await store.listProjects()).toHaveLength(0);
  });

  it('rejects formatVersion 2 and creates nothing', async () => {
    const store = await fresh();
    const bytes = zipSync({ 'project.json': strToU8(JSON.stringify({ ...JSON.parse(manifestText()), formatVersion: 2 })) });
    await expect(importZip(store, bytes)).rejects.toBeInstanceOf(UnsupportedVersionError);
    expect(await store.listProjects()).toHaveLength(0);
  });

  it('rejects bytes that are not a zip', async () => {
    const store = await fresh();
    await expect(importZip(store, strToU8('definitely not a zip file'))).rejects.toBeInstanceOf(InvalidProjectError);
    expect(await store.listProjects()).toHaveLength(0);
  });

  it('ignores entries with .. , absolute paths, backslashes and OS junk', async () => {
    const store = await fresh();
    const bytes = zipSync({
      'project.json': strToU8(manifestText()),
      [`../manuscript/${ID_A}.md`]: strToU8(sceneText(ID_A)),
      [`/manuscript/${ID_A}.md`]: strToU8(sceneText(ID_A)),
      [`manuscript\\${ID_A}.md`]: strToU8(sceneText(ID_A)),
      [`manuscript/../manuscript/${ID_A}.md`]: strToU8(sceneText(ID_A)),
      [`__MACOSX/manuscript/${ID_A}.md`]: strToU8('junk'),
      'notes.txt': strToU8('hi'),
      [`manuscript/${ID_B}.md`]: strToU8(sceneText(ID_B)),
    });
    const id = await importZip(store, bytes);
    expect((await store.listFiles(id)).map((f) => f.path).sort()).toEqual([`manuscript/${ID_B}.md`, 'project.json']);
  });

  it('ignores story bible entries with .. , absolute paths, backslashes, other names or folders', async () => {
    const store = await fresh();
    const entry = (id: string) => serializeBibleFile({ id, title: 'Mara', type: 'character', aliases: [], updated: '' }, 'Words.');
    const bytes = zipSync({
      'project.json': strToU8(manifestText()),
      [`../bible/${ID_A}.md`]: strToU8(entry(ID_A)),
      [`/bible/${ID_A}.md`]: strToU8(entry(ID_A)),
      [`bible\\${ID_A}.md`]: strToU8(entry(ID_A)),
      [`bible/../bible/${ID_A}.md`]: strToU8(entry(ID_A)),
      [`bible/sub/${ID_A}.md`]: strToU8(entry(ID_A)),
      [`bible/${ID_A}.txt`]: strToU8(entry(ID_A)),
      [`bible/Mara.md`]: strToU8(entry(ID_A)),
      [`__MACOSX/bible/${ID_A}.md`]: strToU8('junk'),
      [`bible/${ID_B}.md`]: strToU8(entry(ID_B)),
    });
    const id = await importZip(store, bytes);
    expect((await store.listFiles(id)).map((f) => f.path).sort()).toEqual([`bible/${ID_B}.md`, 'project.json']);
  });

  it('refuses a zip with the same id as a scene and as a story bible entry, writing nothing', async () => {
    const store = await fresh();
    const entry = serializeBibleFile({ id: ID_A, title: 'Mara', type: 'character', aliases: [], updated: '' }, 'Words.');
    const cases: Record<string, Uint8Array>[] = [
      { [`manuscript/${ID_A}.md`]: strToU8(sceneText(ID_A)), [`bible/${ID_A}.md`]: strToU8(entry) },
      // A scene in the binder with no file is written empty on import: the same clash.
      { [`bible/${ID_A}.md`]: strToU8(entry) },
    ];
    for (const files of cases) {
      const bytes = zipSync({ 'project.json': strToU8(manifestText({ binder: [{ id: ID_A, type: 'scene' }] })), ...files });
      await expect(importZip(store, bytes)).rejects.toBeInstanceOf(InvalidProjectError);
    }
    expect(await store.listProjects()).toHaveLength(0);
  });

  it('accepts a project wrapped in one top-level directory', async () => {
    const store = await fresh();
    const bytes = zipSync({
      'My Book/project.json': strToU8(manifestText({ binder: [{ id: ID_A, type: 'scene' }] })),
      [`My Book/manuscript/${ID_A}.md`]: strToU8(sceneText(ID_A, 'hello')),
      '__MACOSX/My Book/._project.json': strToU8('junk'),
    });
    const id = await importZip(store, bytes);
    expect((await store.readScene(id, ID_A)).body).toBe('hello');
  });

  it('gives a binder scene with no file an empty scene file', async () => {
    const store = await fresh();
    const bytes = zipSync({ 'project.json': strToU8(manifestText({ binder: [{ id: ID_A, type: 'scene' }] })) });
    const id = await importZip(store, bytes);
    const s = await store.readScene(id, ID_A);
    expect(s.meta).toMatchObject({ id: ID_A, status: 'to-write' });
    expect(s.body).toBe('');
  });

  it('imports unreferenced manuscript files as-is', async () => {
    const store = await fresh();
    const bytes = zipSync({
      'project.json': strToU8(manifestText()),
      [`manuscript/${ID_B}.md`]: strToU8(sceneText(ID_B, 'orphan')),
    });
    const id = await importZip(store, bytes);
    expect((await store.readScene(id, ID_B)).body).toBe('orphan');
  });

  it('the file name wins when the front-matter id disagrees', async () => {
    const store = await fresh();
    const bytes = zipSync({
      'project.json': strToU8(manifestText({ binder: [{ id: ID_A, type: 'scene' }] })),
      [`manuscript/${ID_A}.md`]: strToU8(sceneText(ID_B, 'body')),
    });
    const id = await importZip(store, bytes);
    const s = await store.readScene(id, ID_A);
    expect(s.meta.id).toBe(ID_A);
    expect(s.body).toBe('body');
  });

  it('export then import keeps story bible entries, their types and aliases, and entries in the trash', async () => {
    const store = await fresh();
    const m = await store.createProject('Bible Book', 'novel');
    const mara = await store.createBibleEntry(m.id, 'character', 'Mara');
    await store.writeBibleEntry(m.id, { ...mara, aliases: ['Mar', 'The Ferrywoman'] }, 'Keeps the lighthouse.');
    const quay = await store.createBibleEntry(m.id, 'place', 'The Quay');
    await store.writeBibleEntry(m.id, quay, 'Wet stones.');
    const tides = await store.createBibleEntry(m.id, 'research', 'Tides');
    await store.writeBibleEntry(m.id, tides, 'Twice a day.');
    await store.trashBibleEntry(m.id, tides.id);
    const id2 = await importZip(store, await exportZip(store, m.id));
    expect((await store.bibleIndex(id2)).map((e) => [e.id, e.title, e.type, e.aliases])).toEqual([
      [mara.id, 'Mara', 'character', ['Mar', 'The Ferrywoman']],
      [quay.id, 'The Quay', 'place', []],
    ]);
    expect((await store.readBibleEntry(id2, mara.id)).body).toBe('Keeps the lighthouse.');
    const trashed = (await store.listFiles(id2)).find((f) => f.path === `trash/${tides.id}.md`)!;
    expect(parseBibleFile(trashed.text)).toMatchObject({ meta: { title: 'Tides', type: 'research' }, body: 'Twice a day.' });
    expect((await store.loadManifest(id2)).binder).toEqual([]);
    expect(await store.sceneIndex(id2)).toEqual([]);
  });

  it('an entry whose front-matter id disagrees with its file name is imported as an entry, not a scene', async () => {
    const store = await fresh();
    const entry = (id: string, body: string) =>
      serializeBibleFile({ id, title: 'Mara', type: 'character', aliases: ['Mar'], updated: '' }, body);
    const bytes = zipSync({
      'project.json': strToU8(manifestText()),
      [`bible/${ID_A}.md`]: strToU8(entry(ID_B, 'Entry words.')),
      [`trash/${ID_F}.md`]: strToU8(entry(ID_B, 'Trashed words.')),
    });
    const id = await importZip(store, bytes);
    for (const [path, body] of [[`bible/${ID_A}.md`, 'Entry words.'], [`trash/${ID_F}.md`, 'Trashed words.']] as const) {
      const text = (await store.listFiles(id)).find((f) => f.path === path)!.text;
      expect(text).not.toMatch(/^status:/m);
      expect(parseBibleFile(text)).toEqual({
        meta: { id: path.slice(path.indexOf('/') + 1, -3), title: 'Mara', type: 'character', aliases: ['Mar'], updated: '' },
        body,
      });
    }
  });

  it.each([
    ['bad scene id', [{ id: 'short', type: 'scene' }]],
    ['uppercase id', [{ id: 'AAAAAAAAAAAA', type: 'scene' }]],
    ['unknown type', [{ id: ID_A, type: 'chapter' }]],
    ['folder without title', [{ id: ID_F, type: 'folder', children: [] }]],
    ['folder without children', [{ id: ID_F, type: 'folder', title: 'F' }]],
    ['non-object node', ['nope']],
    ['duplicate ids', [{ id: ID_A, type: 'scene' }, { id: ID_F, type: 'folder', title: 'F', children: [{ id: ID_A, type: 'scene' }] }]],
    ['bad nested node', [{ id: ID_F, type: 'folder', title: 'F', children: [{ id: 'x', type: 'scene' }] }]],
  ])('rejects an invalid binder (%s) and creates nothing', async (_label, binder) => {
    const store = await fresh();
    const bytes = zipSync({ 'project.json': strToU8(manifestText({ binder })) });
    await expect(importZip(store, bytes)).rejects.toBeInstanceOf(InvalidProjectError);
    expect(await store.listProjects()).toHaveLength(0);
  });

  it('rolls back completely when a write fails midway', async () => {
    const store = await fresh();
    const bytes = zipSync({
      'project.json': strToU8(manifestText()),
      [`manuscript/${ID_A}.md`]: strToU8(sceneText(ID_A)),
      [`manuscript/${ID_B}.md`]: strToU8(sceneText(ID_B)),
    });
    const real = store.writeRawFile.bind(store);
    let calls = 0;
    vi.spyOn(store, 'writeRawFile').mockImplementation(async (...args) => {
      if (++calls === 2) throw new Error('disk full');
      return real(...args);
    });
    await expect(importZip(store, bytes)).rejects.toThrow('disk full');
    expect(await store.listProjects()).toHaveLength(0);
    expect(await store.db.files.count()).toBe(0);
  });

  it('rejects a zip with too many entries', async () => {
    const store = await fresh();
    const entries: Record<string, Uint8Array> = { 'project.json': strToU8(manifestText()) };
    for (let i = 0; i < 20_000; i++) entries[`junk/${i}.txt`] = new Uint8Array(0);
    await expect(importZip(store, zipSync(entries))).rejects.toBeInstanceOf(InvalidProjectError);
    expect(await store.listProjects()).toHaveLength(0);
  });

  it('rejects a zip whose contents exceed 200 MB uncompressed', async () => {
    const store = await fresh();
    const bytes = zipSync({
      'project.json': strToU8(manifestText()),
      'big.bin': new Uint8Array(201 * 1024 * 1024),
    });
    await expect(importZip(store, bytes)).rejects.toBeInstanceOf(InvalidProjectError);
    expect(await store.listProjects()).toHaveLength(0);
  });
});

describe('settings in the zip', () => {
  const settings = JSON.stringify({ version: 1, assistant: { fix: 'on', continue: 'on', notes: 'on' }, updated: '2026-11-01T10:00:00.000Z' });

  it('export adds settings.json when given, and nothing else beside the book', async () => {
    const store = await fresh();
    const { id } = await build(store);
    const files = unzipSync(await exportZip(store, id, settings));
    expect(strFromU8(files['settings.json'])).toBe(settings);
    expect(Object.keys(files).filter((k) => !/^(project\.json|manuscript\/|bible\/|trash\/)/.test(k))).toEqual(['settings.json']);
    expect(unzipSync(await exportZip(store, id))['settings.json']).toBeUndefined();
  });

  it('settingsInZip returns settings.json separately; importing the book ignores it', async () => {
    const store = await fresh();
    const { id } = await build(store);
    const bytes = await exportZip(store, id, settings);
    expect(settingsInZip(bytes)).toBe(settings);
    expect(settingsInZip(await exportZip(store, id))).toBeNull();
    const id2 = await importZip(store, bytes);
    expect((await store.listFiles(id2)).map((f) => f.path)).not.toContain('settings.json');
  });

  it('finds settings.json inside a wrapping folder, as the book files are', async () => {
    const store = await fresh();
    const { id } = await build(store);
    const files = unzipSync(await exportZip(store, id, settings));
    const wrapped = Object.fromEntries(Object.entries(files).map(([k, v]) => [`The Salt Road/${k}`, v]));
    expect(settingsInZip(zipSync(wrapped))).toBe(settings);
  });

  it('settingsInZip refuses what is not a zip', () => {
    expect(() => settingsInZip(strToU8('not a zip'))).toThrow(InvalidProjectError);
  });
});

describe('note files in the zip (step 5b)', () => {
  const N1 = 'n1aaaaaaaaaa';
  const N2 = 'n2aaaaaaaaaa';
  const note = (id: string, text: string) =>
    serializeNoteFile({ id, kind: 'note', note: id, target: null, on: '', source: 'writer', at: '2026-12-06T14:32:00.000Z', text });

  it('export holds notes/<id>.md; import brings each back byte for byte, without touching the scene index', async () => {
    const store = await fresh();
    const { id } = await build(store);
    const texts = { [N1]: note(N1, 'Is this the same night? “é” 😀\r\nCRLF'), [N2]: '---\nnot: a note\n---\nunreadable, kept as it is\n' };
    for (const [nid, text] of Object.entries(texts)) await store.writeRawFile(id, notePath(nid), text);
    const files = unzipSync(await exportZip(store, id));
    for (const [nid, text] of Object.entries(texts)) expect(strFromU8(files[notePath(nid)]!)).toBe(text);
    const id2 = await importZip(store, await exportZip(store, id));
    const imported = new Map((await store.listFiles(id2)).map((f) => [f.path, f.text]));
    for (const [nid, text] of Object.entries(texts)) expect(imported.get(notePath(nid))).toBe(text);
    expect((await store.sceneIndex(id2)).map((s) => s.id).sort()).toEqual((await store.sceneIndex(id)).map((s) => s.id).sort());
  });

  it('skips a notes/ entry with a bad id, another extension or a sub-folder', async () => {
    const store = await fresh();
    const bytes = zipSync({
      'project.json': strToU8(manifestText()),
      'notes/BAD.md': strToU8(note('BAD', 'x')),
      'notes/short.md': strToU8(note('short', 'x')),
      [`notes/${N1}.txt`]: strToU8('x'),
      [`notes/${N1}.fountain`]: strToU8('x'),
      [`notes/a/${N1}.md`]: strToU8(note(N1, 'x')),
      [`notes/.${N1}.md`]: strToU8('x'),
      [`notes/${N2}.md`]: strToU8(note(N2, 'kept')),
    });
    const id = await importZip(store, bytes);
    expect((await store.listFiles(id)).map((f) => f.path).sort()).toEqual([notePath(N2), 'project.json']);
  });

  it('a zip holding only notes and project.json imports, also inside a wrapping folder', async () => {
    const store = await fresh();
    for (const prefix of ['', 'The Salt Road/']) {
      const bytes = zipSync({ [`${prefix}project.json`]: strToU8(manifestText()), [`${prefix}${notePath(N1)}`]: strToU8(note(N1, 'Loose')) });
      const id = await importZip(store, bytes);
      expect(await store.listFiles(id)).toEqual(expect.arrayContaining([{ path: notePath(N1), text: note(N1, 'Loose') }]));
      expect((await store.listFiles(id)).map((f) => f.path).sort()).toEqual([notePath(N1), 'project.json']);
    }
  });

  // Step 11, preflight section E (point 5): a note deleted for good, and backups.
  it('a zip made after a note was deleted for good holds the marker and not the note; imported, the note is in no list', async () => {
    const store = await fresh();
    const { id } = await build(store);
    await store.writeRawFile(id, notePath(N1), note(N1, 'Deleted for good later.'));
    await store.writeRawFile(id, notePath(N2), note(N2, 'Kept.'));
    const T3 = 't3cccccccccc';
    await store.writeRawFile(id, notePath(T3), serializeNoteFile({ id: T3, kind: 'trash', note: N1, source: 'writer', at: '2026-12-06T14:33:00.000Z', text: '' }));
    await store.deleteNoteForGood(id, N1);
    const files = unzipSync(await exportZip(store, id));
    const inZip = Object.keys(files).filter(isNotePath);
    expect(inZip).toHaveLength(2);
    expect(inZip).toContain(notePath(N2));
    const marker = strFromU8(files[inZip.find((p) => p !== notePath(N2))!]!);
    expect(marker).toContain('forGood: true');
    expect(Object.values(files).map((f) => strFromU8(f)).join('\n')).not.toContain('Deleted for good later.');
    const copy = await importZip(store, await exportZip(store, id));
    const events = (await store.listNoteFiles(copy)).flatMap((f) => parseNoteFile(f.path, f.text) ?? []);
    expect(foldNotes(events).map((x) => x.text)).toEqual(['Kept.']);
  });

  it('a zip that holds both a marker and the files it names (made on a device that had not finished) imports as it is; the note is in no list', async () => {
    const store = await fresh();
    const T3 = 't3cccccccccc';
    const M4 = 'm4dddddddddd';
    const marker = serializeNoteFile({ id: M4, kind: 'trash', note: N1, source: 'writer', at: '2026-12-06T14:34:00.000Z', text: '', extra: { forGood: true, gone: [N1, T3] } });
    const bytes = zipSync({
      'project.json': strToU8(manifestText()),
      [notePath(N1)]: strToU8(note(N1, 'Deleted for good.')),
      [notePath(T3)]: strToU8(serializeNoteFile({ id: T3, kind: 'trash', note: N1, source: 'writer', at: '2026-12-06T14:33:00.000Z', text: '' })),
      [notePath(M4)]: strToU8(marker),
      [notePath(N2)]: strToU8(note(N2, 'Kept.')),
    });
    const id = await importZip(store, bytes);
    // A note file is never rewritten or dropped by an import: the marker decides what is shown, and
    // the first sync pass removes what it names (src/sync/notesForGoodSync.test.ts).
    expect((await store.listNoteFiles(id)).map((f) => f.path).sort()).toEqual([notePath(M4), notePath(N1), notePath(N2), notePath(T3)].sort());
    expect((await store.listNoteFiles(id)).find((f) => f.path === notePath(M4))!.text).toBe(marker);
    const events = (await store.listNoteFiles(id)).flatMap((f) => parseNoteFile(f.path, f.text) ?? []);
    expect(foldNotes(events).map((x) => x.text)).toEqual(['Kept.']);
  });

  it('a zip made before the deletion still holds the note: imported, it is a book of its own with the note in it', async () => {
    const store = await fresh();
    const { id } = await build(store);
    await store.writeRawFile(id, notePath(N1), note(N1, 'In the backup.'));
    const T3 = 't3cccccccccc';
    await store.writeRawFile(id, notePath(T3), serializeNoteFile({ id: T3, kind: 'trash', note: N1, source: 'writer', at: '2026-12-06T14:33:00.000Z', text: '' }));
    const older = await exportZip(store, id);
    await store.deleteNoteForGood(id, N1);
    const copy = await importZip(store, older);
    expect(copy).not.toBe(id);
    const fold = async (book: string) => foldNotes((await store.listNoteFiles(book)).flatMap((f) => parseNoteFile(f.path, f.text) ?? [])).map((x) => [x.text, x.trashed]);
    expect(await fold(copy)).toEqual([['In the backup.', true]]);
    // The book the note was deleted from is not touched by the import.
    expect(await fold(id)).toEqual([]);
  });

  it('a zip from before this step (no notes/) imports unchanged, with no note file', async () => {
    const store = await fresh();
    const { id } = await build(store);
    const bytes = await exportZip(store, id);
    expect(Object.keys(unzipSync(bytes)).some(isNotePath)).toBe(false);
    const id2 = await importZip(store, bytes);
    expect((await store.listFiles(id2)).map((f) => f.path).sort()).toEqual((await store.listFiles(id)).map((f) => f.path).sort());
  });
});

describe('pictures in the zip (step 7, preflight F24)', () => {
  const JPEG_HEAD = [0xff, 0xd8, 0xff, 0xe0];
  const PNG_HEAD = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  /** Bytes that do not compress away, so the zip shows whether they were stored as they are. */
  function picture(head: number[], size: number, seed: number): Uint8Array {
    const b = new Uint8Array(size);
    let x = seed;
    for (let i = 0; i < size; i++) b[i] = (x = (x * 1103515245 + 12345) % 2147483648) >> 16;
    b.set(head);
    return b;
  }
  const contains = (hay: Uint8Array, needle: Uint8Array) => Buffer.from(hay).indexOf(Buffer.from(needle)) >= 0;

  it('export holds images/ and trashed pictures byte for byte, stored uncompressed; import brings them back', async () => {
    const store = await fresh();
    const { id } = await build(store);
    const a = picture(JPEG_HEAD, 3000, 1);
    const b = picture(PNG_HEAD, 2000, 2);
    const pa = await store.addPicture(id, { bytes: a, ext: 'jpg', width: 3, height: 2 }, 'A heron');
    const pb = await store.addPicture(id, { bytes: b, ext: 'png', width: 1, height: 1 }, 'Gone');
    await store.trashPicture(id, pb.id);
    await store.setCover(id, pa.id);

    const zip = await exportZip(store, id, '{"s":1}');
    const files = unzipSync(zip);
    expect(Object.keys(files).filter((p) => p.startsWith('images/') || /\.(jpg|png)$/.test(p))).toEqual([`images/${pa.id}.jpg`, `trash/${pb.id}.png`]);
    expect([...files[`images/${pa.id}.jpg`]!]).toEqual([...a]);
    expect([...files[`trash/${pb.id}.png`]!]).toEqual([...b]);
    expect(contains(zip, a)).toBe(true);
    expect(contains(zip, b)).toBe(true);

    const id2 = await importZip(store, zip);
    const back = await store.readPicture(id2, pa.id);
    expect(back.picture).toEqual(pa);
    expect([...back.bytes]).toEqual([...a]);
    expect((await store.loadManifest(id2)).cover).toBe(pa.id);
    expect((await store.pictureFiles(id2)).map((f) => [f.path, [...f.bytes]])).toEqual([
      [`images/${pa.id}.jpg`, [...a]],
      [`trash/${pb.id}.png`, [...b]],
    ]);
    // Opened from a zip, the pictures are new to whatever storage the book is linked to.
    expect(await store.pictureDb.pictures.where('projectId').equals(id2).toArray()).toEqual([
      expect.objectContaining({ path: `images/${pa.id}.jpg`, dirty: true, remoteRev: null, size: 3000 }),
      expect.objectContaining({ path: `trash/${pb.id}.png`, dirty: true, remoteRev: null, size: 2000 }),
    ]);
  });

  it('a book without pictures zips to the same bytes as before pictures', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-07T10:00:00Z'), toFake: ['Date'] });
    try {
      const store = await fresh();
      const { id } = await build(store);
      // The export as the build before pictures made it (zip.ts at 7884cae).
      const before = async () => {
        const files = (await store.listFiles(id)).sort((x, y) =>
          x.path === 'project.json' ? -1 : y.path === 'project.json' ? 1 : x.path < y.path ? -1 : x.path > y.path ? 1 : 0,
        );
        const entries: Record<string, Uint8Array> = {};
        for (const { path, text } of files) entries[path] = strToU8(text);
        entries['settings.json'] = strToU8('{}');
        return zipSync(entries);
      };
      expect([...(await exportZip(store, id, '{}'))]).toEqual([...(await before())]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('import takes only picture files the app could have made; anything else is skipped without a word', async () => {
    const store = await fresh();
    const good = picture(JPEG_HEAD, 100, 3);
    const goodTrash = picture(PNG_HEAD, 100, 4);
    const listed = { id: 'notinzip0000', ext: 'jpg', description: 'Away', width: 1, height: 1, bytes: 9 };
    const bytes = zipSync({
      'project.json': strToU8(manifestText({ pictures: [listed] })),
      [`images/${ID_A}.jpg`]: good,
      [`trash/${ID_F}.png`]: goodTrash,
      'images/IMG_2041.jpg': good,
      [`images/${ID_B}.webp`]: good,
      [`images/${ID_B}.png`]: good, // JPEG bytes named .png
      [`images/${ID_F}.jpg`]: picture(PNG_HEAD, 100, 5), // PNG bytes named .jpg
      [`images/sub/${ID_B}.jpg`]: good,
      [`images/${ID_B}.JPG`]: good,
      [`trash/${ID_B}.gif`]: good,
      [`manuscript/${ID_B}.jpg`]: good,
      [`images/.${ID_B}.jpg`]: good,
      [`images/bigbigbigbig.jpg`]: picture(JPEG_HEAD, 4_000_001, 6),
    });
    const id = await importZip(store, bytes);
    expect((await store.pictureFiles(id)).map((f) => f.path)).toEqual([`images/${ID_A}.jpg`, `trash/${ID_F}.png`]);
    expect(await store.filePaths(id)).toEqual(['project.json']);
    // A list entry whose file is not in the zip stays (it shows a placeholder).
    expect(await store.listPictures(id)).toEqual([
      { picture: listed, here: false },
      { picture: { id: ID_A, ext: 'jpg', description: '', width: 0, height: 0, bytes: 100 }, here: true },
    ]);
  });

  it('pictures inside a wrapping folder are taken too', async () => {
    const store = await fresh();
    const good = picture(JPEG_HEAD, 100, 7);
    const id = await importZip(store, zipSync({ 'Book/project.json': strToU8(manifestText()), [`Book/images/${ID_A}.jpg`]: good }));
    expect((await store.pictureFiles(id)).map((f) => f.path)).toEqual([`images/${ID_A}.jpg`]);
  });

  it('a zip from before pictures opens as before: no picture, no pictures key', async () => {
    const store = await fresh();
    const id = await importZip(store, zipSync({ 'project.json': strToU8(manifestText()), [`manuscript/${ID_A}.md`]: strToU8(sceneText(ID_A)) }));
    expect(await store.pictureFiles(id)).toEqual([]);
    expect('pictures' in (await store.loadManifest(id))).toBe(false);
  });

  it('a build from before pictures takes no picture file from the zip: none is a book file or a note to it', async () => {
    // That build imports exactly project.json, settings.json, splitBookPath files and notes/<id>.md
    // (zip.ts at 7884cae); project.json's pictures and cover keys it keeps as they are.
    const store = await fresh();
    const { id } = await build(store);
    const pa = await store.addPicture(id, { bytes: picture(JPEG_HEAD, 100, 8), ext: 'jpg', width: 1, height: 1 }, 'd');
    await store.trashPicture(id, (await store.addPicture(id, { bytes: picture(PNG_HEAD, 100, 9), ext: 'png', width: 1, height: 1 }, 'e')).id);
    const names = Object.keys(unzipSync(await exportZip(store, id)));
    const pictures = names.filter((p) => isPicturePath(p));
    expect(pictures).toHaveLength(2);
    for (const p of pictures) {
      expect(splitBookPath(p)).toBeNull();
      expect(noteIdOf(p)).toBeNull();
    }
    expect(pa.id).toMatch(/^[a-z0-9]{12}$/);
  });

  it('rolls back the pictures too when a write fails midway', async () => {
    const store = await fresh();
    const bytes = zipSync({
      'project.json': strToU8(manifestText()),
      [`images/${ID_A}.jpg`]: picture(JPEG_HEAD, 100, 10),
      [`manuscript/${ID_B}.md`]: strToU8(sceneText(ID_B)),
    });
    vi.spyOn(store, 'writeRawFile').mockRejectedValue(new Error('disk full'));
    await expect(importZip(store, bytes)).rejects.toThrow('disk full');
    expect(await store.listProjects()).toHaveLength(0);
    expect(await store.pictureDb.pictures.count()).toBe(0);
    expect(await store.pictureDb.pictureBytes.count()).toBe(0);
  });
});

// Step 10, T2 (preflight F23, owner ruling G1): the word records, stats/<device id>.json, are in
// the backup zip and come back exactly as they were.
describe('word records in a zip', () => {
  const [DA, DB] = ['k3j4h5g6f7d8', 'zz9yy8xx7ww6'];
  const record = (device: string, added: number) => `{\n  "formatVersion": 1,\n  "device": "${device}",\n  "days": {\n    "2026-12-08": { "added": ${added}, "removed": 35 }\n  }\n}\n`;

  it('a book with no record zips exactly as before: no stats entry, and none is made by importing', async () => {
    const store = await fresh();
    const { id } = await build(store);
    const names = Object.keys(unzipSync(await exportZip(store, id)));
    expect(names.filter((p) => p.startsWith('stats'))).toEqual([]);
    const id2 = await importZip(store, await exportZip(store, id));
    expect((await store.filePaths(id2)).filter((p) => p.startsWith('stats'))).toEqual([]);
    expect(await store.readStats(id2)).toEqual({ files: [], unreadable: [] });
  });

  it('export holds every device’s stats/<id>.json; import brings each back byte for byte, readable or not, and the goals with them', async () => {
    const store = await fresh();
    const { id } = await build(store);
    await store.setGoals(id, { target: 80000, daily: 500 }, '2026-12-08');
    const texts = { [DA]: record(DA, 412), [DB]: '{ "formatVersion": 1, "device": "zz9yy8xx7ww6", "days": \r\n cut off “é”' };
    for (const [device, text] of Object.entries(texts)) await store.writeRawFile(id, `stats/${device}.json`, text);
    const files = unzipSync(await exportZip(store, id));
    for (const [device, text] of Object.entries(texts)) expect(strFromU8(files[`stats/${device}.json`]!)).toBe(text);
    const id2 = await importZip(store, await exportZip(store, id));
    const imported = new Map((await store.listFiles(id2)).map((f) => [f.path, f.text]));
    for (const [device, text] of Object.entries(texts)) expect(imported.get(`stats/${device}.json`)).toBe(text);
    const read = await store.readStats(id2);
    expect(read.files).toEqual([{ formatVersion: 1, device: DA, days: { '2026-12-08': { added: 412, removed: 35 } } }]);
    expect(read.unreadable).toEqual([`stats/${DB}.json`]);
    expect((await store.loadManifest(id2)).goals).toEqual({ target: 80000, daily: 500, dailySince: '2026-12-08' });
    expect((await store.sceneIndex(id2)).map((s) => s.id).sort()).toEqual((await store.sceneIndex(id)).map((s) => s.id).sort());
    // No version of a record is kept by an import.
    expect(await store.history.db.versions.filter((v) => v.path.startsWith('stats/')).count()).toBe(0);
  });

  it('skips anything else under stats/: another name, another extension, a sub-folder, a backup file', async () => {
    const store = await fresh();
    const bytes = zipSync({
      'project.json': strToU8(manifestText()),
      'stats/notes.txt': strToU8('mine'),
      'stats/.DS_Store': strToU8('x'),
      [`stats/${DA}.json~`]: strToU8(record(DA, 1)),
      [`stats/a/${DA}.json`]: strToU8(record(DA, 1)),
      'stats/SHORT.json': strToU8(record(DA, 1)),
      [`stats/${DA}.md`]: strToU8('x'),
      [`manuscript/${DA}.json`]: strToU8(record(DA, 1)),
      [`stats/${DB}.json`]: strToU8(record(DB, 7)),
    });
    const id = await importZip(store, bytes);
    expect((await store.listFiles(id)).map((f) => f.path).sort()).toEqual(['project.json', `stats/${DB}.json`]);
  });

  it('a record that is not text (not UTF-8) is left out; the book still imports', async () => {
    const store = await fresh();
    const bytes = zipSync({
      'project.json': strToU8(manifestText({ binder: [{ id: ID_A, type: 'scene' }] })),
      [`manuscript/${ID_A}.md`]: strToU8(sceneText(ID_A, 'The words.')),
      [`stats/${DA}.json`]: new Uint8Array([0xff, 0xfe, 0x00, 0x80]),
      [`stats/${DB}.json`]: strToU8(record(DB, 7)),
    });
    const id = await importZip(store, bytes);
    expect((await store.listFiles(id)).map((f) => f.path).sort()).toEqual([`manuscript/${ID_A}.md`, 'project.json', `stats/${DB}.json`]);
    expect((await store.readScene(id, ID_A)).body).toBe('The words.');
  });
});

// Step 11, T1 (preflight F13): the share records, shares/<id>.md, are in the zip because the zip
// holds everything; import takes only a record this app can read, at its own path.
describe('share records in a zip', () => {
  const S1 = 'k3j4h5g6f7d8';
  const S2 = 'zz9yy8xx7ww6';
  const share = (id: string, over: Partial<ShareRecord> = {}): ShareRecord => ({
    id,
    what: { kind: 'book' },
    title: 'The Crossing',
    where: 'gdocs',
    access: 'view',
    link: `https://docs.google.com/document/d/fake-doc-${id}/edit`,
    remoteId: `fake-doc-${id}`,
    permissionId: 'anyoneWithLink',
    fileName: 'The Crossing.docx',
    options: { sceneTitles: true, notes: false, paper: 'a4', cover: false },
    sharedAt: '2026-12-05T10:00:00.000Z',
    updatedAt: '2026-12-05T10:00:00.000Z',
    linkCreatedAt: '2026-12-05T10:00:00.000Z',
    accessChangedAt: '2026-12-05T10:00:00.000Z',
    stoppedAt: null,
    copyDeletedAt: null,
    removedAt: null,
    ...over,
  });

  it('a book that has shared nothing zips exactly as before: no shares entry, and none is made by importing', async () => {
    const store = await fresh();
    const { id } = await build(store);
    const names = Object.keys(unzipSync(await exportZip(store, id)));
    expect(names.filter((p) => p.startsWith('shares'))).toEqual([]);
    const id2 = await importZip(store, await exportZip(store, id));
    expect((await store.filePaths(id2)).filter((p) => p.startsWith('shares'))).toEqual([]);
    expect(await store.listShares(id2)).toEqual([]);
  });

  it('a zip from step 10 (scenes, notes, a word record; no shares/) imports unchanged', async () => {
    const store = await fresh();
    const stats = `{\n  "formatVersion": 1,\n  "device": "${S2}",\n  "days": {\n    "2026-12-07": { "added": 9, "removed": 2 }\n  }\n}\n`;
    const note = serializeNoteFile({ id: ID_B, kind: 'note', note: ID_B, target: null, on: '', source: 'writer', at: '2026-12-06T10:00:00.000Z', text: 'Check the tide.' });
    const entries = {
      'project.json': manifestText({ binder: [{ type: 'scene', id: ID_A }] }),
      [`manuscript/${ID_A}.md`]: sceneText(ID_A, 'The ferry left.'),
      [notePath(ID_B)]: note,
      [`stats/${S2}.json`]: stats,
    };
    const id = await importZip(store, zipSync(Object.fromEntries(Object.entries(entries).map(([k, v]) => [k, strToU8(v)]))));
    const files = new Map((await store.listFiles(id)).map((f) => [f.path, f.text]));
    expect([...files.keys()].sort()).toEqual(Object.keys(entries).sort());
    for (const [path, text] of Object.entries(entries)) if (path !== 'project.json') expect(files.get(path), path).toBe(text);
    expect(await store.listShares(id)).toEqual([]);
  });

  it('export holds every shares/<id>.md, links and all; import brings each back byte for byte, and keeps no version of one', async () => {
    const store = await fresh();
    const { id } = await build(store);
    // One as this build writes it, one with a key from a later build and other words under it.
    const texts: Record<string, string> = {
      [S1]: serializeShareRecord(share(S1)),
      [S2]: serializeShareRecord(share(S2, { where: 'onedrive', link: 'https://1drv.ms/w/s!FakeFakeFake', remoteId: 'FAKE1234!123', stoppedAt: '2026-12-06T09:00:00.000Z' })).replace('---\nShared', 'expires: never\n---\nA later build’s words. Shared'),
    };
    for (const [share, text] of Object.entries(texts)) await store.writeRawFile(id, `shares/${share}.md`, text);
    const files = unzipSync(await exportZip(store, id));
    for (const [share, text] of Object.entries(texts)) expect(strFromU8(files[`shares/${share}.md`]!)).toBe(text);
    const id2 = await importZip(store, await exportZip(store, id));
    const imported = new Map((await store.listFiles(id2)).map((f) => [f.path, f.text]));
    for (const [share, text] of Object.entries(texts)) expect(imported.get(`shares/${share}.md`)).toBe(text);
    const listed = await store.listShares(id2);
    expect(listed.map((r) => r.id).sort()).toEqual([S1, S2]);
    expect(listed.find((r) => r.id === S2)!.extra).toEqual({ expires: 'never' });
    expect(await store.history.db.versions.filter((v) => v.path.startsWith('shares/')).count()).toBe(0);
    expect(await store.listConflicts(id2)).toEqual([]);
  });

  it('skips anything under shares/ that is not a record this app can read at its own path; the book still imports', async () => {
    const store = await fresh();
    const good = serializeShareRecord(share(S2));
    const id = await importZip(
      store,
      zipSync({
        'project.json': strToU8(manifestText({ binder: [{ type: 'scene', id: ID_A }] })),
        [`manuscript/${ID_A}.md`]: strToU8(sceneText(ID_A)),
        'shares/notes.txt': strToU8('mine'),
        'shares/.DS_Store': strToU8('x'),
        'shares/readme.md': strToU8(good),
        [`shares/${S1}.md~`]: strToU8(good),
        [`shares/a/${S1}.md`]: strToU8(serializeShareRecord(share(S1))),
        [`shares/${S1}.fountain`]: strToU8(serializeShareRecord(share(S1))),
        // Not a record: plain words, a record of another id, bytes that are not text.
        [`shares/${S1}.md`]: strToU8('Just some words about sharing.'),
        [`shares/${ID_B}.md`]: strToU8(good),
        [`shares/${ID_F}.md`]: new Uint8Array([0xff, 0xfe, 0x00, 0x80]),
        [`shares/${S2}.md`]: strToU8(good),
      }),
    );
    expect((await store.listFiles(id)).map((f) => f.path).sort()).toEqual([`manuscript/${ID_A}.md`, 'project.json', `shares/${S2}.md`]);
    expect((await store.listShares(id)).map((r) => r.id)).toEqual([S2]);
  });

  it('a record with a link no place of its kind could have made is imported as it is, and read without the link', async () => {
    const store = await fresh();
    const crafted = serializeShareRecord(share(S1)).replace(/^link: .*$/m, 'link: "javascript:alert(1)"').replace(/^remoteId: .*$/m, 'remoteId: "../../other-file"');
    const id = await importZip(store, zipSync({ 'project.json': strToU8(manifestText()), [`shares/${S1}.md`]: strToU8(crafted) }));
    const [r] = await store.listShares(id);
    expect([r!.id, r!.link, r!.remoteId]).toEqual([S1, null, null]);
  });
});

describe('the world in a zip (Rule the World)', () => {
  const BD = 'b0ard0000001';
  const C1 = 'c1aaaaaaaaaa';
  const C2 = 'c2aaaaaaaaaa';
  const AT = new Date('2026-12-12T10:00:00.000Z');
  const card = (id: string, body: string, metaId = id) => serializeCardFile({ id: metaId, title: `Card ${id.slice(0, 2)}`, updated: AT.toISOString() }, body);
  const placing = (id: string, x: number, lines: Placing['lines'] = {}) =>
    serializeWorldRecord({ kind: 'placing', value: { ...newPlacing(id, BD, AT), place: { v: { x, y: 80 }, at: AT.toISOString() }, lines } });
  const board = () => serializeWorldRecord({ kind: 'board', value: newBoardFile(BD, 'Magic', 1, AT) });
  const worldOf = async (store: ProjectStore, id: string) =>
    new Map((await store.listFiles(id)).filter((f) => f.path.startsWith('world/')).map((f) => [f.path, f.text]));

  it('a book with a board, two cards and a line zips and imports to the same world files, byte for byte', async () => {
    const store = await fresh();
    const { id } = await build(store);
    const texts: Record<string, string> = {
      [boardFilePath(BD)]: board(),
      [cardTextPath(C1)]: card(C1, 'Salt on the window.'),
      [cardPlacingPath(C1)]: placing(C1, 80, { [C2]: { label: 'feeds', gone: false, at: AT.toISOString() } }),
      [cardTextPath(C2)]: card(C2, 'Pepper: é — 😀 日本'),
      // A later build's placing (formatVersion 2) is kept as it is too.
      [cardPlacingPath(C2)]: placing(C2, 380).replace('"formatVersion": 1', '"formatVersion": 2'),
    };
    for (const [path, text] of Object.entries(texts)) await store.writeRawFile(id, path, text);
    const files = unzipSync(await exportZip(store, id));
    for (const [path, text] of Object.entries(texts)) expect(strFromU8(files[path]!), path).toBe(text);
    const id2 = await importZip(store, await exportZip(store, id));
    expect(await worldOf(store, id2)).toEqual(new Map(Object.entries(texts)));
  });

  it('a card’s text whose front-matter id is not its file’s is rewritten with the file’s id; nothing else is', async () => {
    const store = await fresh();
    const id = await importZip(
      store,
      zipSync({ 'project.json': strToU8(manifestText()), [cardTextPath(C1)]: strToU8(card(C1, 'Salt.', C2)), [cardTextPath(C2)]: strToU8(card(C2, 'Pepper.')) }),
    );
    const world = await worldOf(store, id);
    expect(parseCardFile(world.get(cardTextPath(C1))!)).toMatchObject({ meta: { id: C1, title: 'Card c1' }, body: 'Salt.' });
    expect(world.get(cardTextPath(C2))).toBe(card(C2, 'Pepper.'));
  });

  it('a world/ entry that is none of the three kinds, or whose record does not read as itself, is skipped without a word', async () => {
    const store = await fresh();
    const id = await importZip(
      store,
      zipSync({
        'project.json': strToU8(manifestText()),
        'world/notes.txt': strToU8('mine'),
        'world/.DS_Store': strToU8('x'),
        'world/readme.md': strToU8(card(C1, 'x')),
        [`world/${C1}.md~`]: strToU8(card(C1, 'x')),
        [`world/a/${C1}.md`]: strToU8(card(C1, 'x')),
        [`world/${C1}.json`]: strToU8(placing(C1, 1)),
        [`world/${C1}.area.json`]: strToU8(placing(C1, 1)),
        // Records that do not read as themselves: another card's placing, not JSON, not text, a board at a placing's path.
        [cardPlacingPath(C1)]: strToU8(placing(C2, 1)),
        [cardPlacingPath(C2)]: strToU8('{ not json'),
        [boardFilePath(BD)]: new Uint8Array([0xff, 0xfe, 0x00, 0x80]),
        [cardPlacingPath(ID_A)]: strToU8(board()),
        [cardTextPath(C2)]: strToU8(card(C2, 'Pepper.')),
      }),
    );
    expect([...(await worldOf(store, id)).keys()]).toEqual([cardTextPath(C2)]);
  });

  it('a book with no world zips exactly as before (same entry list), and none is made by importing', async () => {
    const store = await fresh();
    const { id } = await build(store);
    const names = Object.keys(unzipSync(await exportZip(store, id)));
    expect(names).toEqual(['project.json', ...(await store.filePaths(id)).filter((p) => p !== 'project.json').sort()]);
    expect(names.filter((p) => p.startsWith('world'))).toEqual([]);
    const id2 = await importZip(store, await exportZip(store, id));
    expect((await store.filePaths(id2)).filter((p) => p.startsWith('world'))).toEqual([]);
  });
});

describe('the storyline board in a zip (Plotris storylines)', () => {
  const plotOf = async (store: ProjectStore, id: string) => new Map((await store.plotFiles(id)).map((f) => [f.path, f.text]));

  it('a book with a board zips and imports to the same plot files, byte for byte; a later build’s record too', async () => {
    const store = await fresh();
    const { id } = await build(store);
    const c = await store.addPlotColumn(id, { name: 'Opening' });
    const s = await store.addStoryline(id, { name: 'Mira' });
    const h = await store.addHappening(id, { columnId: c, storylineId: s, title: 'Leaves home', text: 'é — 😀 日本' });
    await store.removeHappening(id, await store.addHappening(id, { columnId: c, storylineId: s, title: 'Removed' }));
    await store.writeRawFile(id, columnPath('c0000000000z'), (await store.plotFiles(id)).find((f) => f.path === columnPath(c))!.text.replaceAll(c, 'c0000000000z').replace('"formatVersion": 1', '"formatVersion": 2'));
    const texts = await plotOf(store, id);
    expect(texts.size).toBe(5);
    const files = unzipSync(await exportZip(store, id));
    for (const [path, text] of texts) expect(strFromU8(files[path]!), path).toBe(text);
    const id2 = await importZip(store, await exportZip(store, id));
    expect(await plotOf(store, id2)).toEqual(texts);
    void h;
  });

  it('a plot/ entry that is not a record, or whose record does not read as itself, is skipped without a word', async () => {
    const store = await fresh();
    const good = serializePlotRecord({ kind: 'column', value: newColumn('c00000000001', 'Opening', 1, new Date('2026-12-19T10:00:00Z')) });
    const id = await importZip(
      store,
      zipSync({
        'project.json': strToU8(manifestText()),
        'plot/readme.md': strToU8('mine'),
        'plot/.DS_Store': strToU8('x'),
        'plot/c00000000001.json': strToU8(good),
        'plot/a/c00000000001.column.json': strToU8(good),
        [columnPath('c00000000002')]: strToU8(good),
        [storylinePath('c00000000001')]: strToU8(good),
        [happeningPath('h00000000001')]: strToU8('{ not json'),
        [happeningPath('h00000000002')]: new Uint8Array([0xff, 0xfe, 0x00, 0x80]),
        [columnPath('c00000000001')]: strToU8(good),
      }),
    );
    expect([...(await plotOf(store, id)).keys()]).toEqual([columnPath('c00000000001')]);
  });

  it('a book with no board zips exactly as before, and none is made by importing', async () => {
    const store = await fresh();
    const { id } = await build(store);
    const names = Object.keys(unzipSync(await exportZip(store, id)));
    expect(names.filter((p) => inPlotFolder(p))).toEqual([]);
    const id2 = await importZip(store, await exportZip(store, id));
    expect(await store.plotFiles(id2)).toEqual([]);
  });
});
