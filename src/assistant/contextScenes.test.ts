import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loadContextScenes } from './contextScenes';
import { ProjectStore } from '../store/projectStore';
import { serializeSceneFile } from '../project/sceneFile';
import type { Manifest, SceneMeta } from '../project/types';

let n = 0;
let store: ProjectStore;
let pid: string;
let ids: string[];

async function manifest(): Promise<Manifest> {
  return store.loadManifest(pid);
}

beforeEach(async () => {
  store = new ProjectStore(`context-scenes-${Date.now()}-${n++}`);
  await store.open();
  pid = (await store.createProject('P', 'novel')).id;
  ids = [];
  for (const title of ['One', 'Two', 'Three']) {
    const meta = await store.createScene(pid, null, title);
    await store.writeScene(pid, { ...meta, synopsis: `About ${title}`, facts: [`${title} fact`] }, `Body of ${title}`);
    ids.push(meta.id);
  }
});

async function current(): Promise<{ meta: SceneMeta; body: string }> {
  const s = await store.readScene(pid, ids[1]!);
  return { meta: { ...s.meta, title: 'Two (draft)' }, body: 'Unsaved draft text' };
}

describe('loadContextScenes', () => {
  it('reads every other scene in the manuscript without its text, and uses the draft for the scene being written', async () => {
    const scenes = await loadContextScenes(store, pid, await manifest(), await current());
    expect(scenes.map((s) => s.meta.id)).toEqual(ids);
    expect(scenes.map((s) => s.meta.synopsis)).toEqual(['About One', 'About Two', 'About Three']);
    expect(scenes[0]!.body).toBeUndefined();
    expect(scenes[2]!.body).toBeUndefined();
    expect(scenes[1]).toEqual(await current());
  });

  it('a scene written since the last request is read afresh', async () => {
    await loadContextScenes(store, pid, await manifest(), await current());
    const one = await store.readScene(pid, ids[0]!);
    await store.writeScene(pid, { ...one.meta, synopsis: 'Changed here' }, one.body);
    const second = await loadContextScenes(store, pid, await manifest(), await current());
    expect(second[0]!.meta.synopsis).toBe('Changed here');
  });

  it('a scene edited outside the app keeps its stamp, and its new synopsis and facts are still sent', async () => {
    await loadContextScenes(store, pid, await manifest(), await current());
    const three = await store.readScene(pid, ids[2]!);
    const path = `manuscript/${ids[2]}.md`;
    const synced = (await store.syncSnapshot(pid)).files.find((f) => f.path === path)!;
    await store.markPushed(pid, path, synced.localRev, 'r1', synced.text);
    // Same `updated`: edited by hand in the storage folder, then pulled.
    const remote = serializeSceneFile({ ...three.meta, synopsis: 'Edited by hand', facts: ['Hand fact'] }, three.body);
    const localRev = (await store.syncSnapshot(pid)).files.find((f) => f.path === path)!.localRev;
    expect(await store.applyPull(pid, path, remote, 'r2', localRev)).toBe(true);
    const after = await loadContextScenes(store, pid, await manifest(), await current());
    expect(after[2]!.meta).toMatchObject({ synopsis: 'Edited by hand', facts: ['Hand fact'], updated: three.meta.updated });
  });

  it('files without a stamp are each read as they are', async () => {
    for (const [i, id] of [ids[0]!, ids[2]!].entries()) {
      await store.writeRawFile(pid, `manuscript/${id}.md`, `---\ntitle: Raw ${i}\nsynopsis: First ${i}\n---\nText`);
    }
    await loadContextScenes(store, pid, await manifest(), await current());
    await store.writeRawFile(pid, `manuscript/${ids[2]}.md`, '---\ntitle: Raw 1\nsynopsis: Second\n---\nText');
    const after = await loadContextScenes(store, pid, await manifest(), await current());
    expect(after.map((s) => s.meta.synopsis)).toEqual(['First 0', 'About Two', 'Second']);
  });

  it('a scene changed on another device and pulled by sync is read afresh', async () => {
    await loadContextScenes(store, pid, await manifest(), await current());
    const three = await store.readScene(pid, ids[2]!);
    const path = `manuscript/${ids[2]}.md`;
    const synced = (await store.syncSnapshot(pid)).files.find((f) => f.path === path)!;
    await store.markPushed(pid, path, synced.localRev, 'r1', synced.text);
    const remote = serializeSceneFile({ ...three.meta, facts: ['Pulled fact'], updated: '2030-01-01T00:00:00.000Z' }, three.body);
    const localRev = (await store.syncSnapshot(pid)).files.find((f) => f.path === path)!.localRev;
    expect(await store.applyPull(pid, path, remote, 'r2', localRev)).toBe(true);
    const after = await loadContextScenes(store, pid, await manifest(), await current());
    expect(after[2]!.meta.facts).toEqual(['Pulled fact']);
  });

  it('unsaved changes to another scene are used before the stored copy', async () => {
    const one = await store.readScene(pid, ids[0]!);
    const unsaved = vi.fn((id: string) => (id === ids[0] ? { meta: { ...one.meta, synopsis: 'Typed a moment ago' }, body: one.body } : null));
    const scenes = await loadContextScenes(store, pid, await manifest(), await current(), { unsaved });
    expect(scenes[0]!.meta.synopsis).toBe('Typed a moment ago');
    expect(scenes[0]!.body).toBeUndefined();
    expect(scenes[2]!.meta.synopsis).toBe('About Three');
  });

  it('a trashed scene is not read', async () => {
    await store.trash(pid, ids[0]!);
    const [m, draft] = [await manifest(), await current()];
    const read = vi.spyOn(store, 'readScene');
    const scenes = await loadContextScenes(store, pid, m, draft);
    expect(scenes.map((s) => s.meta.id)).toEqual([ids[1], ids[2]]);
    expect(read.mock.calls.map((c) => c[1])).toEqual([ids[2]]);
  });

  it('with every text, for the whole book, each scene comes with its stored text', async () => {
    const scenes = await loadContextScenes(store, pid, await manifest(), await current(), { allText: true });
    expect(scenes.map((s) => s.body)).toEqual(['Body of One', 'Unsaved draft text', 'Body of Three']);
  });

  it('a scene in the binder whose file is missing is left out', async () => {
    const m = await manifest();
    const binder = [...m.binder, { id: 'missing12345', type: 'scene' as const }];
    const scenes = await loadContextScenes(store, pid, { ...m, binder }, await current());
    expect(scenes.map((s) => s.meta.id)).toEqual(ids);
  });
});

describe('loadContextScenes for the whole book', () => {
  it('with no scene open, reads every scene from the store, with its text when asked', async () => {
    const scenes = await loadContextScenes(store, pid, await manifest(), null, { allText: true });
    expect(scenes.map((s) => s.body)).toEqual(['Body of One', 'Body of Two', 'Body of Three']);
  });

  it('a note page is not read as manuscript, even when its text is wanted', async () => {
    const note = await store.createScene(pid, null, 'Plan', 'note');
    await store.writeScene(pid, note, 'Private plan text');
    for (const allText of [false, true]) {
      const scenes = await loadContextScenes(store, pid, await manifest(), await current(), { allText });
      expect(scenes.map((s) => s.meta.id)).toEqual(ids);
    }
    const unsaved = (id: string) => (id === note.id ? { meta: { ...note, page: 'note' as const }, body: 'x' } : null);
    expect((await loadContextScenes(store, pid, await manifest(), await current(), { unsaved })).map((s) => s.meta.id)).toEqual(ids);
  });
});
