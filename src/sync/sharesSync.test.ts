// Step 11, T1 (plan Task 4; preflight F4, F14, F32): the share records, shares/<id>.md, through
// sync. A record is carried after the book's text, merged by rule when two devices changed it,
// never a conflict for the writer, never kept in History and never deleted. Nothing a record does
// can fail or hold up the sync of the writer's text.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OfflineError } from '../storage/types';
import { ProjectStore } from '../store/projectStore';
import { hasActiveLink, parseShareRecord, serializeShareRecord } from '../share/shareRecord';
import type { ShareRecord } from '../share/types';
import { sharePath } from '../project/paths';
import { openRemoteProject } from './syncEngine';
import { body, device, row, TestProvider, twoDevices } from './testing/syncHarness';

const S1 = 'k3j4h5g6f7d8';
const S2 = 'zz9yy8xx7ww6';
const P1 = sharePath(S1);
const t = (n: number) => `2026-12-05T10:${String(n).padStart(2, '0')}:00.000Z`;

function record(id: string, over: Partial<ShareRecord> = {}): ShareRecord {
  return {
    id,
    what: { kind: 'book' },
    title: 'The Salt Road',
    where: 'gdocs',
    access: 'view',
    link: 'https://docs.google.com/document/d/fake-doc-1/edit',
    remoteId: 'fake-doc-1',
    permissionId: 'fake-perm-1',
    fileName: 'The Salt Road.docx',
    options: { sceneTitles: true, notes: false, paper: 'a4', cover: false },
    sharedAt: t(0),
    updatedAt: t(0),
    linkCreatedAt: t(0),
    accessChangedAt: t(0),
    stoppedAt: null,
    copyDeletedAt: null,
    removedAt: null,
    ...over,
  };
}
const relinked = (at: string): Partial<ShareRecord> => ({ link: 'https://docs.google.com/document/d/fake-doc-2/edit', remoteId: 'fake-doc-2', permissionId: 'fake-perm-2', linkCreatedAt: at, updatedAt: at });
const text = (over: Partial<ShareRecord> = {}) => serializeShareRecord(record(S1, over));

afterEach(() => vi.restoreAllMocks());

/** Every call a device's provider made on a path under shares/, as `op path`. */
function shareCalls(d: { provider: TestProvider }): string[] {
  const log: string[] = [];
  const earlier = d.provider.hook;
  d.provider.hook = async (op, path) => {
    await earlier?.(op, path);
    if (path !== undefined && path.startsWith('shares/')) log.push(`${op} ${path}`);
  };
  return log;
}

/** A share record is nowhere but in its own file: not a conflict, not a version, not in the trash. */
async function noTraces(d: { store: ProjectStore }, id: string) {
  expect(await d.store.listConflicts(id)).toEqual([]);
  expect(await d.store.db.conflicts.where('projectId').equals(id).count()).toBe(0);
  const kept = JSON.stringify([await d.store.history.db.versions.toArray(), await d.store.history.db.texts.toArray()]);
  expect(kept).not.toMatch(/shares\/|fake-doc|fake-perm/);
  expect((await d.store.trashIndex(id)).filter((e) => e.path.startsWith('shares/'))).toEqual([]);
  expect((await d.store.filePaths(id)).filter((p) => p.startsWith('trash/'))).toEqual([]);
}

/** Two devices that both hold the record as first shared, in step with the storage. */
async function shared() {
  const all = await twoDevices();
  const { A, B, id, sync } = all;
  await A.store.saveShare(id, record(S1));
  await sync(A);
  await sync(B);
  expect(await B.store.listShares(id)).toEqual([record(S1)]);
  return all;
}

/** Both devices sync until neither moves anything. */
async function settle(all: Awaited<ReturnType<typeof twoDevices>>) {
  const { A, B, sync } = all;
  for (let i = 0; i < 6; i++) {
    const [a, b] = [await sync(A), await sync(B)];
    expect([a.outcome, b.outcome, a.conflicts, b.conflicts]).toEqual(['ok', 'ok', 0, 0]);
    if (!a.pushed && !a.pulled && !b.pushed && !b.pulled) return;
  }
  throw new Error('never settled');
}

