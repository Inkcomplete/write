// Step 10, T2 (preflight F10–F12, G1): the word records, stats/<device id>.json, through sync. Each
// device writes its own file; the engine carries them like any text file, after the book's text,
// and never makes a conflict of one: two copies of a device's file merge to the larger counters.
// Nothing a record does can fail or hold up the sync of the writer's text.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OfflineError } from '../storage/types';
import type { MemoryBacking } from '../storage/memoryProvider';
import { ProjectStore } from '../store/projectStore';
import { goalsOf } from '../goals/goals';
import { MAX_STATS_CHARS, parseStats, serializeStats, statsPath, type StatsFile } from '../goals/stats';
import { isStatsPath } from '../project/paths';
import { openRemoteProject, syncOnce } from './syncEngine';
import { body, device, row, scenePath, TestProvider, twoDevices } from './testing/syncHarness';
import { countWords, recordOf } from './testing/countWords';

const DEV_A = 'k3j4h5g6f7d8';
const DEV_B = 'zz9yy8xx7ww6';
const [PA, PB] = [statsPath(DEV_A), statsPath(DEV_B)];
const D1 = '2026-12-07';
const D2 = '2026-12-08';
const text = (dev: string, days: StatsFile['days']) => serializeStats({ formatVersion: 1, device: dev, days });

afterEach(() => vi.restoreAllMocks());

/** Every call a device's provider made on a record's path, as `op path`. */
function recordCalls(d: { provider: TestProvider }): string[] {
  const log: string[] = [];
  const earlier = d.provider.hook;
  d.provider.hook = async (op, path) => {
    await earlier?.(op, path);
    if (path !== undefined && path.startsWith('stats/')) log.push(`${op} ${path}`);
  };
  return log;
}

async function noTraces(d: { store: ProjectStore }, id: string) {
  expect(await d.store.listConflicts(id)).toEqual([]);
  expect(await d.store.history.db.versions.where('projectId').equals(id).filter((v) => v.path.startsWith('stats/')).count()).toBe(0);
  expect((await d.store.trashIndex(id)).filter((t) => t.path.startsWith('stats/'))).toEqual([]);
}

describe('a book with no word record', () => {
  for (const kind of ['novel', 'screenplay'] as const) {
    it(`a ${kind}: no record is made, asked for or listed by syncing, and the files are what they were`, async () => {
      const { A, B, id, metas, sync, remoteFiles } = await twoDevices(2, kind);
      const calls = [...recordCalls(A), ...recordCalls(B)];
      const snapshots = vi.spyOn(A.store, 'syncSnapshot');
      const manifest = (await row(A, id, 'project.json'))!.text;
      await A.store.writeScene(id, metas[0]!, 'New words.');
      const before = snapshots.mock.calls.length;
      expect(await sync(A)).toMatchObject({ outcome: 'ok', pushed: 1, conflicts: 0 });
      // One snapshot to start and one for project.json, as before this step: none for records.
      expect(snapshots.mock.calls.length - before).toBe(2);
      await sync(B);
      expect(calls).toEqual([]);
      expect([...remoteFiles().keys()].filter((p) => p.startsWith('stats'))).toEqual([]);
      expect((await A.store.filePaths(id)).concat(await B.store.filePaths(id)).filter((p) => p.startsWith('stats'))).toEqual([]);
      expect((await row(A, id, 'project.json'))!.text).toBe(manifest);
      expect((await row(B, id, 'project.json'))!.text).toBe(manifest);
      expect(manifest).not.toContain('goals');
    });
  }
});

