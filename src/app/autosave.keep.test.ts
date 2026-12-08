// Step 8, preflight F11: a save of Claude's change (a save scheduled while the editor applies one)
// tells the store to keep the stored text first, whatever the ten minutes say; what the writer
// typed up to the change is written before it; and the flag is never dropped by a newer save or a
// failed one.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addScene, freshStore } from './testing';
import { flushPendingSave, hasPendingSave, scheduleSave } from './autosave';
import { asClaudesChange, isClaudesChange } from '../history/claudesChange';
import type { ProjectStore } from '../store/projectStore';
import type { BibleMeta, SceneMeta } from '../project/types';
import { parseSceneFile } from '../project/sceneFile';

let store: ProjectStore;
let pid: string;
let meta: SceneMeta;
let entry: BibleMeta;

beforeEach(async () => {
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
  const id = await addScene(store, pid, null, 'High tide', 'The tide rose.');
  meta = (await store.readScene(pid, id)).meta;
  entry = await store.createBibleEntry(pid, 'character', 'Mara');
  await store.writeBibleEntry(pid, entry, 'Keeps the lighthouse.');
  await store.history.clearHistory(pid);
  // A version of each a minute ago: the ten minutes of the writing rule are not over.
  const ago = new Date(Date.now() - 60_000);
  await store.history.keep(pid, `manuscript/${id}.md`, 'an earlier text', 'writing', 'High tide', ago);
  await store.history.keep(pid, `bible/${entry.id}.md`, 'an earlier text', 'writing', 'Mara', ago);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await flushPendingSave();
});

const typed = (body: string) => scheduleSave({ projectId: pid, meta, body });
const byClaude = (body: string) => asClaudesChange(() => typed(body));
/** The scene's versions kept since the test began, oldest first: reason and body. */
async function kept(itemId = meta.id) {
  const list = (await store.history.listVersions(pid, itemId)).reverse().slice(1);
  return Promise.all(list.map(async (v) => [v.reason, parseSceneFile((await store.history.readVersion(v.id))!.text).body]));
}

describe('a save of Claude’s change', () => {
  it('typing keeps nothing within ten minutes of a version, and passes no option to the store', async () => {
    const write = vi.spyOn(store, 'writeScene');
    typed('The tide rose. Then');
    await flushPendingSave();
    expect(write).toHaveBeenCalledTimes(1);
    expect(write.mock.calls[0]).toHaveLength(3);
    expect(await kept()).toEqual([]);
  });

  it('writes what the writer typed up to it first, then keeps exactly that text before Claude’s', async () => {
    const write = vi.spyOn(store, 'writeScene');
    typed('The tide rose. Then'); // not written yet
    byClaude('The tide rose. Then the quay flooded.');
    await flushPendingSave();
    expect(write.mock.calls.map((c) => [c[2], c[3]])).toEqual([
      ['The tide rose. Then', undefined],
      ['The tide rose. Then the quay flooded.', { keep: 'assistant' }],
    ]);
    expect(await kept()).toEqual([['assistant', 'The tide rose. Then']]);
    expect((await store.readScene(pid, meta.id)).body).toBe('The tide rose. Then the quay flooded.');
  });

  it('is marked only while the change is applied', async () => {
    expect(isClaudesChange()).toBe(false);
    expect(asClaudesChange(() => isClaudesChange())).toBe(true);
    expect(() =>
      asClaudesChange(() => {
        throw new Error('refused');
      }),
    ).toThrow('refused');
    expect(isClaudesChange()).toBe(false);
    typed('Typed after.');
    await flushPendingSave();
    expect(await kept()).toEqual([]);
  });

  it('a newer save of the same scene, typed before the write, does not drop the flag', async () => {
    const write = vi.spyOn(store, 'writeScene');
    byClaude('The tide rose over the quay.');
    typed('The tide rose over the quay. Mara');
    await flushPendingSave();
    expect(write).toHaveBeenCalledTimes(1);
    expect(write.mock.calls[0]![3]).toEqual({ keep: 'assistant' });
    expect(await kept()).toEqual([['assistant', 'The tide rose.']]);
  });

  it('a save that fails keeps its flag for the next try', async () => {
    const real = store.writeScene.bind(store);
    const write = vi.spyOn(store, 'writeScene').mockRejectedValueOnce(new Error('disk'));
    write.mockImplementation(real);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    byClaude('The tide rose over the quay.');
    await flushPendingSave();
    expect(hasPendingSave(pid, meta.id)).toBe(true);
    expect(await kept()).toEqual([]);
    await flushPendingSave();
    expect(write.mock.calls.map((c) => c[3])).toEqual([{ keep: 'assistant' }, { keep: 'assistant' }]);
    expect(await kept()).toEqual([['assistant', 'The tide rose.']]);
  });

  it('a save that fails with a newer one already queued behind it hands the flag to that one', async () => {
    const real = store.writeScene.bind(store);
    const write = vi.spyOn(store, 'writeScene').mockRejectedValueOnce(new Error('disk'));
    write.mockImplementation(real);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    byClaude('The tide rose over the quay.');
    const first = flushPendingSave(); // queued, not yet written
    typed('The tide rose over the quay. Mara');
    await first;
    await flushPendingSave();
    expect(write.mock.calls.map((c) => [c[2], c[3]])).toEqual([
      ['The tide rose over the quay.', { keep: 'assistant' }],
      ['The tide rose over the quay. Mara', { keep: 'assistant' }],
    ]);
    expect(await kept()).toEqual([['assistant', 'The tide rose.']]);
    expect((await store.readScene(pid, meta.id)).body).toBe('The tide rose over the quay. Mara');
  });

  it('holds for a story bible entry, and each file has its own flag', async () => {
    const writeEntry = vi.spyOn(store, 'writeBibleEntry');
    const writeScene = vi.spyOn(store, 'writeScene');
    asClaudesChange(() => scheduleSave({ kind: 'bible', projectId: pid, meta: entry, body: 'Keeps the lighthouse well.' }));
    typed('The tide rose. Then');
    await flushPendingSave();
    expect(writeEntry.mock.calls[0]![3]).toEqual({ keep: 'assistant' });
    expect(writeScene.mock.calls[0]).toHaveLength(3);
    expect(await kept(entry.id)).toEqual([['assistant', 'Keeps the lighthouse.']]);
  });

  it('a reason that always keeps is not weakened by Claude’s', async () => {
    const write = vi.spyOn(store, 'writeScene');
    byClaude('The tide rose over the quay.');
    scheduleSave({ projectId: pid, meta, body: 'Another text altogether.', keep: 'restore' });
    await flushPendingSave();
    expect(write.mock.calls.map((c) => c[3])).toEqual([{ keep: 'restore' }]);
    // The other way round they are two writes: what waits is written before Claude's change goes in.
    scheduleSave({ projectId: pid, meta, body: 'Restored.', keep: 'restore' });
    byClaude('Restored. And more.');
    await flushPendingSave();
    expect(write.mock.calls.map((c) => c[3])).toEqual([{ keep: 'restore' }, { keep: 'restore' }, { keep: 'assistant' }]);
  });
});