describe('a book that has shared nothing', () => {
  for (const kind of ['novel', 'screenplay'] as const) {
    it(`a ${kind}: no record is made, asked for or listed by syncing`, async () => {
      const { A, B, id, metas, sync, remoteFiles } = await twoDevices(2, kind);
      const calls = [...shareCalls(A), ...shareCalls(B)];
      const records = vi.spyOn(A.store, 'recordsSnapshot');
      await A.store.writeScene(id, metas[0]!, 'New words.');
      expect(await sync(A)).toMatchObject({ outcome: 'ok', pushed: 1, conflicts: 0 });
      await sync(B);
      expect(calls).toEqual([]);
      expect(records).not.toHaveBeenCalled();
      expect([...remoteFiles().keys()].filter((p) => p.startsWith('shares'))).toEqual([]);
      expect((await A.store.filePaths(id)).concat(await B.store.filePaths(id)).filter((p) => p.startsWith('shares'))).toEqual([]);
    });
  }
});

describe('a share record travels', () => {
  it('made on one device, it reaches the storage and the other device, after the book’s text and project.json', async () => {
    const { A, B, id, metas, sync, remoteFiles } = await twoDevices();
    await A.store.saveShare(id, record(S1));
    await A.store.writeScene(id, metas[0]!, 'New words.');
    await A.store.createScene(id, null, 'Three');
    const order: string[] = [];
    A.provider.hook = (op, path) => void (op === 'write' && order.push(path!.split('/')[0]!));
    expect(await sync(A)).toMatchObject({ outcome: 'ok', conflicts: 0 });
    expect(order.at(-1)).toBe('shares');
    expect(order.indexOf('project.json')).toBeLessThan(order.indexOf('shares'));
    expect(remoteFiles().get(P1)!.text).toBe(text());
    expect(await row(A, id, P1)).toMatchObject({ dirty: false, remoteRev: remoteFiles().get(P1)!.revision });
    const pass = await sync(B);
    expect(pass).toMatchObject({ outcome: 'ok', conflicts: 0 });
    // The pull is counted, so a list on screen knows to read again (F15).
    expect(pass.pulled).toBeGreaterThanOrEqual(1);
    expect(await B.store.listShares(id)).toEqual([record(S1)]);
    expect(await row(B, id, P1)).toMatchObject({ dirty: false, text: text() });
    for (const d of [A, B]) await noTraces(d, id);
    expect(await sync(A)).toMatchObject({ pushed: 0, pulled: 0 });
    expect(await sync(B)).toMatchObject({ pushed: 0, pulled: 0 });
  });

  it('a change on one device (stopped) replaces the clean record on the other, and no version of the older record is kept', async () => {
    const all = await shared();
    const { A, B, id, sync } = all;
    await A.store.saveShare(id, record(S1, { stoppedAt: t(5), updatedAt: t(5) }));
    await sync(A);
    expect(await sync(B)).toMatchObject({ outcome: 'ok', pulled: 1, conflicts: 0 });
    expect((await B.store.listShares(id))[0]!.stoppedAt).toBe(t(5));
    for (const d of [A, B]) await noTraces(d, id);
  });

  it('opening the book on a new device brings its records; one that cannot be read or fetched never stops the book from opening', async () => {
    const all = await shared();
    const { A, id, ref, backing, sync, remoteFiles } = all;
    await A.store.saveShare(id, record(S2, { sharedAt: t(2), updatedAt: t(2) }));
    await sync(A);
    remoteFiles().set(sharePath('aa1bb2cc3dd4'), { text: 'Not a record at all.', revision: 'hand-1', modified: '' });
    const C = await device(backing);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const real = C.provider.read.bind(C.provider);
    C.provider.read = async (project, path) => {
      if (path === sharePath(S2)) throw new Error('boom');
      return real(project, path);
    };
    const opened = await openRemoteProject(C.store, C.provider, ref);
    expect(opened).toBe(id);
    expect(errors).toHaveBeenCalledTimes(1);
    expect((await C.store.listShares(id)).map((r) => r.id)).toEqual([S1]);
    expect(await body(C, id, all.metas[0]!.id)).toBe('Opening words of scene 1.');
    C.provider.read = real;
    await sync(C);
    expect((await C.store.listShares(id)).map((r) => r.id)).toEqual([S2, S1]);
    await noTraces(C, id);
  });
});