describe('a book with a record: what the record phase costs and refuses (T2 review M2, M3, M5)', () => {
  it('reads only the records for its own snapshot, not every text of the book again', async () => {
    const { A, id, metas, sync } = await twoDevices(2);
    await countWords(A.store, id, DEV_A, D1, 400);
    await sync(A);
    await A.store.writeScene(id, metas[0]!, 'New words.');
    await countWords(A.store, id, DEV_A, D1, 3);
    const snapshots = vi.spyOn(A.store, 'syncSnapshot');
    const records = vi.spyOn(A.store, 'recordsSnapshot');
    expect(await sync(A)).toMatchObject({ outcome: 'ok', pushed: 2, conflicts: 0 });
    // One snapshot to start and one for project.json, as for a book with no record.
    expect(snapshots.mock.calls.length).toBe(2);
    expect(records.mock.calls.length).toBe(1);
    const got = await records.mock.results[0]!.value;
    expect(got.files.map((f: { path: string }) => f.path)).toEqual([PA]);
  });

  it('the records snapshot holds the records and their noted removals only', async () => {
    const { A, id } = await twoDevices(2);
    await countWords(A.store, id, DEV_A, D1, 400);
    await A.store.writeRawFile(id, PB, text(DEV_B, { [D1]: { added: 1, removed: 0 } }));
    const all = await A.store.syncSnapshot(id);
    const only = await A.store.recordsSnapshot(id);
    expect(only.files).toEqual(all.files.filter((f) => f.path.startsWith('stats/')));
    expect(only.files.map((f) => f.path)).toEqual([PA, PB]);
    expect(only.tombstones).toEqual([]);
  });

  it('a copy here that cannot be read is not pushed to a storage that has none', async () => {
    const { A, B, id, sync, remoteFiles } = await twoDevices();
    await A.store.writeRawFile(id, PA, '{ "formatVersion": 1, "device": "k3j4h5g6f7d8", "days": ');
    for (let i = 0; i < 2; i++) expect(await sync(A)).toMatchObject({ outcome: 'ok', pushed: 0, conflicts: 0 });
    expect(remoteFiles().has(PA)).toBe(false);
    await sync(B);
    expect((await B.store.readStats(id)).unreadable).toEqual([]);
    // It is left as it is here, for the writer to mend or remove.
    expect((await A.store.readStats(id)).unreadable).toEqual([PA]);
    await noTraces(A, id);
  });

  it('a record far larger than any record can be is treated as unreadable, wherever it came from', async () => {
    const { A, B, id, sync, remoteFiles } = await twoDevices();
    await countWords(A.store, id, DEV_A, D1, 400);
    await sync(A);
    await sync(B);
    const huge = JSON.stringify({ formatVersion: 1, device: DEV_A, days: { [D1]: { added: 900, removed: 0 } }, padding: 'x'.repeat(MAX_STATS_CHARS) });
    expect(() => parseStats(huge)).toThrow(/too large/);
    // In the storage: a device with a readable copy and words to push writes over it, as over any rubbish.
    remoteFiles().set(PA, { text: huge, revision: 'huge-1', modified: '' });
    await countWords(A.store, id, DEV_A, D2, 5);
    expect(await sync(A)).toMatchObject({ outcome: 'ok', pushed: 1, conflicts: 0 });
    expect(parseStats(remoteFiles().get(PA)!.text).days).toEqual({ [D1]: { added: 400, removed: 0 }, [D2]: { added: 5, removed: 0 } });
    await noTraces(A, id);
  });
});

