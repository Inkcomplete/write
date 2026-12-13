import { describe, it, expect, vi, afterEach } from 'vitest';
import { ProjectStore } from '../store/projectStore';
import type { BinderNode } from '../project/types';
import { importChapters } from './importIntoProject';

afterEach(() => vi.restoreAllMocks());

let n = 0;
async function fresh(): Promise<ProjectStore> {
  const store = new ProjectStore(`import-${Date.now()}-${n++}`);
  await store.open();
  return store;
}

const chapters = [
  { title: 'One', scenes: [{ title: 'Dawn', body: 'Alpha beta.' }, { title: 'Scene 2', body: 'Gamma.' }] },
  { title: 'Two', scenes: [{ title: 'Scene 1', body: 'Delta epsilon zeta.' }] },
];

describe('importChapters', () => {
  it('creates chapter folders and scenes in order, after existing content', async () => {
    const store = await fresh();
    const m = await store.createProject('P', 'novel');
    const existing = await store.createScene(m.id, null, 'Existing');
    const result = await importChapters(store, m.id, chapters);
    expect(result).toEqual({ chapters: 2, scenes: 3, words: 6 });

    const manifest = await store.loadManifest(m.id);
    expect(manifest.binder).toHaveLength(3);
    expect(manifest.binder[0].id).toBe(existing.id);
    const [, c1, c2] = manifest.binder as Extract<BinderNode, { type: 'folder' }>[];
    expect([c1.title, c1.level, c2.title, c2.level]).toEqual(['One', 'chapter', 'Two', 'chapter']);
    expect(c1.children).toHaveLength(2);
    expect(c2.children).toHaveLength(1);

    const rows = await store.db.sceneIndex.where('projectId').equals(m.id).toArray();
    const byId = new Map(rows.map((r) => [r.id, r]));
    const ordered = [...c1.children, ...c2.children].map((c) => byId.get(c.id)!);
    expect(ordered.map((r) => r.title)).toEqual(['Dawn', 'Scene 2', 'Scene 1']);
    const files = await store.listFiles(m.id);
    expect(files.find((f) => f.path === `manuscript/${c2.children[0].id}.md`)!.text).toContain('Delta epsilon zeta.');
  });

  it('writes a list body as it is, counting the items’ words and not the marker lines', async () => {
    const store = await fresh();
    const m = await store.createProject('P', 'novel');
    const body = '<!-- list -->\n\n- one two\n\n    1. three\n\n<!-- end list -->\n\n- four';
    const result = await importChapters(store, m.id, [{ title: 'C', scenes: [{ title: 'S', body }] }]);
    expect(result).toEqual({ chapters: 1, scenes: 1, words: 4 });
    const [c] = (await store.loadManifest(m.id)).binder as Extract<BinderNode, { type: 'folder' }>[];
    const files = await store.listFiles(m.id);
    expect(files.find((f) => f.path === `manuscript/${c!.children[0]!.id}.md`)!.text).toContain(body);
  });

  it('is all-or-nothing: a failed write trashes what this call created', async () => {
    const store = await fresh();
    const m = await store.createProject('P', 'novel');
    const keep = await store.createScene(m.id, null, 'Keep');
    const real = store.createScene.bind(store);
    let calls = 0;
    vi.spyOn(store, 'createScene').mockImplementation(async (...args) => {
      if (++calls === 3) throw new Error('disk full');
      return real(...args);
    });
    await expect(importChapters(store, m.id, chapters)).rejects.toThrow('disk full');
    const manifest = await store.loadManifest(m.id);
    expect(manifest.binder.map((b) => b.id)).toEqual([keep.id]);
  });
});