describe('two devices change one share record: merged by rule, never a conflict', () => {
  it('updated on A and stopped on B: stopped, on both devices and in the storage', async () => {
    const all = await shared();
    const { A, B, id, sync, remoteFiles } = all;
    await A.store.saveShare(id, record(S1, { updatedAt: t(7) }));
    await B.store.saveShare(id, record(S1, { stoppedAt: t(4), updatedAt: t(4) }));
    expect(await sync(A)).toMatchObject({ outcome: 'ok', pushed: 1, conflicts: 0 });
    const pass = await sync(B);
    expect(pass).toMatchObject({ outcome: 'ok', conflicts: 0, pushed: 1 });
    expect(pass.pulled).toBeGreaterThanOrEqual(1);
    await settle(all);
    const want = record(S1, { stoppedAt: t(4), updatedAt: t(7) });
    for (const d of [A, B]) {
      expect(await d.store.listShares(id)).toEqual([want]);
      expect(await row(d, id, P1)).toMatchObject({ dirty: false, text: serializeShareRecord(want) });
      await noTraces(d, id);
    }
    expect(remoteFiles().get(P1)!.text).toBe(serializeShareRecord(want));
    expect(hasActiveLink(want)).toBe(false);
  });

  it('stopped on B, then made again with a new link on A (D16): active, with A’s link', async () => {
    const all = await shared();
    const { A, B, id, sync, remoteFiles } = all;
    await B.store.saveShare(id, record(S1, { stoppedAt: t(4), updatedAt: t(4) }));
    await A.store.saveShare(id, record(S1, relinked(t(6))));
    await sync(B);
    await sync(A);
    await settle(all);
    for (const d of [A, B]) {
      const [r] = await d.store.listShares(id);
      expect([r!.link, r!.remoteId, r!.permissionId, r!.linkCreatedAt, r!.stoppedAt]).toEqual(['https://docs.google.com/document/d/fake-doc-2/edit', 'fake-doc-2', 'fake-perm-2', t(6), null]);
      expect(hasActiveLink(r!)).toBe(true);
      expect((await row(d, id, P1))!.text).toBe(remoteFiles().get(P1)!.text);
      await noTraces(d, id);
    }
  });

  it('F32: removed from the list on A, made again with a new link on B: the entry is in the list on both, active', async () => {
    const all = await shared();
    const { A, B, id, sync } = all;
    await A.store.saveShare(id, record(S1, { stoppedAt: t(3), updatedAt: t(3) }));
    await sync(A);
    await sync(B);
    await A.store.saveShare(id, record(S1, { stoppedAt: t(3), removedAt: t(4), updatedAt: t(4) }));
    expect(await A.store.listShares(id)).toEqual([]);
    await B.store.saveShare(id, record(S1, { stoppedAt: t(3), ...relinked(t(6)) }));
    await sync(A);
    await sync(B);
    await settle(all);
    for (const d of [A, B]) {
      const [r] = await d.store.listShares(id);
      expect([r!.removedAt, r!.stoppedAt, r!.remoteId]).toEqual([null, null, 'fake-doc-2']);
      expect(hasActiveLink(r!)).toBe(true);
      await noTraces(d, id);
    }
  });

  it('a key of a later build changed in the storage is taken by a device with no change of its own, never written back over', async () => {
    const all = await shared();
    const { A, B, id, sync, remoteFiles } = all;
    const withKey = (value: string) => serializeShareRecord({ ...record(S1), extra: { expires: value } });
    remoteFiles().set(P1, { text: withKey('2027-01-01'), revision: 'later-1', modified: '' });
    for (const d of [A, B]) expect(await sync(d)).toMatchObject({ outcome: 'ok', pushed: 0, pulled: 1, conflicts: 0 });
    remoteFiles().set(P1, { text: withKey('2027-06-01'), revision: 'later-2', modified: '' });
    for (const d of [A, B]) {
      expect(await sync(d)).toMatchObject({ outcome: 'ok', pushed: 0, pulled: 1, conflicts: 0 });
      expect((await d.store.listShares(id))[0]!.extra).toEqual({ expires: '2027-06-01' });
    }
    expect(remoteFiles().get(P1)!.revision).toBe('later-2');
    // Changed here as well: this device's change is merged in, and the later build's key is still the storage's.
    remoteFiles().set(P1, { text: withKey('2027-09-01'), revision: 'later-3', modified: '' });
    await A.store.saveShare(id, record(S1, { stoppedAt: t(5), updatedAt: t(5) }));
    await settle(all);
    for (const d of [A, B]) {
      const [r] = await d.store.listShares(id);
      expect([r!.stoppedAt, r!.extra]).toEqual([t(5), { expires: '2027-06-01' }]);
    }
  });

  it('review I2: two devices that hold a later build’s keys in different orders settle, and write nothing back and forth', async () => {
    const all = await shared();
    const { A, B, id, sync, remoteFiles } = all;
    const base = (await row(A, id, P1))!.text;
    const ordered = (keys: string) => base.replace('---\nShared', `${keys}---\nShared`);
    // Each device first read the record from a different later build.
    await A.store.writeRawFile(id, P1, ordered('password: x\nexpiresAt: y\n'));
    await B.store.writeRawFile(id, P1, ordered('expiresAt: y\npassword: x\n'));
    await settle(all);
    const rev = remoteFiles().get(P1)!.revision;
    for (let round = 0; round < 3; round++) {
      for (const d of [A, B]) expect(await sync(d)).toMatchObject({ outcome: 'ok', pushed: 0, pulled: 0 });
    }
    expect(remoteFiles().get(P1)!.revision).toBe(rev);
    for (const d of [A, B]) expect((await d.store.listShares(id))[0]!.extra).toEqual({ expiresAt: 'y', password: 'x' });
  });

  it('review M4: a copy here that cannot be read is not pushed to a storage that has none', async () => {
    const { A, id, sync, remoteFiles } = await twoDevices();
    await A.store.writeRawFile(id, P1, 'Somebody typed over this file.');
    for (let i = 0; i < 2; i++) expect(await sync(A)).toMatchObject({ outcome: 'ok', pushed: 0, conflicts: 0 });
    expect(remoteFiles().has(P1)).toBe(false);
  });

  it('the record is saved again while its merge is under way: nothing is lost, the next pass finishes', async () => {
    const all = await shared();
    const { A, B, id, sync } = all;
    await A.store.saveShare(id, record(S1, { access: 'comment', accessChangedAt: t(3), updatedAt: t(3) }));
    await sync(A);
    await B.store.saveShare(id, record(S1, { updatedAt: t(5) }));
    B.provider.onRead = { path: P1, run: async () => void (await B.store.saveShare(id, record(S1, { stoppedAt: t(6), updatedAt: t(6) }))) };
    expect(await sync(B)).toMatchObject({ outcome: 'ok', conflicts: 0 });
    await settle(all);
    const want = record(S1, { access: 'comment', accessChangedAt: t(3), stoppedAt: t(6), updatedAt: t(6) });
    for (const d of [A, B]) expect(await d.store.listShares(id)).toEqual([want]);
  });

  it('a push whose answer was lost is taken for what it is on the next pass, not for another device’s change', async () => {
    const all = await shared();
    const { A, B, id, sync, remoteFiles } = all;
    await A.store.saveShare(id, record(S1, { stoppedAt: t(5), updatedAt: t(5) }));
    A.provider.hook = (op, path) => {
      if (op === 'write' && path === P1) A.provider.failAfterNext(new OfflineError('lost'));
    };
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    await sync(A);
    A.provider.hook = null;
    expect(errors).toHaveBeenCalled();
    expect(parseShareRecord(remoteFiles().get(P1)!.text)!.stoppedAt).toBe(t(5));
    expect((await row(A, id, P1))!.dirty).toBe(true);
    expect(await sync(A)).toMatchObject({ outcome: 'ok', conflicts: 0 });
    expect(await row(A, id, P1)).toMatchObject({ dirty: false, remoteRev: remoteFiles().get(P1)!.revision });
    await settle(all);
    expect((await B.store.listShares(id))[0]!.stoppedAt).toBe(t(5));
  });
});