describe('each device’s record travels with the book', () => {
  it('A’s record reaches B and B’s reaches A, with no conflict; neither writes the other’s file', async () => {
    const { A, B, id, sync, remoteFiles } = await twoDevices();
    const [logA, logB] = [recordCalls(A), recordCalls(B)];
    await countWords(A.store, id, DEV_A, D1, 400);
    await countWords(B.store, id, DEV_B, D1, 25);
    await countWords(B.store, id, DEV_B, D2, -7);
    expect(await sync(A)).toMatchObject({ outcome: 'ok', pushed: 1, pulled: 0, conflicts: 0, clashes: [] });
    expect(await sync(B)).toMatchObject({ outcome: 'ok', pushed: 1, pulled: 1, conflicts: 0, clashes: [] });
    expect(await sync(A)).toMatchObject({ outcome: 'ok', pushed: 0, pulled: 1, conflicts: 0, clashes: [] });
    for (const d of [A, B]) {
      expect((await d.store.readStats(id)).files).toEqual([
        { formatVersion: 1, device: DEV_A, days: { [D1]: { added: 400, removed: 0 } } },
        { formatVersion: 1, device: DEV_B, days: { [D1]: { added: 25, removed: 0 }, [D2]: { added: 0, removed: 7 } } },
      ]);
      expect(await row(d, id, PA)).toMatchObject({ dirty: false, text: remoteFiles().get(PA)!.text });
      expect(await row(d, id, PB)).toMatchObject({ dirty: false, text: remoteFiles().get(PB)!.text });
      await noTraces(d, id);
    }
    // More words on both, many passes: each device still writes only its own file.
    for (let i = 0; i < 3; i++) {
      await countWords(A.store, id, DEV_A, D2, 10 + i);
      await countWords(B.store, id, DEV_B, D2, 3);
      await sync(A);
      await sync(B);
      await sync(A);
    }
    expect(logA.filter((c) => c.startsWith('write'))).toEqual(Array(4).fill(`write ${PA}`));
    expect(logB.filter((c) => c.startsWith('write'))).toEqual(Array(4).fill(`write ${PB}`));
    expect([...logA, ...logB].filter((c) => c.startsWith('remove'))).toEqual([]);
    expect(parseStats(remoteFiles().get(PA)!.text).days[D2]).toEqual({ added: 33, removed: 0 });
    expect((await recordOf(B.store, id, DEV_A))!.days[D2]).toEqual({ added: 33, removed: 0 });
    expect(await sync(B)).toMatchObject({ pushed: 0, pulled: 0, conflicts: 0 });
  });

  it('the book’s text and project.json are synced before any record is touched', async () => {
    const { A, B, id, metas, sync } = await twoDevices();
    await countWords(B.store, id, DEV_B, D1, 5);
    await sync(B);
    await countWords(A.store, id, DEV_A, D1, 400);
    await A.store.writeScene(id, metas[1]!, 'Typed while counting.');
    await A.store.setGoals(id, { target: 80000 }, D1);
    const order: string[] = [];
    A.provider.hook = (op, path) => void (path !== undefined && order.push(`${op} ${path}`));
    expect(await sync(A)).toMatchObject({ outcome: 'ok', pushed: 3, pulled: 1 });
    const firstRecord = order.findIndex((c) => c.includes(' stats/'));
    expect(order.slice(0, firstRecord)).toEqual([`write ${scenePath(metas[1]!.id)}`, 'write project.json']);
    expect(order.slice(firstRecord).every((c) => c.includes(' stats/'))).toBe(true);
    expect(order.slice(firstRecord).sort()).toEqual([`read ${PB}`, `write ${PA}`]);
  });

  it('a book opened from the storage on a new device pulls every record, clean', async () => {
    const { A, B, id, ref, sync, backing } = await twoDevices();
    await countWords(A.store, id, DEV_A, D1, 400);
    await countWords(B.store, id, DEV_B, D2, 25);
    await sync(A);
    await sync(B);
    const C = await device(backing);
    expect(await openRemoteProject(C.store, C.provider, ref)).toBe(id);
    expect((await C.store.readStats(id)).files.map((f) => f.device)).toEqual([DEV_A, DEV_B]);
    expect(await row(C, id, PA)).toMatchObject({ dirty: false });
    const log = recordCalls(C);
    expect(await syncOnce(C.store, C.provider, id)).toMatchObject({ pushed: 0, pulled: 0, conflicts: 0 });
    expect(log).toEqual([]);
    await noTraces(C, id);
  });

  it('opening a book does not fail because one record cannot be read from the storage: it is left to the first pass', async () => {
    const { A, id, ref, sync, backing, metas } = await twoDevices();
    await countWords(A.store, id, DEV_A, D1, 400);
    await sync(A);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const C = await device(backing);
    C.provider.hook = (op, path) => {
      if (op === 'read' && path === PA) throw new Error('the storage choked on a record');
    };
    expect(await openRemoteProject(C.store, C.provider, ref)).toBe(id);
    expect(await body(C, id, metas[0]!.id)).toBe('Opening words of scene 1.');
    expect(await row(C, id, PA)).toBeUndefined();
    expect(errors).toHaveBeenCalledTimes(1);
    C.provider.hook = null;
    expect(await syncOnce(C.store, C.provider, id)).toMatchObject({ pulled: 1, conflicts: 0 });
    expect((await C.store.readStats(id)).files.map((f) => f.device)).toEqual([DEV_A]);
  });

  it('a record removed from the storage by hand is put back by its own device, and by another device that holds a clean copy', async () => {
    const { A, B, id, sync, remoteFiles } = await twoDevices();
    await countWords(A.store, id, DEV_A, D1, 400);
    await sync(A);
    await sync(B);
    const kept = remoteFiles().get(PA)!.text;
    remoteFiles().delete(PA);
    expect(await sync(B)).toMatchObject({ pushed: 1, pulled: 0, conflicts: 0 });
    expect(remoteFiles().get(PA)!.text).toBe(kept);
    expect(await sync(A)).toMatchObject({ pushed: 0, conflicts: 0 });
    expect((await recordOf(A.store, id, DEV_A))!.days).toEqual({ [D1]: { added: 400, removed: 0 } });
    remoteFiles().delete(PA);
    expect(await sync(A)).toMatchObject({ pushed: 1, conflicts: 0 });
    expect(remoteFiles().get(PA)!.text).toBe(kept);
    expect(await row(B, id, PA)).toBeDefined();
    for (const d of [A, B]) await noTraces(d, id);
  });

  it('a push whose answer was lost, with more words counted since: no conflict, no day lost', async () => {
    const { A, B, id, sync, remoteFiles } = await twoDevices();
    await countWords(A.store, id, DEV_A, D1, 400);
    A.provider.failAfterNext(new OfflineError('lost'));
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    // The record's push is the pass's only write: its answer is lost, and the pass still ends well.
    expect(await sync(A)).toMatchObject({ outcome: 'ok', pushed: 0, conflicts: 0 });
    expect(errors).toHaveBeenCalledTimes(1);
    expect(remoteFiles().get(PA)!.text).toBe(text(DEV_A, { [D1]: { added: 400, removed: 0 } }));
    expect(await row(A, id, PA)).toMatchObject({ dirty: true, remoteRev: null });
    await countWords(A.store, id, DEV_A, D1, 50);
    await countWords(A.store, id, DEV_A, D2, 12);
    expect(await sync(A)).toMatchObject({ outcome: 'ok', pushed: 1, conflicts: 0 });
    const days = { [D1]: { added: 450, removed: 0 }, [D2]: { added: 12, removed: 0 } };
    expect(parseStats(remoteFiles().get(PA)!.text).days).toEqual(days);
    expect(await row(A, id, PA)).toMatchObject({ dirty: false });
    await sync(B);
    expect((await recordOf(B.store, id, DEV_A))!.days).toEqual(days);
    for (const d of [A, B]) await noTraces(d, id);
  });
});

