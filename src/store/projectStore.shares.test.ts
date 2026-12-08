// Step 11, T1 (preflight F3, F4, F8): share records in the store. A record is not the writer's
// text: it is read with care, merged by rule with what is stored, never kept in History, never a
// conflict for the writer, and never deleted.
import { describe, expect, it } from 'vitest';
import { NotFoundError, ProjectStore, ShareNotSavedError } from './projectStore';
import { hasActiveLink, parseShareRecord, serializeShareRecord, timeAfter } from '../share/shareRecord';
import type { ShareRecord } from '../share/types';
import { sharePath } from '../project/paths';

const S1 = 'k3j4h5g6f7d8';
const S2 = 'zz9yy8xx7ww6';
const S3 = 'aa1bb2cc3dd4';
const t = (n: number) => `2026-12-05T10:${String(n).padStart(2, '0')}:00.000Z`;

function record(id: string, over: Partial<ShareRecord> = {}): ShareRecord {
  return {
    id,
    what: { kind: 'book' },
    title: 'The Salt Road',
    where: 'gdocs',
    access: 'view',
    link: `https://docs.google.com/document/d/fake-doc-${id}/edit`,
    remoteId: `fake-doc-${id}`,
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

let n = 0;
async function fresh(kind: 'novel' | 'screenplay' = 'novel') {
  const store = new ProjectStore(`shares-${Date.now()}-${n++}`);
  await store.open();
  const m = await store.createProject('The Salt Road', kind);
  const row = async (path: string) => store.db.files.get([m.id, path]);
  /** Everything the history database holds, as text: no part of a share record may ever be in it. */
  const history = async () => JSON.stringify([await store.history.db.versions.toArray(), await store.history.db.texts.toArray()]);
  return { store, id: m.id, row, history };
}

describe('listShares', () => {
  it('a book that has shared nothing has no record, and no file is made by asking', async () => {
    const { store, id } = await fresh();
    const before = await store.listFiles(id);
    expect(await store.listShares(id)).toEqual([]);
    expect(await store.listFiles(id)).toEqual(before);
    expect(before.map((f) => f.path)).toEqual(['project.json']);
  });

  it('lists the records newest first, without those removed from the list, and nothing else of the book', async () => {
    const { store, id } = await fresh();
    const scene = await store.createScene(id, null, 'One');
    await store.writeScene(id, scene, 'Words in a scene.');
    await store.saveShare(id, record(S1, { sharedAt: t(1), updatedAt: t(1) }));
    await store.saveShare(id, record(S2, { sharedAt: t(5), updatedAt: t(5) }));
    await store.saveShare(id, record(S3, { sharedAt: t(3), updatedAt: t(3), stoppedAt: t(4), removedAt: t(6) }));
    expect((await store.listShares(id)).map((r) => r.id)).toEqual([S2, S1]);
    expect((await store.listShares(id))[1]).toEqual(record(S1, { sharedAt: t(1), updatedAt: t(1) }));
    // The removed record is still in the book: records are never deleted (D12).
    expect(parseShareRecord((await store.listFiles(id)).find((f) => f.path === sharePath(S3))!.text)!.removedAt).toBe(t(6));
  });

  it('never throws for a record it cannot read, and leaves it out: plain words, a record of another id, a stray file', async () => {
    const { store, id } = await fresh();
    await store.saveShare(id, record(S1));
    await store.writeRawFile(id, sharePath(S2), 'Just some words.');
    await store.writeRawFile(id, sharePath(S3), serializeShareRecord(record(S1)));
    await store.writeRawFile(id, 'shares/readme.md', serializeShareRecord(record(S2)));
    expect((await store.listShares(id)).map((r) => r.id)).toEqual([S1]);
  });

  it('F8: what reaches a screen has been through the reader: a crafted link or id is not in it', async () => {
    const { store, id } = await fresh();
    const crafted = serializeShareRecord(record(S1)).replace(/^link: .*$/m, 'link: "javascript:alert(1)"').replace(/^remoteId: .*$/m, 'remoteId: "x/../../y"');
    await store.writeRawFile(id, sharePath(S1), crafted);
    expect(await store.listShares(id)).toEqual([record(S1, { link: null, remoteId: null })]);
  });
});

describe('saveShare', () => {
  it('writes shares/<id>.md, as a change to be pushed, and nothing else: no scene, no note, no project.json change, no version', async () => {
    const { store, id, row, history } = await fresh();
    const scene = await store.createScene(id, null, 'One');
    await store.writeScene(id, scene, 'Words in a scene.');
    const before = new Map((await store.listFiles(id)).map((f) => [f.path, f.text]));
    const saved = await store.saveShare(id, record(S1));
    expect(saved).toEqual(record(S1));
    const after = new Map((await store.listFiles(id)).map((f) => [f.path, f.text]));
    expect([...after.keys()].filter((p) => !before.has(p))).toEqual([sharePath(S1)]);
    for (const [path, text] of before) expect(after.get(path), path).toBe(text);
    expect(after.get(sharePath(S1))).toBe(serializeShareRecord(record(S1)));
    expect(await row(sharePath(S1))).toMatchObject({ dirty: true, remoteRev: null, localRev: 1 });
    expect(await history()).not.toContain('fake-doc');
    expect(await store.db.sceneIndex.where('projectId').equals(id).count()).toBe(1);
  });

  it('merges with what is stored, in one step, so a second tab’s change is not lost (F4)', async () => {
    const { store, id, history } = await fresh();
    await store.saveShare(id, record(S1));
    // Tab one stops the link; tab two, still holding the record as first saved, changes the access.
    await store.saveShare(id, record(S1, { stoppedAt: t(4), updatedAt: t(4) }));
    const merged = await store.saveShare(id, record(S1, { access: 'comment', accessChangedAt: t(6), updatedAt: t(6) }));
    expect(merged).toEqual(record(S1, { stoppedAt: t(4), access: 'comment', accessChangedAt: t(6), updatedAt: t(6) }));
    expect(await store.listShares(id)).toEqual([merged]);
    // A new link made after the stop shows as active again (D16).
    const again = await store.saveShare(id, record(S1, { link: 'https://docs.google.com/document/d/fake-doc-2/edit', remoteId: 'fake-doc-2', linkCreatedAt: t(8), updatedAt: t(8) }));
    expect([again.stoppedAt, again.remoteId, again.access]).toEqual([null, 'fake-doc-2', 'comment']);
    // No earlier state of the record is kept anywhere but the file itself.
    expect(await history()).not.toContain('fake-doc');
    expect(await store.listConflicts(id)).toEqual([]);
  });

  it('keeps the keys of a later build that the stored record holds', async () => {
    const { store, id } = await fresh();
    await store.writeRawFile(id, sharePath(S1), serializeShareRecord({ ...record(S1), extra: { expires: 'never' } }));
    const saved = await store.saveShare(id, record(S1, { stoppedAt: t(3), updatedAt: t(3) }));
    expect(saved.extra).toEqual({ expires: 'never' });
    expect((await store.listFiles(id)).find((f) => f.path === sharePath(S1))!.text).toContain('expires: never');
  });

  it('saving a record that says nothing new writes nothing', async () => {
    const { store, id, row } = await fresh();
    await store.saveShare(id, record(S1, { stoppedAt: t(4), updatedAt: t(4) }));
    const was = await row(sharePath(S1));
    expect(await store.saveShare(id, record(S1))).toEqual(record(S1, { stoppedAt: t(4), updatedAt: t(4) }));
    expect(await row(sharePath(S1))).toEqual(was);
  });

  it('writes over a stored file that is not a readable record', async () => {
    const { store, id, history } = await fresh();
    await store.writeRawFile(id, sharePath(S1), 'Just some words with fake-doc in them.');
    expect(await store.saveShare(id, record(S1))).toEqual(record(S1));
    expect(await store.listShares(id)).toEqual([record(S1)]);
    expect(await history()).not.toContain('fake-doc');
  });

  // Review I3: the copy was shared on a device whose clock runs 15 minutes ahead, and synced here.
  describe('times that do not move forward (a fast clock elsewhere)', () => {
    const ahead = () => record(S1, { sharedAt: t(15), updatedAt: t(15), linkCreatedAt: t(15), accessChangedAt: t(15) });

    it('a stop stamped earlier than the stored link’s time still stops it: the time is lifted to just after the link', async () => {
      const { store, id } = await fresh();
      await store.saveShare(id, ahead());
      const saved = await store.saveShare(id, { ...ahead(), stoppedAt: t(5), updatedAt: t(5) });
      expect(saved.stoppedAt).toBe('2026-12-05T10:15:00.001Z');
      expect(hasActiveLink(saved)).toBe(false);
      expect(await store.listShares(id)).toEqual([saved]);
      // The same for the copy's deletion and for removing the entry.
      const gone = await store.saveShare(id, { ...saved, copyDeletedAt: t(6), removedAt: t(7), updatedAt: t(7) });
      expect([gone.copyDeletedAt, gone.removedAt]).toEqual(['2026-12-05T10:15:00.001Z', '2026-12-05T10:15:00.001Z']);
      expect(await store.listShares(id)).toEqual([]);
    });

    it('a new link stamped earlier than the stored link’s time is in the list all the same: saved with newLink, its time is lifted past every stored time', async () => {
      const { store, id } = await fresh();
      await store.saveShare(id, ahead());
      await store.saveShare(id, { ...ahead(), stoppedAt: t(16), updatedAt: t(16) });
      const next = { ...ahead(), link: 'https://docs.google.com/document/d/fake-doc-2/edit', remoteId: 'fake-doc-2', permissionId: 'fake-perm-2', linkCreatedAt: t(7), updatedAt: t(7) };
      const saved = await store.saveShare(id, next, { newLink: true });
      expect([saved.remoteId, saved.link, saved.permissionId, saved.stoppedAt]).toEqual(['fake-doc-2', next.link, 'fake-perm-2', null]);
      expect(saved.linkCreatedAt).toBe('2026-12-05T10:16:00.001Z');
      expect(hasActiveLink(saved)).toBe(true);
      expect(await store.listShares(id)).toEqual([saved]);
      // And a stop of that new link, stamped with this device's slow clock, stands.
      const stopped = await store.saveShare(id, { ...saved, stoppedAt: t(8), updatedAt: t(8) });
      expect(hasActiveLink(stopped)).toBe(false);
    });

    it('a record whose link would be dropped without a word is refused instead: ShareNotSavedError, nothing written', async () => {
      const { store, id, row } = await fresh();
      await store.saveShare(id, ahead());
      const was = await row(sharePath(S1));
      const next = { ...ahead(), link: 'https://docs.google.com/document/d/fake-doc-2/edit', remoteId: 'fake-doc-2', linkCreatedAt: t(7), updatedAt: t(7) };
      await expect(store.saveShare(id, next)).rejects.toBeInstanceOf(ShareNotSavedError);
      await expect(store.saveShare(id, next)).rejects.not.toThrow(/fake-doc|docs\.google/);
      expect(await row(sharePath(S1))).toEqual(was);
    });

    // T1 re-review N1: Google already allows comments; a list that still says "view" would be a lie.
    it('Change access stamped earlier than the stored access time is refused instead of merged away: ShareNotSavedError, nothing written', async () => {
      const { store, id, row } = await fresh();
      await store.saveShare(id, ahead());
      const was = await row(sharePath(S1));
      const next: ShareRecord = { ...ahead(), access: 'comment', accessChangedAt: t(5), updatedAt: t(5) };
      await expect(store.saveShare(id, next)).rejects.toBeInstanceOf(ShareNotSavedError);
      expect(await row(sharePath(S1))).toEqual(was);
      // Stamped as screens stamp a change (timeAfter), the same change is saved.
      const at = timeAfter(ahead(), new Date(t(5)));
      const saved = await store.saveShare(id, { ...ahead(), access: 'comment', accessChangedAt: at, updatedAt: at });
      expect([saved.access, saved.accessChangedAt]).toEqual(['comment', '2026-12-05T10:15:00.001Z']);
      // A change that leaves the access as the stored record has it is not refused.
      const stopped = await store.saveShare(id, { ...saved, stoppedAt: t(6), updatedAt: t(6) });
      expect([stopped.access, hasActiveLink(stopped)]).toEqual(['comment', false]);
    });
  });

  it('review M1: a merged record that would not read back is refused, and the stored one stays', async () => {
    const { store, id, row } = await fresh();
    const big = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`k${i}`, 'x'.repeat(1000)]));
    await store.writeRawFile(id, sharePath(S1), serializeShareRecord({ ...record(S1), extra: big }));
    const was = await row(sharePath(S1));
    const more = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`m${i}`, 'y'.repeat(1000)]));
    await expect(store.saveShare(id, { ...record(S1, { stoppedAt: t(3), updatedAt: t(3) }), extra: more })).rejects.toThrow();
    expect(await row(sharePath(S1))).toEqual(was);
  });

  it('refuses an id the app could not have made, and a book that is not here, writing nothing', async () => {
    const { store, id } = await fresh();
    for (const bad of ['', 'short', 'K3J4H5G6F7D8', '../../etc/x', 'k3j4h5g6f7d8/x']) {
      await expect(store.saveShare(id, record(bad))).rejects.toThrow();
    }
    expect(await store.filePaths(id)).toEqual(['project.json']);
    await expect(store.saveShare('nosuchbook00', record(S1))).rejects.toBeInstanceOf(NotFoundError);
    expect(await store.db.files.where('projectId').equals('nosuchbook00').count()).toBe(0);
  });

  it('a record that would not read back as itself is refused before anything is written', async () => {
    const { store, id } = await fresh();
    await expect(store.saveShare(id, record(S1, { sharedAt: 'yesterday' }))).rejects.toThrow();
    await expect(store.saveShare(id, record(S1, { link: 'https://example.com/not-a-google-link' }))).rejects.toThrow();
    await expect(store.saveShare(id, record(S1, { remoteId: 'a/b' }))).rejects.toThrow();
    expect(await store.filePaths(id)).toEqual(['project.json']);
  });
});