describe('a share record that cannot be read (F8, F14): never a conflict, never a throw', () => {
  const junk = 'Somebody typed over this file.\n';

  it('the storage’s copy cannot be read and this device’s can: this device’s is written over it, changed here or not', async () => {
    for (const changedHere of [true, false]) {
      const all = await shared();
      const { A, B, id, sync, remoteFiles } = all;
      if (changedHere) await A.store.saveShare(id, record(S1, { stoppedAt: t(5), updatedAt: t(5) }));
      remoteFiles().set(P1, { text: junk, revision: `junk-${changedHere}`, modified: '' });
      expect(await sync(A)).toMatchObject({ outcome: 'ok', pushed: 1, conflicts: 0 });
      const want = changedHere ? text({ stoppedAt: t(5), updatedAt: t(5) }) : text();
      expect(remoteFiles().get(P1)!.text).toBe(want);
      expect(await row(A, id, P1)).toMatchObject({ dirty: false, text: want });
      await settle(all);
      expect((await row(B, id, P1))!.text).toBe(want);
      for (const d of [A, B]) await noTraces(d, id);
    }
  });

  it('a cut-off write in the storage (an empty file) never replaces a record: the record is put back', async () => {
    const all = await shared();
    const { A, id, sync, remoteFiles } = all;
    remoteFiles().set(P1, { text: '', revision: 'cut-1', modified: '' });
    expect(await sync(A)).toMatchObject({ outcome: 'ok', pushed: 1, conflicts: 0 });
    expect(remoteFiles().get(P1)!.text).toBe(text());
    expect(await A.store.listShares(id)).toEqual([record(S1)]);
  });

  it('this device’s copy cannot be read and the storage’s can: the storage’s is taken, with no version kept of what it replaces', async () => {
    const all = await shared();
    const { A, B, id, sync, remoteFiles } = all;
    await B.store.saveShare(id, record(S1, { stoppedAt: t(5), updatedAt: t(5) }));
    await sync(B);
    await A.store.writeRawFile(id, P1, junk);
    const pass = await sync(A);
    expect(pass).toMatchObject({ outcome: 'ok', pushed: 0, conflicts: 0 });
    expect(pass.pulled).toBe(1);
    expect(await row(A, id, P1)).toMatchObject({ dirty: false, text: remoteFiles().get(P1)!.text, remoteRev: remoteFiles().get(P1)!.revision });
    expect((await A.store.listShares(id))[0]!.stoppedAt).toBe(t(5));
    for (const d of [A, B]) await noTraces(d, id);
  });

  it('neither copy can be read: both are left as they are, pass after pass; nothing is pushed, recorded or thrown', async () => {
    const all = await shared();
    const { A, id, sync, remoteFiles } = all;
    await A.store.writeRawFile(id, P1, junk);
    remoteFiles().set(P1, { text: 'Other junk.\n', revision: 'junk-9', modified: '' });
    for (let i = 0; i < 2; i++) expect(await sync(A)).toMatchObject({ outcome: 'ok', pushed: 0, pulled: 0, conflicts: 0 });
    expect((await row(A, id, P1))!.text).toBe(junk);
    expect(remoteFiles().get(P1)!.text).toBe('Other junk.\n');
    expect(await A.store.listShares(id)).toEqual([]);
    await noTraces(A, id);
  });

  it('a record written into the storage by hand that cannot be read is carried as it is, and listed nowhere', async () => {
    const all = await twoDevices();
    const { A, B, id, sync, remoteFiles } = all;
    remoteFiles().set(P1, { text: junk, revision: 'hand-1', modified: '' });
    for (const d of [A, B]) {
      expect(await sync(d)).toMatchObject({ outcome: 'ok', conflicts: 0, pushed: 0 });
      expect(await d.store.listShares(id)).toEqual([]);
      await noTraces(d, id);
    }
    // A crafted one is listed without what the reader refuses (F8).
    remoteFiles().set(sharePath(S2), { text: serializeShareRecord(record(S2)).replace(/^link: .*$/m, 'link: "javascript:alert(1)"'), revision: 'hand-2', modified: '' });
    await sync(A);
    expect(await A.store.listShares(id)).toEqual([record(S2, { link: null })]);
  });

  it('anything else under shares/ is not the app’s: never pushed, pulled or removed, here or in the storage', async () => {
    const all = await shared();
    const { A, id, sync, remoteFiles } = all;
    await A.store.writeRawFile(id, 'shares/readme.md', 'mine');
    remoteFiles().set('shares/notes.txt', { text: 'theirs', revision: 'n1', modified: '' });
    remoteFiles().set('shares/The Salt Road.md', { text: 'theirs', revision: 'n2', modified: '' });
    for (let i = 0; i < 2; i++) expect(await sync(A)).toMatchObject({ outcome: 'ok', pushed: 0, pulled: 0, conflicts: 0 });
    expect(remoteFiles().has('shares/readme.md')).toBe(false);
    expect(remoteFiles().get('shares/notes.txt')!.text).toBe('theirs');
    expect((await A.store.filePaths(id)).filter((p) => p.startsWith('shares/')).sort()).toEqual([P1, 'shares/readme.md']);
  });
});

