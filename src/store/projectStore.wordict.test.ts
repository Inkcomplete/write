// Step 10, T3 (preflight F3, F4): this device's word record written by addCounted, the story
// bible's words for the lore ratio, and the Wordict database cleared with the book.
import { describe, expect, it, vi } from 'vitest';
import { ProjectStore } from './projectStore';
import { parseStats, serializeStats, statsPath } from '../goals/stats';
import { deviceId } from '../goals/device';
import { exportZip } from '../io/zip';
import { unzipSync } from 'fflate';

const A = 'k3j4h5g6f7d8';
const B = 'zz9yy8xx7ww6';

let n = 0;
async function fresh() {
  const store = new ProjectStore(`wordict-store-${Date.now()}-${n++}`);
  await store.open();
  const m = await store.createProject('The Salt Road', 'novel');
  const row = async (path: string) => store.db.files.get([m.id, path]);
  return { store, id: m.id, row };
}

describe('addCounted', () => {
  it('starts this device’s record at the first counted word and adds edit by edit: +120 then −30 is { added: 120, removed: 30 }', async () => {
    const { store, id, row } = await fresh();
    expect(await row(statsPath(A))).toBeUndefined();
    const first = await store.addCounted(id, A, [{ day: '2026-12-08', added: 120, removed: 0 }]);
    expect(first).toEqual({ status: 'written', file: { formatVersion: 1, device: A, days: { '2026-12-08': { added: 120, removed: 0 } } } });
    await store.addCounted(id, A, [{ day: '2026-12-08', added: 0, removed: 30 }]);
    await store.addCounted(id, A, [
      { day: '2026-12-08', added: 5, removed: 2 },
      { day: '2026-12-09', added: 1, removed: 0 },
    ]);
    const saved = await row(statsPath(A));
    expect(parseStats(saved!.text).days).toEqual({ '2026-12-08': { added: 125, removed: 32 }, '2026-12-09': { added: 1, removed: 0 } });
    expect(saved!.dirty).toBe(true);
  });

  it('writes nothing when there is nothing to add', async () => {
    const { store, id, row } = await fresh();
    expect(await store.addCounted(id, A, [])).toEqual({ status: 'nothing' });
    expect(await store.addCounted(id, A, [{ day: '2026-12-08', added: 0, removed: 0 }])).toEqual({ status: 'nothing' });
    expect(await row(statsPath(A))).toBeUndefined();
  });

  it('never writes another device’s record, and keeps nothing in History', async () => {
    const { store, id, row } = await fresh();
    const theirs = serializeStats({ formatVersion: 1, device: B, days: { '2026-12-08': { added: 9, removed: 0 } } });
    await store.writeRawFile(id, statsPath(B), theirs);
    const keep = vi.spyOn(store.history, 'keep');
    await store.addCounted(id, A, [{ day: '2026-12-08', added: 3, removed: 0 }]);
    expect((await row(statsPath(B)))!.text).toBe(theirs);
    expect(keep).not.toHaveBeenCalled();
    expect(await store.history.db.versions.count()).toBe(0);
    expect((await store.readStats(id)).files.map((f) => f.device)).toEqual([A, B]);
  });

  it('leaves an unreadable own record byte for byte and says blocked', async () => {
    for (const bad of ['{ "formatVersion": 1, "device": ', '{"formatVersion":2,"device":"k3j4h5g6f7d8","days":{}}', serializeStats({ formatVersion: 1, device: B, days: {} })]) {
      const { store, id, row } = await fresh();
      await store.writeRawFile(id, statsPath(A), bad);
      const before = await row(statsPath(A));
      expect(await store.addCounted(id, A, [{ day: '2026-12-08', added: 4, removed: 0 }])).toEqual({ status: 'blocked' });
      expect(await row(statsPath(A))).toEqual(before);
    }
  });

  it('a deleted book gains no record', async () => {
    const { store, id, row } = await fresh();
    await store.deleteProject(id);
    expect(await store.addCounted(id, A, [{ day: '2026-12-08', added: 4, removed: 0 }])).toEqual({ status: 'gone' });
    expect(await row(statsPath(A))).toBeUndefined();
  });

  it('refuses a device id that is not one', async () => {
    const { store, id } = await fresh();
    await expect(store.addCounted(id, 'Not/an id', [{ day: '2026-12-08', added: 4, removed: 0 }])).rejects.toThrow();
  });
});

describe('bibleWordCount', () => {
  it('adds the words of the story bible’s entries, and of nothing else', async () => {
    const { store, id } = await fresh();
    expect(await store.bibleWordCount(id)).toBe(0);
    const mara = await store.createBibleEntry(id, 'character', 'Mara');
    await store.writeBibleEntry(id, mara, 'Keeps the lighthouse, alone.');
    const dock = await store.createBibleEntry(id, 'place', 'The dock');
    await store.writeBibleEntry(id, dock, 'Wet. Cold.');
    const gone = await store.createBibleEntry(id, 'place', 'Gone');
    await store.writeBibleEntry(id, gone, 'One two three four.');
    await store.trashBibleEntry(id, gone.id);
    const scene = await store.createScene(id, null, 'One');
    await store.writeScene(id, scene, 'Words in a scene.');
    expect(await store.bibleWordCount(id)).toBe(6);
  });
});