describe('two copies of one device’s record (F12)', () => {
  it('a browser profile on two machines: each day keeps the larger counters, on both and in the storage; never a conflict, a version or a row for the writer', async () => {
    const { A, B, id, sync, remoteFiles } = await twoDevices();
    // Both machines believe they are device A.
    await countWords(A.store, id, DEV_A, D1, 400);
    await countWords(A.store, id, DEV_A, D1, -30);
    await countWords(A.store, id, DEV_A, D2, 10);
    await countWords(B.store, id, DEV_A, D1, 250);
    await countWords(B.store, id, DEV_A, D1, -90);
    await countWords(B.store, id, DEV_A, '2026-12-09', 77);
    expect(await sync(A)).toMatchObject({ pushed: 1, conflicts: 0 });
    const result = await sync(B);
    expect(result).toMatchObject({ outcome: 'ok', pushed: 1, conflicts: 0, clashes: [] });
    const merged = { [D1]: { added: 400, removed: 90 }, [D2]: { added: 10, removed: 0 }, '2026-12-09': { added: 77, removed: 0 } };
    expect(parseStats(remoteFiles().get(PA)!.text).days).toEqual(merged);
    expect(await row(B, id, PA)).toMatchObject({ dirty: false, text: remoteFiles().get(PA)!.text });
    expect(await sync(A)).toMatchObject({ pulled: 1, pushed: 0, conflicts: 0 });
    expect((await recordOf(A.store, id, DEV_A))!.days).toEqual(merged);
    for (const d of [A, B]) await noTraces(d, id);
    // Settled: nothing more moves.
    expect(await sync(B)).toMatchObject({ pushed: 0, pulled: 0 });
    expect(await sync(A)).toMatchObject({ pushed: 0, pulled: 0 });
  });

  it('the same unknown keys in two orders on two devices settle in one pass each: no push back and forth (T2 review I2)', async () => {
    const { A, B, id, sync, remoteFiles } = await twoDevices();
    const withKeys = (first: string, second: string, n: number) =>
      `{\n  "formatVersion": 1,\n  "device": "${DEV_A}",\n  "days": {\n    "${D1}": { "added": ${n}, "removed": 0 }\n  },\n  "${first}": 1,\n  "${second}": 1\n}\n`;
    await A.store.writeRawFile(id, PA, withKeys('x', 'y', 5));
    await B.store.writeRawFile(id, PA, withKeys('y', 'x', 9));
    await sync(A);
    await sync(B); // merges: the storage's order is kept
    await sync(A);
    expect((await row(A, id, PA))!.text).toBe((await row(B, id, PA))!.text);
    for (let i = 0; i < 3; i++) for (const d of [A, B]) expect(await sync(d)).toMatchObject({ pushed: 0, pulled: 0 });
    expect(parseStats(remoteFiles().get(PA)!.text)).toMatchObject({ days: { [D1]: { added: 9, removed: 0 } }, extra: { x: 1, y: 1 } });
  });

  it('when the storage’s copy already holds everything this device has, it is taken as it is and nothing is pushed', async () => {
    const { A, B, id, sync, remoteFiles } = await twoDevices();
    await countWords(A.store, id, DEV_A, D1, 400);
    await countWords(B.store, id, DEV_A, D1, 100);
    await sync(A);
    const log = recordCalls(B);
    expect(await sync(B)).toMatchObject({ pushed: 0, pulled: 1, conflicts: 0 });
    expect(log).toEqual([`read ${PA}`]);
    expect(await row(B, id, PA)).toMatchObject({ dirty: false, text: remoteFiles().get(PA)!.text });
  });

  it('words counted while the merged record was on its way are not lost: the next pass pushes them', async () => {
    const { A, B, id, sync, remoteFiles } = await twoDevices();
    await countWords(A.store, id, DEV_A, D1, 400);
    await sync(A);
    await countWords(B.store, id, DEV_A, D2, 5);
    B.provider.onRead = { path: PA, run: async () => void (await countWords(B.store, id, DEV_A, D2, 60)) };
    expect(await sync(B)).toMatchObject({ outcome: 'ok', conflicts: 0 });
    await sync(B);
    expect(parseStats(remoteFiles().get(PA)!.text).days).toEqual({ [D1]: { added: 400, removed: 0 }, [D2]: { added: 65, removed: 0 } });
    await noTraces(B, id);
  });

  it('a clean copy never lowers a counter: a storage rolled back to an older record gets the larger counts again', async () => {
    const { A, B, id, sync, remoteFiles } = await twoDevices();
    await countWords(A.store, id, DEV_A, D1, 100);
    await sync(A);
    const old = { ...remoteFiles().get(PA)! };
    await countWords(A.store, id, DEV_A, D1, 300);
    await countWords(A.store, id, DEV_A, D2, 9);
    await sync(A);
    await sync(B);
    // The writer restores the storage's folder from a backup: the record there is the older one.
    remoteFiles().set(PA, { ...old, revision: 'restored-1' });
    for (const d of [B, A]) {
      expect(await sync(d)).toMatchObject({ conflicts: 0, outcome: 'ok' });
      expect((await recordOf(d.store, id, DEV_A))!.days).toEqual({ [D1]: { added: 400, removed: 0 }, [D2]: { added: 9, removed: 0 } });
    }
    expect(parseStats(remoteFiles().get(PA)!.text).days).toEqual({ [D1]: { added: 400, removed: 0 }, [D2]: { added: 9, removed: 0 } });
  });
});

