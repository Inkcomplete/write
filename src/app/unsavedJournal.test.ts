import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { JOURNAL_PREFIX, journalDrop, journalEdit, journalEntry, journalSaved, recoverBook, recoverUnsaved } from './unsavedJournal';
import { ProjectStore } from '../store/projectStore';
import { setBookLocks } from './bookLock';
import { memoryLocks } from './testing';
import type { SceneMeta } from '../project/types';

let n = 0;
let store: ProjectStore;
let pid: string;
let meta: SceneMeta;

beforeEach(async () => {
  store = new ProjectStore(`journal-test-${Date.now()}-${n++}`);
  await store.open();
  pid = (await store.createProject('P', 'novel')).id;
  meta = await store.createScene(pid, null, 'A');
  await store.writeScene(pid, meta, 'Stored.');
  meta = (await store.readScene(pid, meta.id)).meta;
});

afterEach(() => {
  vi.restoreAllMocks();
  setBookLocks(undefined);
});

const keyFor = (sceneId: string, projectId = pid) => `${JOURNAL_PREFIX}${projectId}/${sceneId}`;
const entry = (sceneId: string) => JSON.parse(localStorage.getItem(keyFor(sceneId)) ?? 'null');
const later = (iso: string, ms: number) => new Date(Date.parse(iso) + ms).toISOString();