describe('deleteProject and the Wordict database', () => {
  it('clears the book’s promises, times and standing promise there, and keeps the device id and other books’ rows', async () => {
    const { store, id } = await fresh();
    const other = (await store.createProject('Other', 'novel')).id;
    const row = (projectId: string, pid: string) => ({
      id: pid,
      projectId,
      day: '2026-12-08',
      madeAt: '2026-12-08T10:00:00.000Z',
      minutes: 10,
      words: null,
      typedMs: 0,
      wordsDone: 0,
      owedMs: 0,
      overtimeMs: 0,
      state: 'open' as const,
      endedAt: null,
      excuse: null,
      standing: false,
    });
    const w = store.wordict;
    await w.local.bulkPut([
      { key: 'deviceId', value: A },
      { key: `standing:${id}`, value: {} },
      { key: `standing:${other}`, value: {} },
    ]);
    await w.promises.bulkPut([row(id, 'p1'), row(other, 'p2')]);
    await w.time.bulkPut([
      { projectId: id, day: '2026-12-08', book: 1, notes: 0, sideworld: 0, planning: 0, game: 0 },
      { projectId: other, day: '2026-12-08', book: 1, notes: 0, sideworld: 0, planning: 0, game: 0 },
    ]);
    await store.deleteProject(id);
    expect((await w.local.toArray()).map((r) => r.key).sort()).toEqual(['deviceId', `standing:${other}`].sort());
    expect((await w.promises.toArray()).map((r) => r.projectId)).toEqual([other]);
    expect((await w.time.toArray()).map((r) => r.projectId)).toEqual([other]);
  });

  it('deletes the book even when the Wordict database is out of reach, and logs it', async () => {
    const { store, id } = await fresh();
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(store.wordict, 'transaction').mockRejectedValue(new Error('blocked'));
    await store.deleteProject(id);
    expect(await store.listProjects()).toEqual([]);
    expect(error).toHaveBeenCalled();
    vi.restoreAllMocks();
  });
});

describe('deleteProject never waits for ever on the Wordict database (T3 review M8)', () => {
  it('a Wordict database that never answers: the book is deleted and the call returns', async () => {
    const { store, id } = await fresh();
    store.wordictClearMs = 30;
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const asked = vi.spyOn(store.wordict, 'transaction').mockReturnValue(new Promise(() => {}) as never);
    const done = await Promise.race([store.deleteProject(id).then(() => 'deleted'), new Promise((r) => setTimeout(() => r('still waiting'), 2000))]);
    expect(done).toBe('deleted');
    expect(asked).toHaveBeenCalled();
    expect(await store.listProjects()).toEqual([]);
    expect(error).toHaveBeenCalledWith(expect.stringMatching(/Wordict/));
    vi.restoreAllMocks();
  });

  it('a slow Wordict database is still cleared after the call has returned', async () => {
    const { store, id } = await fresh();
    store.wordictClearMs = 10;
    await store.wordict.local.put({ key: `standing:${id}`, value: {} });
    const real = store.wordict.transaction.bind(store.wordict);
    vi.spyOn(store.wordict, 'transaction').mockImplementation(((...args: Parameters<typeof real>) => new Promise((r) => setTimeout(r, 80)).then(() => real(...args))) as never);
    await store.deleteProject(id);
    expect(await store.listProjects()).toEqual([]);
    await vi.waitFor(async () => expect(await store.wordict.local.get(`standing:${id}`)).toBeUndefined());
    vi.restoreAllMocks();
  });
});

describe('the Wordict database stays on the device (constraint 6)', () => {
  it('nothing of it is in the book’s files, a sync snapshot or a zip', async () => {
    const { store, id } = await fresh();
    const device = await deviceId(store);
    await store.wordict.local.put({ key: `standing:${id}`, value: { minutes: 25, words: null, since: '2026-12-01', markedTo: '2026-12-07' } });
    await store.wordict.promises.put({
      id: 'promise1abcd',
      projectId: id,
      day: '2026-12-08',
      madeAt: '2026-12-08T10:00:00.000Z',
      minutes: 25,
      words: null,
      typedMs: 0,
      wordsDone: 0,
      owedMs: 0,
      overtimeMs: 0,
      state: 'broken',
      endedAt: null,
      excuse: 'The cat sat on the keyboard',
      standing: false,
    });
    await store.wordict.time.put({ projectId: id, day: '2026-12-08', book: 4242, notes: 0, sideworld: 0, planning: 0, game: 0 });
    await store.addCounted(id, device, [{ day: '2026-12-08', added: 3, removed: 0 }]);
    const entries = unzipSync(await exportZip(store, id));
    const zip = Object.entries(entries).map(([name, bytes]) => `${name}\n${new TextDecoder().decode(bytes)}`).join('\n');
    expect(zip).toContain(statsPath(device)); // the record travels; the database does not
    const snapshot = JSON.stringify(await store.syncSnapshot(id));
    for (const secret of ['The cat sat on the keyboard', 'promise1abcd', 'standing:', '4242', 'markedTo']) {
      expect(zip).not.toContain(secret);
      expect(snapshot).not.toContain(secret);
    }
    // The device id is only the record's name, as designed (F3).
    expect((await store.filePaths(id)).filter((p) => p.startsWith('stats/'))).toEqual([statsPath(device)]);
  });
});