describe('a share record is never deleted (D12)', () => {
  it('removed from the storage by hand: each device keeps its record, and the first to sync puts it back', async () => {
    const all = await shared();
    const { A, B, id, sync, remoteFiles } = all;
    remoteFiles().delete(P1);
    expect(await sync(B)).toMatchObject({ outcome: 'ok', pushed: 1, conflicts: 0 });
    expect(remoteFiles().get(P1)!.text).toBe(text());
    await settle(all);
    for (const d of [A, B]) {
      expect(await d.store.listShares(id)).toEqual([record(S1)]);
      await noTraces(d, id);
    }
  });

  it('an older copy put back in the storage (by a device that had not yet synced) never takes a record back in time: the newer link stays', async () => {
    const all = await shared();
    const { A, B, id, sync, remoteFiles } = all;
    // A makes a new link and syncs; B has not synced since the first share.
    await A.store.saveShare(id, record(S1, relinked(t(6))));
    await sync(A);
    expect(await row(A, id, P1)).toMatchObject({ dirty: false });
    // The record is removed from the storage by hand; B, still holding the first copy, puts that back.
    remoteFiles().delete(P1);
    expect(await sync(B)).toMatchObject({ outcome: 'ok', pushed: 1 });
    expect(parseShareRecord(remoteFiles().get(P1)!.text)!.remoteId).toBe('fake-doc-1');
    // A holds the newer record, unchanged since its last sync: it keeps it, and writes it over the older copy.
    expect(await sync(A)).toMatchObject({ outcome: 'ok', pushed: 1, conflicts: 0 });
    expect((await A.store.listShares(id))[0]).toEqual(record(S1, relinked(t(6))));
    await settle(all);
    for (const d of [A, B]) expect((await d.store.listShares(id))[0]).toEqual(record(S1, relinked(t(6))));
    expect(parseShareRecord(remoteFiles().get(P1)!.text)!.remoteId).toBe('fake-doc-2');
  });

  it('a removal noted for a record (the app never makes one) is dropped: nothing is removed from the storage', async () => {
    const all = await shared();
    const { A, id, sync, remoteFiles } = all;
    const rev = remoteFiles().get(P1)!.revision;
    await A.store.db.tombstones.put({ projectId: id, path: P1, remoteRev: rev });
    expect(await sync(A)).toMatchObject({ outcome: 'ok', conflicts: 0 });
    expect(remoteFiles().get(P1)!.revision).toBe(rev);
    expect((await A.store.syncSnapshot(id)).tombstones).toEqual([]);
    expect(await A.store.listShares(id)).toEqual([record(S1)]);
  });

  it('“Remove from this list” travels as a change of the record: gone from both lists, the file still in the book', async () => {
    const all = await shared();
    const { A, B, id, sync, remoteFiles } = all;
    await A.store.saveShare(id, record(S1, { stoppedAt: t(3), removedAt: t(4), updatedAt: t(4) }));
    await sync(A);
    await sync(B);
    for (const d of [A, B]) {
      expect(await d.store.listShares(id)).toEqual([]);
      expect(parseShareRecord((await row(d, id, P1))!.text)!.removedAt).toBe(t(4));
    }
    expect(remoteFiles().has(P1)).toBe(true);
  });
});