describe('a record that cannot be read', () => {
  const good = text(DEV_A, { [D1]: { added: 400, removed: 0 } });

  it('in the storage (cut off, or not the app’s): this device’s record is pushed over it, as over a blank file', async () => {
    const { A, B, id, sync, remoteFiles } = await twoDevices();
    await countWords(A.store, id, DEV_A, D1, 400);
    await sync(A);
    await sync(B);
    for (const [n, junk] of ['{ "formatVersion": 1, "device": "k3j4h5g6f7d8", "days": {', '', 'hello', text(DEV_B, { [D1]: { added: 1, removed: 0 } })].entries()) {
      remoteFiles().set(PA, { text: junk, revision: `junk-${n}`, modified: '' });
      // The device that holds only a clean copy puts it back too.
      const d = n % 2 ? A : B;
      expect(await sync(d)).toMatchObject({ pushed: 1, conflicts: 0, outcome: 'ok' });
      expect(remoteFiles().get(PA)!.text).toBe(good);
      await noTraces(d, id);
      await sync(n % 2 ? B : A);
    }
  });

  it('written by a newer version of the app (a format this one does not know): left alone on both sides', async () => {
    const { A, B, id, sync, remoteFiles } = await twoDevices();
    await countWords(A.store, id, DEV_A, D1, 400);
    await sync(A);
    await sync(B);
    const newer = JSON.stringify({ formatVersion: 2, device: DEV_A, days: { [D1]: { added: 900, removed: 0, minutes: 40 } } });
    remoteFiles().set(PA, { text: newer, revision: 'newer-1', modified: '' });
    const before = await row(B, id, PA);
    for (let i = 0; i < 2; i++) expect(await sync(B)).toMatchObject({ pushed: 0, pulled: 0, conflicts: 0, outcome: 'ok' });
    expect(remoteFiles().get(PA)).toMatchObject({ text: newer, revision: 'newer-1' });
    expect(await row(B, id, PA)).toEqual(before);
    // Even with words of its own to push, this version does not write over the newer file.
    await countWords(A.store, id, DEV_A, D2, 5);
    expect(await sync(A)).toMatchObject({ pushed: 0, pulled: 0, conflicts: 0, outcome: 'ok' });
    expect(remoteFiles().get(PA)!.text).toBe(newer);
    expect((await recordOf(A.store, id, DEV_A))!.days[D2]).toEqual({ added: 5, removed: 0 });
    for (const d of [A, B]) await noTraces(d, id);
  });

  it('on this device, with changes not yet pushed: nothing is written on either side and nothing is recorded', async () => {
    const { A, B, id, sync, remoteFiles } = await twoDevices();
    await countWords(A.store, id, DEV_A, D1, 400);
    await sync(A);
    await sync(B);
    const broken = '{ "formatVersion": 1, "device": "k3j4h5g6f7d8", "days": ';
    await A.store.writeRawFile(id, PA, broken);
    // Another machine with this device's id pushed meanwhile.
    await countWords(B.store, id, DEV_A, D2, 60);
    await sync(B);
    const remote = { ...remoteFiles().get(PA)! };
    const before = await row(A, id, PA);
    for (let i = 0; i < 2; i++) expect(await sync(A)).toMatchObject({ pushed: 0, pulled: 0, conflicts: 0, outcome: 'ok' });
    expect(await row(A, id, PA)).toEqual(before);
    expect(remoteFiles().get(PA)).toEqual(remote);
    expect((await A.store.readStats(id)).unreadable).toEqual([PA]);
    await noTraces(A, id);
  });

  it('on this device as a clean copy, once the storage holds a readable one: the readable one is pulled', async () => {
    const { A, B, id, sync, remoteFiles } = await twoDevices();
    const junk = 'not a record';
    remoteFiles().set(PA, { text: junk, revision: 'j1', modified: '' });
    expect(await sync(B)).toMatchObject({ pulled: 1 });
    expect((await B.store.readStats(id)).unreadable).toEqual([PA]);
    remoteFiles().delete(PA);
    await countWords(A.store, id, DEV_A, D1, 400);
    await sync(A);
    expect(await sync(B)).toMatchObject({ pulled: 1, pushed: 0, conflicts: 0 });
    expect((await B.store.readStats(id)).files.map((f) => f.device)).toEqual([DEV_A]);
    await noTraces(B, id);
  });
});

