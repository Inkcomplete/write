// Step 10, T2 (preflight F10–F12): the word records in the store. A record is counts, never the
// writer's text: it is read tolerantly, merged by rule, and never kept in History.
import { describe, expect, it, vi } from 'vitest';
import { ProjectStore } from './projectStore';
import { serializeStats, statsPath, type StatsFile } from '../goals/stats';

const A = 'k3j4h5g6f7d8';
const B = 'zz9yy8xx7ww6';
const record = (device: string, days: StatsFile['days']): StatsFile => ({ formatVersion: 1, device, days });
const text = (device: string, days: StatsFile['days']) => serializeStats(record(device, days));

let n = 0;
async function fresh(kind: 'novel' | 'screenplay' = 'novel') {
  const store = new ProjectStore(`stats-${Date.now()}-${n++}`);
  await store.open();
  const m = await store.createProject('The Salt Road', kind);
  const row = async (path: string) => store.db.files.get([m.id, path]);
  return { store, id: m.id, row };
}

describe('readStats', () => {
  it('a book with no record has none, and no file is made by asking', async () => {
    for (const kind of ['novel', 'screenplay'] as const) {
      const { store, id } = await fresh(kind);
      const before = await store.filePaths(id);
      expect(await store.readStats(id)).toEqual({ files: [], unreadable: [] });
      expect(await store.filePaths(id)).toEqual(before);
      expect(before).toEqual(['project.json']);
    }
  });

  it('reads every device’s record, oldest path first, and nothing else of the book', async () => {
    const { store, id } = await fresh();
    const scene = await store.createScene(id, null, 'One');
    await store.writeScene(id, scene, 'Words in a scene.');
    await store.writeRawFile(id, statsPath(B), text(B, { '2026-12-08': { added: 7, removed: 0 } }));
    await store.writeRawFile(id, statsPath(A), text(A, { '2026-12-07': { added: 400, removed: 12 } }));
    expect(await store.readStats(id)).toEqual({
      files: [record(A, { '2026-12-07': { added: 400, removed: 12 } }), record(B, { '2026-12-08': { added: 7, removed: 0 } })],
      unreadable: [],
    });
  });

  it('a record it cannot read, or one that names another device than its path, is left out and named; the others still count', async () => {
    const { store, id } = await fresh();
    await store.writeRawFile(id, statsPath(A), '{ "formatVersion": 1, "device": "k3j4h5g6f7d8", "days": ');
    await store.writeRawFile(id, statsPath(B), text(B, { '2026-12-08': { added: 7, removed: 0 } }));
    await store.writeRawFile(id, 'stats/000000000000.json', text(B, { '2026-12-08': { added: 7, removed: 0 } }));
    await store.writeRawFile(id, 'stats/111111111111.json', '{"formatVersion":2,"device":"111111111111","days":{}}');
    const read = await store.readStats(id);
    expect(read.files).toEqual([record(B, { '2026-12-08': { added: 7, removed: 0 } })]);
    expect(read.unreadable).toEqual(['stats/000000000000.json', 'stats/111111111111.json', statsPath(A)]);
  });

  it('a file under stats/ that is not a record’s is not read', async () => {
    const { store, id } = await fresh();
    await store.writeRawFile(id, 'stats/notes.txt', 'mine');
    await store.writeRawFile(id, 'stats/k3j4h5g6f7d8.md', text(A, {}));
    expect(await store.readStats(id)).toEqual({ files: [], unreadable: [] });
  });
});

