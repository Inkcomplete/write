// Zip export and import of a screenplay (preflight F13): .fountain scenes and trash copies travel
// both ways byte for byte, their ids are repaired as a novel's are, and an empty scene file made
// for a binder scene is of the book's kind, never a .md twin of a .fountain scene.
import { describe, expect, it } from 'vitest';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { ProjectStore } from '../store/projectStore';
import { UnsupportedVersionError, createManifest, serializeManifest } from '../project/manifest';
import { parseSceneFile, serializeSceneFile } from '../project/sceneFile';
import { exportZip, importZip } from './zip';

let n = 0;
async function fresh(): Promise<ProjectStore> {
  const store = new ProjectStore(`zip-script-${Date.now()}-${n++}`);
  await store.open();
  return store;
}

const ID_A = 'aaaaaaaaaaaa';
const ID_B = 'bbbbbbbbbbbb';
const SCRIPT = 'INT. HARBOUR OFFICE - NIGHT\n\nMARA\n(quietly)\nThe boats are late.\n\n> CUT TO:\n';

const manifestText = (kind: 'novel' | 'screenplay', over: Record<string, unknown> = {}) =>
  serializeManifest({ ...createManifest('Imported', kind), ...over } as never);

const sceneText = (id: string, body: string) =>
  serializeSceneFile(
    { id, title: 't', synopsis: '', status: 'to-write', pov: '', place: '', wordTarget: null, updated: '', facts: [], factsEdited: [] },
    body,
  );

const sorted = async (store: ProjectStore, id: string) =>
  (await store.listFiles(id))
    .map((f) => (f.path === 'project.json' ? { ...f, text: f.text.replace(/"id": "[a-z0-9]{12}"/, '"id": "X"') } : f))
    .sort((a, b) => (a.path < b.path ? -1 : 1));