describe('a record never fails or holds up the book’s text', () => {
  const failures: [string, (p: TestProvider) => void][] = [
    ['reading a record throws', (p) => void (p.hook = (op, path) => { if (op === 'read' && path?.startsWith('stats/')) throw new Error('boom'); })],
    ['writing a record throws', (p) => void (p.hook = (op, path) => { if (op === 'write' && path?.startsWith('stats/')) throw new Error('boom'); })],
    ['the storage goes away at the first record', (p) => void (p.hook = (_op, path) => { if (path?.startsWith('stats/')) throw new OfflineError('gone'); })],
  ];
  for (const [name, arm] of failures) {
    it(`${name}: the pass ends well, the text went both ways, and the next pass carries the records`, async () => {
      const { A, B, id, metas, sync, remoteFiles } = await twoDevices();
      await countWords(A.store, id, DEV_A, D1, 400);
      await sync(A);
      await countWords(A.store, id, DEV_A, D2, 40);
      await A.store.writeScene(id, metas[0]!, 'A’s new words.');
      await sync(A);
      await countWords(B.store, id, DEV_B, D1, 25);
      await B.store.writeScene(id, metas[1]!, 'B’s new words.');
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      arm(B.provider);
      const result = await sync(B);
      expect(result).toMatchObject({ outcome: 'ok', conflicts: 0, clashes: [] });
      expect(result.problem).toBeUndefined();
      expect(errors).toHaveBeenCalled();
      expect(await body(B, id, metas[0]!.id)).toBe('A’s new words.');
      expect(remoteFiles().get(scenePath(metas[1]!.id))!.text).toContain('B’s new words.');
      expect(await B.store.listConflicts(id)).toEqual([]);
      B.provider.hook = null;
      expect(await sync(B)).toMatchObject({ outcome: 'ok', conflicts: 0 });
      expect(parseStats(remoteFiles().get(PB)!.text).days).toEqual({ [D1]: { added: 25, removed: 0 } });
      expect((await recordOf(B.store, id, DEV_A))!.days).toEqual({ [D1]: { added: 400, removed: 0 }, [D2]: { added: 40, removed: 0 } });
    });
  }

  it('the store failing on a record (reading the records, or saving a merged one) is logged and the pass ends well', async () => {
    const { A, B, id, metas, sync, remoteFiles } = await twoDevices();
    await countWords(A.store, id, DEV_A, D1, 400);
    await sync(A);
    await countWords(B.store, id, DEV_A, D1, 900);
    await B.store.writeScene(id, metas[1]!, 'B’s new words.');
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(B.store, 'saveMergedStats').mockRejectedValue(new Error('the database is out of reach'));
    expect(await sync(B)).toMatchObject({ outcome: 'ok', conflicts: 0 });
    expect(remoteFiles().get(scenePath(metas[1]!.id))!.text).toContain('B’s new words.');
    expect(errors).toHaveBeenCalledTimes(1);
    vi.restoreAllMocks();
    expect(await sync(B)).toMatchObject({ outcome: 'ok', pushed: 1 });
    expect(parseStats(remoteFiles().get(PA)!.text).days).toEqual({ [D1]: { added: 900, removed: 0 } });
  });

  it('when the storage’s project.json is refused, a record counted here is still pushed and none is pulled', async () => {
    const { A, B, id, sync, remoteFiles } = await twoDevices();
    await countWords(B.store, id, DEV_B, D1, 25);
    await sync(B);
    await countWords(A.store, id, DEV_A, D1, 400);
    const newer = { ...(await A.store.loadManifest(id)), formatVersion: 3 };
    remoteFiles().set('project.json', { text: JSON.stringify(newer), revision: 'x2', modified: '' });
    expect(await sync(A)).toMatchObject({ outcome: 'ok', pulled: 0, pushed: 1, problem: 'remote-format' });
    expect(remoteFiles().get(PA)!.text).toBe(text(DEV_A, { [D1]: { added: 400, removed: 0 } }));
    expect(await row(A, id, PB)).toBeUndefined();
  });

  it('nothing else under stats/ is the app’s: a stray file in the storage is not pulled, and one in the store is not pushed', async () => {
    const { A, id, sync, remoteFiles } = await twoDevices();
    remoteFiles().set('stats/notes.txt', { text: 'mine', revision: 'n1', modified: '' });
    remoteFiles().set('stats/k3j4h5g6f7d8.md', { text: 'mine', revision: 'n2', modified: '' });
    await A.store.writeRawFile(id, 'stats/todo.txt', 'local stray');
    expect(await sync(A)).toMatchObject({ pulled: 0, pushed: 0, conflicts: 0 });
    expect((await A.store.filePaths(id)).filter(isStatsPath)).toEqual([]);
    expect(remoteFiles().has('stats/todo.txt')).toBe(false);
    expect(remoteFiles().get('stats/notes.txt')!.text).toBe('mine');
  });
});

describe('goals through sync', () => {
  it('goals set on two devices both land; the same goal changed on both keeps this device’s, with its sentence', async () => {
    const { A, B, id, sync } = await twoDevices();
    await A.store.setGoals(id, { target: 80000 }, D1);
    await B.store.setGoals(id, { daily: 500 }, D2);
    expect((await sync(A)).clashes).toEqual([]);
    expect((await sync(B)).clashes).toEqual([]);
    await sync(A);
    for (const d of [A, B]) expect(goalsOf(await d.store.loadManifest(id))).toEqual({ target: 80000, daily: 500, dailySince: D2 });
    await A.store.setGoals(id, { target: 90000 }, D2);
    await B.store.setGoals(id, { target: 70000 }, D2);
    await sync(A);
    expect((await sync(B)).clashes).toEqual(['The book’s target was changed on both devices. It keeps this device’s target.']);
    await sync(A);
    for (const d of [A, B]) expect(goalsOf(await d.store.loadManifest(id)).target).toBe(70000);
  });
});

// A MemoryBacking is one storage: used only as a type above.
export type { MemoryBacking };