describe('saveMergedStats', () => {
  const mine = text(A, { '2026-12-08': { added: 50, removed: 0 } });
  const theirs = text(A, { '2026-12-08': { added: 30, removed: 9 }, '2026-12-07': { added: 5, removed: 0 } });
  const merged = text(A, { '2026-12-07': { added: 5, removed: 0 }, '2026-12-08': { added: 50, removed: 9 } });

  it('saves the merged record as an edit over the other copy’s revision, to be pushed', async () => {
    const { store, id, row } = await fresh();
    await store.writeRawFile(id, statsPath(A), mine);
    const before = (await row(statsPath(A)))!;
    expect(await store.saveMergedStats(id, statsPath(A), merged, before.localRev, { text: theirs, remoteRev: 'r7' })).toBe(true);
    expect(await row(statsPath(A))).toMatchObject({ text: merged, remoteRev: 'r7', dirty: true, pushing: null, localRev: before.localRev + 1 });
  });

  it('when the merged record is the other copy, it is saved clean: there is nothing to push', async () => {
    const { store, id, row } = await fresh();
    await store.writeRawFile(id, statsPath(A), mine);
    const before = (await row(statsPath(A)))!;
    expect(await store.saveMergedStats(id, statsPath(A), theirs, before.localRev, { text: theirs, remoteRev: 'r7' })).toBe(true);
    expect(await row(statsPath(A))).toMatchObject({ text: theirs, remoteRev: 'r7', dirty: false });
  });

  it('refuses, writing nothing, when the record changed since it was read, or is gone', async () => {
    const { store, id, row } = await fresh();
    await store.writeRawFile(id, statsPath(A), mine);
    const before = (await row(statsPath(A)))!;
    await store.writeRawFile(id, statsPath(A), mine.replace('50', '51'));
    const now = await row(statsPath(A));
    expect(await store.saveMergedStats(id, statsPath(A), merged, before.localRev, { text: theirs, remoteRev: 'r7' })).toBe(false);
    expect(await row(statsPath(A))).toEqual(now);
    expect(await store.saveMergedStats(id, statsPath(B), merged, 1, { text: theirs, remoteRev: 'r7' })).toBe(false);
    expect(await row(statsPath(B))).toBeUndefined();
  });

  it('is for a record’s path only', async () => {
    const { store, id } = await fresh();
    const scene = await store.createScene(id, null, 'One');
    for (const path of [`manuscript/${scene.id}.md`, 'project.json', 'stats/notes.txt'])
      await expect(store.saveMergedStats(id, path, merged, 1, { text: theirs, remoteRev: 'r7' })).rejects.toThrow('Not a word record');
  });
});

describe('a word record is never kept in History', () => {
  it('a record pulled over another, and one removed, leave no version, and the history database is not even asked', async () => {
    const { store, id, row } = await fresh();
    const path = statsPath(A);
    expect(await store.applyPull(id, path, text(A, { '2026-12-07': { added: 400, removed: 12 } }), 'r1', null)).toBe(true);
    const keep = vi.spyOn(store.history, 'keep');
    const first = (await row(path))!;
    expect(await store.applyPull(id, path, text(A, { '2026-12-07': { added: 900, removed: 12 } }), 'r2', first.localRev)).toBe(true);
    const second = (await row(path))!;
    expect(second).toMatchObject({ dirty: false, remoteRev: 'r2' });
    expect(await store.applyRemoteDelete(id, path, second.localRev)).toBe(true);
    expect(await row(path)).toBeUndefined();
    expect(keep).not.toHaveBeenCalled();
    expect(await store.history.db.versions.count()).toBe(0);
    expect(await store.history.db.texts.count()).toBe(0);
    expect(await store.removedFromTrash(id)).toEqual([]);
    expect(await store.trashIndex(id)).toEqual([]);
  });

  it('a pull still refuses to write over a record changed here since', async () => {
    const { store, id, row } = await fresh();
    const path = statsPath(A);
    await store.applyPull(id, path, text(A, {}), 'r1', null);
    const clean = (await row(path))!;
    await store.writeRawFile(id, path, text(A, { '2026-12-08': { added: 3, removed: 0 } }));
    expect(await store.applyPull(id, path, text(A, {}), 'r2', clean.localRev)).toBe(false);
    expect((await row(path))!.text).toBe(text(A, { '2026-12-08': { added: 3, removed: 0 } }));
  });
});

describe('a word record is never a conflict', () => {
  it('recordConflict takes none, and one left in the table by anything else is not listed', async () => {
    const { store, id } = await fresh();
    const path = statsPath(A);
    await store.writeRawFile(id, path, text(A, { '2026-12-08': { added: 3, removed: 0 } }));
    await store.recordConflict(id, path, text(A, {}), 'r9');
    expect(await store.db.conflicts.count()).toBe(0);
    await store.db.conflicts.put({ projectId: id, path, remoteText: text(A, {}), remoteRev: 'r9', detectedAt: new Date().toISOString() });
    expect(await store.listConflicts(id)).toEqual([]);
    // A scene's conflict is listed as ever.
    const scene = await store.createScene(id, null, 'One');
    await store.recordConflict(id, `manuscript/${scene.id}.md`, 'theirs', 'r1');
    expect((await store.listConflicts(id)).map((c) => c.path)).toEqual([`manuscript/${scene.id}.md`]);
  });
});