describe('zip export and import: a screenplay', () => {
  it('export then import gives an identical screenplay, format 2, .fountain scenes and trash kept byte for byte', async () => {
    const store = await fresh();
    const m = await store.createProject('Harbour Lights', 'screenplay');
    const s1 = await store.createScene(m.id, null, 'Dock');
    const s2 = await store.createScene(m.id, null, 'Gone');
    await store.writeScene(m.id, s1, SCRIPT);
    await store.writeScene(m.id, s2, 'EXT. PIER - DAY\n');
    await store.trash(m.id, s2.id);
    const bytes = await exportZip(store, m.id);
    expect(Object.keys(unzipSync(bytes)).sort()).toEqual([`manuscript/${s1.id}.fountain`, 'project.json', `trash/${s2.id}.fountain`]);
    const id2 = await importZip(store, bytes);
    expect(await sorted(store, id2)).toEqual(await sorted(store, m.id));
    expect(await store.loadManifest(id2)).toMatchObject({ kind: 'screenplay', formatVersion: 2 });
    expect(await store.readScene(id2, s1.id)).toMatchObject({ body: SCRIPT, ext: 'fountain' });
  });

  it('the file name wins over the front-matter id for a .fountain scene and a .fountain trash copy', async () => {
    const store = await fresh();
    const bytes = zipSync({
      'project.json': strToU8(manifestText('screenplay', { binder: [{ id: ID_A, type: 'scene' }] })),
      [`manuscript/${ID_A}.fountain`]: strToU8(sceneText('wrongwrong01', SCRIPT)),
      [`trash/${ID_B}.fountain`]: strToU8(sceneText('wrongwrong02', 'Trashed.\n')),
    });
    const id = await importZip(store, bytes);
    expect(await store.readScene(id, ID_A)).toMatchObject({ meta: { id: ID_A }, body: SCRIPT, ext: 'fountain' });
    const trash = (await store.listFiles(id)).find((f) => f.path === `trash/${ID_B}.fountain`)!;
    expect(parseSceneFile(trash.text)).toMatchObject({ meta: { id: ID_B }, body: 'Trashed.\n' });
  });

  it('a binder scene with no file gets an empty .fountain scene in a screenplay, an empty .md scene in a novel', async () => {
    const store = await fresh();
    for (const [kind, ext] of [['screenplay', 'fountain'], ['novel', 'md']] as const) {
      const id = await importZip(store, zipSync({ 'project.json': strToU8(manifestText(kind, { binder: [{ id: ID_A, type: 'scene' }] })) }));
      expect((await store.filePaths(id)).sort()).toEqual([`manuscript/${ID_A}.${ext}`, 'project.json']);
      expect(await store.readScene(id, ID_A)).toMatchObject({ body: '', ext });
    }
  });

  it('a binder scene with a file of the other kind gets no empty twin', async () => {
    const store = await fresh();
    for (const [kind, other] of [['screenplay', 'md'], ['novel', 'fountain']] as const) {
      const id = await importZip(
        store,
        zipSync({
          'project.json': strToU8(manifestText(kind, { binder: [{ id: ID_A, type: 'scene' }] })),
          [`manuscript/${ID_A}.${other}`]: strToU8(sceneText(ID_A, 'Words.\n')),
        }),
      );
      expect((await store.filePaths(id)).sort()).toEqual([`manuscript/${ID_A}.${other}`, 'project.json']);
      expect((await store.readScene(id, ID_A)).body).toBe('Words.\n');
    }
  });

  it('a zip holding both x.md and x.fountain imports both, untouched; the store uses the book’s kind', async () => {
    const store = await fresh();
    const id = await importZip(
      store,
      zipSync({
        'project.json': strToU8(manifestText('screenplay', { binder: [{ id: ID_A, type: 'scene' }] })),
        [`manuscript/${ID_A}.md`]: strToU8(sceneText(ID_A, 'Markdown.\n')),
        [`manuscript/${ID_A}.fountain`]: strToU8(sceneText(ID_A, SCRIPT)),
      }),
    );
    expect((await store.filePaths(id)).sort()).toEqual([`manuscript/${ID_A}.fountain`, `manuscript/${ID_A}.md`, 'project.json']);
    expect(await store.readScene(id, ID_A)).toMatchObject({ body: SCRIPT, ext: 'fountain' });
  });

  it('a .fountain scene with the same id as a story bible entry is refused, writing nothing', async () => {
    const store = await fresh();
    const bytes = zipSync({
      'project.json': strToU8(manifestText('screenplay')),
      [`manuscript/${ID_A}.fountain`]: strToU8(sceneText(ID_A, SCRIPT)),
      [`bible/${ID_A}.md`]: strToU8(sceneText(ID_A, 'Entry.')),
    });
    await expect(importZip(store, bytes)).rejects.toThrow('same id as a scene');
    expect(await store.listProjects()).toHaveLength(0);
  });

  it('a stray .fountain without front matter in a novel’s zip is kept as it is (review 1A-M6)', async () => {
    const store = await fresh();
    const odd = 'INT. NOWHERE - DAY\n\nNo front matter here.\n';
    const id = await importZip(store, zipSync({ 'project.json': strToU8(manifestText('novel')), [`manuscript/${ID_B}.fountain`]: strToU8(odd) }));
    expect((await store.listFiles(id)).find((f) => f.path === `manuscript/${ID_B}.fountain`)!.text).toBe(odd);
  });

  it('a Fountain file in bible/ is kept as it is (the app never writes one)', async () => {
    const store = await fresh();
    const odd = 'No front matter here.\n';
    const id = await importZip(store, zipSync({ 'project.json': strToU8(manifestText('screenplay')), [`bible/${ID_B}.fountain`]: strToU8(odd) }));
    expect((await store.listFiles(id)).find((f) => f.path === `bible/${ID_B}.fountain`)!.text).toBe(odd);
  });

  it('a screenplay of a newer format (3) is refused and nothing is created', async () => {
    const store = await fresh();
    const bytes = zipSync({ 'project.json': strToU8(JSON.stringify({ ...JSON.parse(manifestText('screenplay')), formatVersion: 3 })) });
    await expect(importZip(store, bytes)).rejects.toBeInstanceOf(UnsupportedVersionError);
    expect(await store.listProjects()).toHaveLength(0);
  });
});
