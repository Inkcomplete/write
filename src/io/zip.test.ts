import { describe, it, expect, vi, afterEach } from 'vitest';
import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate';
import { ProjectStore } from '../store/projectStore';
import { InvalidProjectError, UnsupportedVersionError, createManifest, serializeManifest } from '../project/manifest';
import { serializeSceneFile } from '../project/sceneFile';
import { parseBibleFile, serializeBibleFile } from '../project/bibleFile';
import { exportZip, importZip, settingsInZip } from './zip';
import { isNotePath, notePath } from '../project/paths';
import { serializeNoteFile } from '../notes/noteFile';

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

  it('a zip from before this step (no notes/) imports unchanged, with no note file', async () => {
    const store = await fresh();
    const { id } = await build(store);
    const bytes = await exportZip(store, id);
    expect(Object.keys(unzipSync(bytes)).some(isNotePath)).toBe(false);
    const id2 = await importZip(store, bytes);
    expect((await store.listFiles(id2)).map((f) => f.path).sort()).toEqual((await store.listFiles(id)).map((f) => f.path).sort());
  });
});