describe('nothing a share record does can fail the sync of the text', () => {
  it('the storage fails on a record: the pass still ends well, the text is synced, and the next pass carries the record', async () => {
    const all = await shared();
    const { A, B, id, metas, sync, remoteFiles } = all;
    await A.store.saveShare(id, record(S1, { stoppedAt: t(5), updatedAt: t(5) }));
    await A.store.writeScene(id, metas[0]!, 'New words.');
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    for (const failure of [new Error('boom'), new OfflineError('down')]) {
      A.provider.hook = (op, path) => {
        if (path === P1 && op === 'write') throw failure;
      };
      expect(await sync(A)).toMatchObject({ outcome: 'ok', conflicts: 0 });
    }
    A.provider.hook = null;
    expect(errors).toHaveBeenCalledTimes(2);
    // Nothing logged holds the record or its link.
    expect(JSON.stringify(errors.mock.calls.map((c) => String(c[0])))).not.toMatch(/fake-doc|docs\.google/);
    expect(remoteFiles().get(`manuscript/${metas[0]!.id}.md`)!.text).toContain('New words.');
    expect(parseShareRecord(remoteFiles().get(P1)!.text)!.stoppedAt).toBeNull();
    await sync(B);
    expect(await body(B, id, metas[0]!.id)).toBe('New words.');
    expect(await sync(A)).toMatchObject({ outcome: 'ok', pushed: 1 });
    expect(parseShareRecord(remoteFiles().get(P1)!.text)!.stoppedAt).toBe(t(5));
  });

  it('the store fails on a record (its merge cannot be saved): the pass still ends well and the text is synced', async () => {
    const all = await shared();
    const { A, B, id, metas, sync } = all;
    await B.store.saveShare(id, record(S1, { stoppedAt: t(5), updatedAt: t(5) }));
    await sync(B);
    await A.store.saveShare(id, record(S1, { updatedAt: t(7) }));
    await A.store.writeScene(id, metas[0]!, 'New words.');
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(A.store, 'saveMergedShare').mockRejectedValue(new Error('the database said no'));
    expect(await sync(A)).toMatchObject({ outcome: 'ok', pushed: 1, conflicts: 0 });
    expect(errors).toHaveBeenCalledTimes(1);
    vi.restoreAllMocks();
    await sync(B);
    expect(await body(B, id, metas[0]!.id)).toBe('New words.');
    await settle(all);
    expect(await A.store.listShares(id)).toEqual([record(S1, { stoppedAt: t(5), updatedAt: t(7) })]);
  });

  it('a storage whose project.json this version refuses: nothing of a record is pulled, and its own change is still pushed', async () => {
    const all = await shared();
    const { A, B, id, sync, remoteFiles } = all;
    await B.store.saveShare(id, record(S2, { sharedAt: t(2), updatedAt: t(2) }));
    await sync(B);
    await A.store.saveShare(id, record(S1, { stoppedAt: t(5), updatedAt: t(5) }));
    const manifest = JSON.parse(remoteFiles().get('project.json')!.text) as Record<string, unknown>;
    remoteFiles().set('project.json', { text: JSON.stringify({ ...manifest, formatVersion: 99 }), revision: 'x2', modified: '' });
    expect(await sync(A)).toMatchObject({ outcome: 'ok', problem: 'remote-format', conflicts: 0 });
    expect((await A.store.listShares(id)).map((r) => r.id)).toEqual([S1]);
    expect(parseShareRecord(remoteFiles().get(P1)!.text)!.stoppedAt).toBe(t(5));
  });
});