describe('a share record and the sync support of the store', () => {
  it('a pull over a clean record keeps no version of the one it replaces (F4)', async () => {
    const { store, id, row, history } = await fresh();
    const first = serializeShareRecord(record(S1));
    expect(await store.applyPull(id, sharePath(S1), first, 'r1', null)).toBe(true);
    const mine = (await row(sharePath(S1)))!;
    const next = serializeShareRecord(record(S1, { stoppedAt: t(4), updatedAt: t(4) }));
    expect(await store.applyPull(id, sharePath(S1), next, 'r2', mine.localRev)).toBe(true);
    expect(await row(sharePath(S1))).toMatchObject({ text: next, remoteRev: 'r2', dirty: false });
    expect(await history()).not.toContain('fake-doc');
    // And never over a record changed here.
    await store.saveShare(id, record(S1, { removedAt: t(9), updatedAt: t(9) }));
    const dirty = (await row(sharePath(S1)))!;
    expect(await store.applyPull(id, sharePath(S1), first, 'r3', dirty.localRev)).toBe(false);
    expect((await row(sharePath(S1)))!.text).toBe(dirty.text);
  });

  it('a record is never removed because the storage lost it, and no version is kept of it', async () => {
    const { store, id, row, history } = await fresh();
    await store.applyPull(id, sharePath(S1), serializeShareRecord(record(S1)), 'r1', null);
    const mine = (await row(sharePath(S1)))!;
    expect(await store.applyRemoteDelete(id, sharePath(S1), mine.localRev)).toBe(false);
    expect(await row(sharePath(S1))).toEqual(mine);
    expect(await history()).not.toContain('fake-doc');
  });

  it('is never recorded or listed as a conflict, even when one is already in the table (F4)', async () => {
    const { store, id } = await fresh();
    await store.saveShare(id, record(S1));
    await store.recordConflict(id, sharePath(S1), serializeShareRecord(record(S1, { stoppedAt: t(2) })), 'r9');
    expect(await store.db.conflicts.count()).toBe(0);
    await store.db.conflicts.put({ projectId: id, path: sharePath(S1), remoteText: 'x', remoteRev: 'r9', detectedAt: t(1) });
    expect(await store.listConflicts(id)).toEqual([]);
  });

  it('saveMergedShare saves the merged record over the storage’s revision: to be pushed when it differs from the storage’s text, clean when it is that text', async () => {
    const { store, id, row, history } = await fresh();
    await store.saveShare(id, record(S1, { stoppedAt: t(4), updatedAt: t(4) }));
    const mine = (await row(sharePath(S1)))!;
    const theirs = serializeShareRecord(record(S1, { access: 'comment', accessChangedAt: t(6), updatedAt: t(6) }));
    const merged = serializeShareRecord(record(S1, { stoppedAt: t(4), access: 'comment', accessChangedAt: t(6), updatedAt: t(6) }));
    // Changed since the pass looked: refused.
    expect(await store.saveMergedShare(id, sharePath(S1), merged, mine.localRev - 1, { text: theirs, remoteRev: 'r7' })).toBe(false);
    expect(await row(sharePath(S1))).toEqual(mine);
    expect(await store.saveMergedShare(id, sharePath(S1), merged, mine.localRev, { text: theirs, remoteRev: 'r7' })).toBe(true);
    expect(await row(sharePath(S1))).toMatchObject({ text: merged, remoteRev: 'r7', dirty: true, pushing: null, localRev: mine.localRev + 1 });
    const now = (await row(sharePath(S1)))!;
    expect(await store.saveMergedShare(id, sharePath(S1), theirs, now.localRev, { text: theirs, remoteRev: 'r8' })).toBe(true);
    expect(await row(sharePath(S1))).toMatchObject({ text: theirs, remoteRev: 'r8', dirty: false });
    expect(await history()).not.toContain('fake-doc');
    // Only for a share record's path; a row that is gone is refused.
    await expect(store.saveMergedShare(id, 'manuscript/k3j4h5g6f7d8.md', merged, 1, { text: theirs, remoteRev: 'r7' })).rejects.toThrow();
    expect(await store.saveMergedShare(id, sharePath(S2), merged, 1, { text: theirs, remoteRev: 'r7' })).toBe(false);
  });

  it('recordsSnapshot holds the share records beside the word records, and nothing of the text', async () => {
    const { store, id } = await fresh();
    const scene = await store.createScene(id, null, 'One');
    await store.writeScene(id, scene, 'Words in a scene.');
    await store.saveShare(id, record(S1));
    await store.writeRawFile(id, 'stats/k3j4h5g6f7d8.json', '{}');
    expect((await store.recordsSnapshot(id)).files.map((f) => f.path).sort()).toEqual([sharePath(S1), 'stats/k3j4h5g6f7d8.json']);
  });

  it('a screenplay’s store holds a record like a novel’s (sharing is offered for novels only, on screen)', async () => {
    const { store, id } = await fresh('screenplay');
    await store.saveShare(id, record(S1));
    expect(await store.listShares(id)).toEqual([record(S1)]);
  });
});