describe('unsaved journal', () => {
  it('records each edit synchronously with its meta, body, time and token', () => {
    journalEdit(pid, { ...meta, title: 'New' }, 'Typed.', 1);
    expect(entry(meta.id)).toMatchObject({ meta: { id: meta.id, title: 'New' }, body: 'Typed.' });
    expect(Date.parse(entry(meta.id).at)).not.toBeNaN();
    expect(typeof entry(meta.id).token).toBe('string');
  });

  it('a confirmed save removes the entry only if no newer edit replaced it', () => {
    journalEdit(pid, meta, 'One.', 1);
    journalEdit(pid, meta, 'One. Two.', 2);
    journalSaved(pid, meta.id, 1);
    expect(entry(meta.id).body).toBe('One. Two.');
    journalSaved(pid, meta.id, 2);
    expect(entry(meta.id)).toBeNull();
  });

  it('keeps a newer entry dated after the save that just landed', async () => {
    journalEdit(pid, meta, 'One.', 1);
    journalEdit(pid, meta, 'One. Two.', 2);
    await store.writeScene(pid, meta, 'One.'); // save 1 lands after edit 2 was made
    journalSaved(pid, meta.id, 1);
    const stored = (await store.readScene(pid, meta.id)).meta.updated;
    expect(Date.parse(entry(meta.id).at)).toBeGreaterThanOrEqual(Date.parse(stored));
    expect(await recoverUnsaved(store)).toBe(1);
    expect((await store.readScene(pid, meta.id)).body).toBe('One. Two.');
  });

  it('drop removes the entry', () => {
    journalEdit(pid, meta, 'One.', 1);
    journalDrop(pid, meta.id);
    expect(entry(meta.id)).toBeNull();
  });

  it('recoverUnsaved applies a newer entry and removes it', async () => {
    localStorage.setItem(
      keyFor(meta.id),
      JSON.stringify({ meta: { ...meta, title: 'Saved late' }, body: 'Recovered.', at: later(meta.updated, 1000), token: 'x' }),
    );
    expect(await recoverUnsaved(store)).toBe(1);
    const scene = await store.readScene(pid, meta.id);
    expect(scene.body).toBe('Recovered.');
    expect(scene.meta.title).toBe('Saved late');
    expect(entry(meta.id)).toBeNull();
  });

  it('an entry from before writer-edited facts were tracked is still recovered, with no fact marked as edited', async () => {
    const { factsEdited: _absent, ...oldMeta } = { ...meta, facts: ['Mara: green eyes'] };
    localStorage.setItem(
      keyFor(meta.id),
      JSON.stringify({ meta: oldMeta, body: 'Recovered.', at: later(meta.updated, 1000), token: 'x' }),
    );
    expect(journalEntry(pid, meta.id)?.meta.factsEdited).toEqual([]);
    expect(await recoverUnsaved(store)).toBe(1);
    const scene = await store.readScene(pid, meta.id);
    expect(scene.body).toBe('Recovered.');
    expect(scene.meta.facts).toEqual(['Mara: green eyes']);
    expect(scene.meta.factsEdited).toEqual([]);
  });

  it('a malformed factsEdited makes the entry unreadable rather than half-applied', async () => {
    localStorage.setItem(
      keyFor(meta.id),
      JSON.stringify({ meta: { ...meta, factsEdited: 'yes' }, body: 'x', at: later(meta.updated, 1000), token: 'x' }),
    );
    expect(await recoverUnsaved(store)).toBe(0);
    expect((await store.readScene(pid, meta.id)).body).toBe('Stored.');
  });

  it('a change only to which facts the writer edited counts as a difference while a write was in flight', async () => {
    await store.writeScene(pid, { ...meta, facts: ['a'] }, 'Stored.');
    const stored = (await store.readScene(pid, meta.id)).meta;
    localStorage.setItem(
      keyFor(meta.id),
      JSON.stringify({ meta: { ...stored, factsEdited: ['a'] }, body: 'Stored.', at: later(stored.updated, -1000), token: 'x', duringWrite: true }),
    );
    expect(await recoverUnsaved(store)).toBe(1);
    expect((await store.readScene(pid, meta.id)).meta.factsEdited).toEqual(['a']);
  });

  it('recoverUnsaved ignores and removes an entry older than the stored scene', async () => {
    localStorage.setItem(
      keyFor(meta.id),
      JSON.stringify({ meta, body: 'Old.', at: later(meta.updated, -1000), token: 'x' }),
    );
    expect(await recoverUnsaved(store)).toBe(0);
    expect((await store.readScene(pid, meta.id)).body).toBe('Stored.');
    expect(entry(meta.id)).toBeNull();
  });

  it('recoverUnsaved removes entries for missing scenes and projects, and malformed entries', async () => {
    const at = later(meta.updated, 1000);
    const gone = await store.createScene(pid, null, 'Gone');
    await store.trash(pid, gone.id);
    localStorage.setItem(keyFor(gone.id), JSON.stringify({ meta: gone, body: 'x', at, token: 'x' }));
    localStorage.setItem(keyFor(meta.id, 'zzzzzzzzzzzz'), JSON.stringify({ meta, body: 'x', at, token: 'x' }));
    localStorage.setItem(`${JOURNAL_PREFIX}bad`, '{not json');
    localStorage.setItem(keyFor(meta.id), JSON.stringify({ meta: { id: meta.id }, body: 'x', at, token: 'x' }));
    localStorage.setItem('unrelated', 'kept');
    expect(await recoverUnsaved(store)).toBe(0);
    expect(Object.keys(localStorage)).toEqual(['unrelated']);
    expect((await store.readScene(pid, meta.id)).body).toBe('Stored.');
  });

  it('does nothing, without throwing, when localStorage fails', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError');
    });
    expect(() => journalEdit(pid, meta, 'x', 1)).not.toThrow();
    expect(() => journalSaved(pid, meta.id, 1)).not.toThrow();
    expect(() => journalDrop(pid, meta.id)).not.toThrow();
    await expect(recoverUnsaved(store)).resolves.toBe(0);
  });

  it('does nothing when localStorage itself is unavailable', async () => {
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError');
    });
    expect(() => journalEdit(pid, meta, 'x', 1)).not.toThrow();
    await expect(recoverUnsaved(store)).resolves.toBe(0);
  });

  it('a failed journal write clears the old entry, so a later save never revives stale text', async () => {
    journalEdit(pid, meta, 'v1', 1);
    const realSet = Storage.prototype.setItem;
    let sets = 0;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k: string, v: string) {
      if (++sets === 1) throw new DOMException('full', 'QuotaExceededError');
      return realSet.call(this, k, v);
    });
    journalEdit(pid, meta, 'v2', 2); // quota: not journaled
    expect(entry(meta.id)).toBeNull();
    await store.writeScene(pid, meta, 'v2'); // save 2 lands
    journalSaved(pid, meta.id, 2);
    expect(await recoverUnsaved(store)).toBe(0);
    expect((await store.readScene(pid, meta.id)).body).toBe('v2');
  });

  it('a landed save removes an older entry of this tab and leaves another tab\'s entry undated', () => {
    journalEdit(pid, meta, 'v1', 1);
    journalSaved(pid, meta.id, 3); // a later save of this tab landed: v1 is stale
    expect(entry(meta.id)).toBeNull();

    const foreign = { meta, body: 'theirs', at: '2026-01-01T00:00:00.000Z', token: 'othertab:9' };
    localStorage.setItem(keyFor(meta.id), JSON.stringify(foreign));
    journalSaved(pid, meta.id, 3);
    expect(entry(meta.id)).toEqual(foreign);
  });

  it('an edit made while a write was in flight is recovered even if that write stamped later', async () => {
    journalEdit(pid, meta, 'v1 v2', 2, true); // typed while save 1 was being written
    await new Promise((r) => setTimeout(r, 5));
    await store.writeScene(pid, meta, 'v1'); // save 1 commits, stamped after the edit; the tab dies here
    expect(await recoverUnsaved(store)).toBe(1);
    expect((await store.readScene(pid, meta.id)).body).toBe('v1 v2');
  });

  it('an in-flight edit whose text is already stored is not rewritten', async () => {
    journalEdit(pid, meta, 'Stored.', 2, true);
    await new Promise((r) => setTimeout(r, 5));
    await store.writeScene(pid, meta, 'Stored.');
    expect(await recoverUnsaved(store)).toBe(0);
    expect(entry(meta.id)).toBeNull();
  });
  it('recoverUnsaved leaves alone the entries of a book another tab has open, and recovers the rest', async () => {
    const locks = memoryLocks();
    setBookLocks(locks);
    const other = (await store.createProject('Other', 'novel')).id;
    const theirs = await store.createScene(other, null, 'B');
    const at = later(meta.updated, 60_000);
    localStorage.setItem(keyFor(meta.id), JSON.stringify({ meta, body: 'Mine.', at, token: 'x' }));
    const open = JSON.stringify({ meta: theirs, body: 'Being typed.', at, token: 'y' });
    localStorage.setItem(keyFor(theirs.id, other), open);
    locks.held.add(`inkcomplete:book:${other}`); // the other tab
    expect(await recoverUnsaved(store)).toBe(1);
    expect((await store.readScene(pid, meta.id)).body).toBe('Mine.');
    expect(entry(meta.id)).toBeNull();
    expect((await store.readScene(other, theirs.id)).body).toBe('');
    expect(localStorage.getItem(keyFor(theirs.id, other))).toBe(open);
  });
  it('recoverBook applies only that book\'s entries', async () => {
    const other = (await store.createProject('Other', 'novel')).id;
    const theirs = await store.createScene(other, null, 'B');
    const at = later(meta.updated, 60_000);
    localStorage.setItem(keyFor(meta.id), JSON.stringify({ meta, body: 'Mine.', at, token: 'x' }));
    const kept = JSON.stringify({ meta: theirs, body: 'Theirs.', at, token: 'y' });
    localStorage.setItem(keyFor(theirs.id, other), kept);
    expect(await recoverBook(store, pid)).toBe(1);
    expect((await store.readScene(pid, meta.id)).body).toBe('Mine.');
    expect(entry(meta.id)).toBeNull();
    expect(localStorage.getItem(keyFor(theirs.id, other))).toBe(kept);
  });
});
