import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { History, isQuotaError } from './history';
import { shouldKeepWhileWriting } from './policy';
import { HistoryDb } from './historyDb';
import { HISTORY_CANNOT_KEEP, HISTORY_THINNED, historyNoticeText, useHistoryNotice } from './notice';
import { serializeSceneFile } from '../project/sceneFile';
import type { SceneMeta } from '../project/types';

let n = 0;
function fresh(): { history: History; db: HistoryDb } {
  const db = new HistoryDb(`history-test-${Date.now()}-${n++}`);
  return { history: new History(db), db };
}

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const T0 = new Date('2027-03-10T12:00:00.000Z');
const at = (ms: number) => new Date(T0.getTime() + ms);

const meta = (title: string): SceneMeta => ({
  id: 'scene0000001',
  title,
  synopsis: '',
  status: 'to-write',
  pov: '',
  place: '',
  wordTarget: null,
  updated: '',
  facts: [],
  factsEdited: [],
});
const scene = (body: string, title = 'Low water') => serializeSceneFile(meta(title), body);
const P = 'book00000001';
const PATH = 'manuscript/scene0000001.md';
const ITEM = 'scene0000001';

const quota = () => new DOMException('The quota has been exceeded.', 'QuotaExceededError');

beforeEach(() => useHistoryNotice.setState({ notice: null, dismissed: false }));
afterEach(() => vi.restoreAllMocks());

describe('the history database', () => {
  it('is its own database at version 1 with the versions, their texts apart, and the two other tables', async () => {
    const { db } = fresh();
    await db.open();
    expect(db.verno).toBe(1);
    expect(db.tables.map((t) => t.name).sort()).toEqual(['batches', 'texts', 'trashed', 'versions']);
    expect(db.texts.schema.primKey.name).toBe('id');
    expect(db.texts.schema.indexes.map((i) => i.name)).toEqual(expect.arrayContaining(['projectId', '[projectId+itemId]']));
    expect(db.versions.schema.indexes.map((i) => i.name)).toEqual(expect.arrayContaining(['[projectId+itemId]', 'projectId']));
    expect(db.trashed.schema.primKey.name).toBe('[projectId+path]');
    expect(db.batches.schema.primKey.name).toBe('id');
  });
});

describe('version texts are kept apart from the rows that list them', () => {
  it('a version row holds no text; its text is under the same id', async () => {
    const { history, db } = fresh();
    const v = (await history.keep(P, PATH, scene('one'), 'writing', 'Low water', T0))!;
    expect(await db.versions.get(v.id)).toEqual(v);
    expect(await db.texts.get(v.id)).toEqual({ id: v.id, projectId: P, itemId: ITEM, text: scene('one') });
  });

  it('listing, sizing, thinning and asking for the newest version never read a text', async () => {
    const { history, db } = fresh();
    for (let i = 0; i < 5; i++) await history.keep(P, PATH, scene(`version ${i}`), 'writing', 'Low water', at(-3 * DAY + i * MIN));
    const reads = [
      vi.spyOn(db.texts, 'get'),
      vi.spyOn(db.texts, 'bulkGet'),
      vi.spyOn(db.texts, 'toArray'),
      vi.spyOn(db.texts, 'each'),
      vi.spyOn(db.texts, 'where'),
      vi.spyOn(db.texts, 'toCollection'),
    ];
    expect(await history.listVersions(P, ITEM)).toHaveLength(5);
    expect((await history.historySize(P)).versions).toBe(5);
    expect((await history.historySize(P, ITEM)).versions).toBe(5);
    expect((await history.newestVersion(P, ITEM))!.at).toBe(at(-3 * DAY + 4 * MIN).toISOString());
    expect((await history.thin(P, T0)).removed).toBe(4);
    for (const read of reads) expect(read).not.toHaveBeenCalled();
  });

  it('thinning, clearing and deleting a book remove the texts with their versions', async () => {
    const { history, db } = fresh();
    for (let i = 0; i < 5; i++) await history.keep(P, PATH, scene(`version ${i}`), 'writing', 'Low water', at(-3 * DAY + i * MIN));
    await history.keep(P, 'bible/entry0000001.md', 'entry', 'writing', 'Mara', T0);
    const other = (await history.keep('other0book01', PATH, scene('other'), 'writing', 'Low water', T0))!;
    await history.thin(P, T0);
    expect(await db.texts.count()).toBe(3);
    await history.clearHistory(P, ITEM);
    expect(await db.texts.count()).toBe(2);
    await history.keep(P, PATH, scene('again'), 'writing', 'Low water', T0);
    await history.clearHistory(P);
    expect((await db.texts.toArray()).map((t) => t.id)).toEqual([other.id]);
    await history.deleteBook('other0book01');
    expect(await db.texts.count()).toBe(0);
  });

  it('a text left with no version (should one ever be) goes when its item or book is cleared', async () => {
    const { history, db } = fresh();
    await db.texts.add({ id: 'orphan000001', projectId: P, itemId: ITEM, text: 'left behind' });
    await db.texts.add({ id: 'orphan000002', projectId: P, itemId: 'entry0000001', text: 'left behind' });
    await history.clearHistory(P, ITEM);
    expect((await db.texts.toArray()).map((t) => t.id)).toEqual(['orphan000002']);
    await history.deleteBook(P);
    expect(await db.texts.count()).toBe(0);
  });

  it('a version whose text is gone reads as gone', async () => {
    const { history, db } = fresh();
    const v = (await history.keep(P, PATH, scene('one'), 'writing', 'Low water', T0))!;
    await db.texts.delete(v.id);
    expect(await history.readVersion(v.id)).toBeNull();
  });
});

describe('keep', () => {
  it('stores the whole file text with its item, path, reason, title, words and bytes', async () => {
    const { history } = fresh();
    const text = scene('The river dropped. Mara waited — café.\n\n![A heron](images/abcdefabcdef.jpg)');
    const v = await history.keep(P, PATH, text, 'writing', 'Low water', T0);
    expect(v).toMatchObject({ projectId: P, itemId: ITEM, path: PATH, at: T0.toISOString(), reason: 'writing', title: 'Low water', marked: false, words: 6 });
    expect(v!.bytes).toBe(new TextEncoder().encode(text).length);
    expect(await history.readVersion(v!.id)).toEqual({ version: v, text });
    expect(await history.listVersions(P, ITEM)).toEqual([v]);
  });

  it('does not store a text equal to the newest version of the item, and gives that version back', async () => {
    const { history } = fresh();
    const a = await history.keep(P, PATH, scene('one'), 'writing', 'Low water', T0);
    const again = await history.keep(P, PATH, scene('one'), 'pull', 'Low water', at(MIN));
    expect(again).toEqual(a);
    expect(await history.listVersions(P, ITEM)).toHaveLength(1);
  });

  it('compares with the newest version only', async () => {
    const { history } = fresh();
    await history.keep(P, PATH, scene('one'), 'writing', 'Low water', T0);
    await history.keep(P, PATH, scene('two'), 'writing', 'Low water', at(MIN));
    await history.keep(P, PATH, scene('one'), 'writing', 'Low water', at(2 * MIN));
    const list = await history.listVersions(P, ITEM);
    expect(list).toHaveLength(3);
    expect((await history.readVersion(list[0]!.id))!.text).toBe(scene('one'));
  });

  it('lists by item, not path: the versions follow a scene into the trash and back, newest first', async () => {
    const { history } = fresh();
    await history.keep(P, PATH, scene('one'), 'writing', 'Low water', T0);
    await history.keep(P, 'trash/scene0000001.md', scene('two'), 'remote-delete', 'Low water', at(MIN));
    await history.keep(P, 'manuscript/scene0000002.md', scene('other'), 'writing', 'Other', at(2 * MIN));
    const list = await history.listVersions(P, ITEM);
    expect(list.map((v) => v.path)).toEqual(['trash/scene0000001.md', PATH]);
    expect(await history.listVersions('another0book', ITEM)).toEqual([]);
  });

  it('keeps project.json under the item id project.json, with no words', async () => {
    const { history } = fresh();
    const v = await history.keep(P, 'project.json', '{"formatVersion":1,"title":"The Salt Road"}', 'pull', 'The Salt Road', T0);
    expect(v).toMatchObject({ itemId: 'project.json', words: 0 });
    expect(await history.listVersions(P, 'project.json')).toHaveLength(1);
  });

  it('keeps nothing for a note event or a picture (notes are write-once; pictures have no history)', async () => {
    const { history } = fresh();
    expect(await history.keep(P, 'notes/abcdefabcdef.md', 'note', 'writing', '', T0)).toBeNull();
    expect(await history.keep(P, 'images/abcdefabcdef.jpg', 'x', 'writing', '', T0)).toBeNull();
    expect(await history.keep(P, 'trash/abcdefabcdef.png', 'x', 'writing', '', T0)).toBeNull();
    expect((await history.historySize(P)).versions).toBe(0);
  });

  it('newestVersion gives the item’s newest version, or null', async () => {
    const { history } = fresh();
    expect(await history.newestVersion(P, ITEM)).toBeNull();
    await history.keep(P, PATH, scene('one'), 'writing', 'Low water', T0);
    const two = await history.keep(P, 'trash/scene0000001.md', scene('two'), 'pull', 'Low water', at(MIN));
    await history.keep(P, 'manuscript/scene0000002.md', scene('other'), 'writing', 'Other', at(2 * MIN));
    expect(await history.newestVersion(P, ITEM)).toEqual(two);
  });

  it('two versions kept in the same millisecond keep their order', async () => {
    const { history } = fresh();
    await history.keep(P, PATH, scene('one'), 'writing', 'Low water', T0);
    await history.keep(P, PATH, scene('two'), 'assistant', 'Low water', T0);
    const list = await history.listVersions(P, ITEM);
    expect(list.map((v) => v.reason)).toEqual(['assistant', 'writing']);
    expect(list[0]!.at > list[1]!.at).toBe(true);
  });
});

describe('markVersion', () => {
  it('marks and unmarks a version; an unknown id is ignored', async () => {
    const { history } = fresh();
    const v = (await history.keep(P, PATH, scene('one'), 'writing', 'Low water', T0))!;
    await history.markVersion(v.id, true);
    expect((await history.listVersions(P, ITEM))[0]!.marked).toBe(true);
    await history.markVersion(v.id, false);
    expect((await history.listVersions(P, ITEM))[0]!.marked).toBe(false);
    await expect(history.markVersion('no-such-id', true)).resolves.toBeUndefined();
    expect(await history.readVersion('no-such-id')).toBeNull();
  });
});

describe('lastKept: when an item last had a version kept, for the keeping rules (T1 review M3)', () => {
  it('is the newest version and its time', async () => {
    const { history } = fresh();
    expect(await history.lastKept(P, ITEM, T0)).toBeNull();
    const v = (await history.keep(P, PATH, scene('one'), 'assistant', 'Low water', T0))!;
    expect(await history.lastKept(P, ITEM, at(MIN))).toEqual({ version: v, keptAt: T0 });
  });

  it('a newest version dated after now: the time is when this session last kept one, or not known', async () => {
    const { history, db } = fresh();
    // Kept while the device's clock was three days ahead.
    await history.keep(P, PATH, scene('ahead'), 'writing', 'Low water', at(3 * DAY));
    // A new session (a page load) with the clock put right: no time is known, so the rule keeps once…
    const later = new History(db);
    expect((await later.lastKept(P, ITEM, T0))!.keptAt).toBeNull();
    const v = (await later.keep(P, PATH, scene('now'), 'writing', 'Low water', T0))!;
    // …stamped after the newest so the order holds, and from then on the session's own time counts.
    expect(Date.parse(v.at)).toBe(at(3 * DAY).getTime() + 1);
    expect((await later.lastKept(P, ITEM, at(MIN)))!.keptAt).toEqual(T0);
    expect(shouldKeepWhileWriting((await later.lastKept(P, ITEM, at(9 * MIN)))!.keptAt, at(9 * MIN))).toBe(false);
    expect(shouldKeepWhileWriting((await later.lastKept(P, ITEM, at(10 * MIN)))!.keptAt, at(10 * MIN))).toBe(true);
  });
});

describe('thin', () => {
  it('removes by the bands, never a kept version, never the newest of an item, and says how many', async () => {
    const { history } = fresh();
    const lone = (await history.keep(P, 'bible/entry0000001.md', 'old entry', 'writing', 'Mara', at(-90 * DAY)))!;
    // Three versions in one hour two days ago, the oldest marked.
    const a = (await history.keep(P, PATH, scene('a'), 'writing', 'Low water', at(-2 * DAY - 50 * MIN)))!;
    await history.markVersion(a.id, true);
    await history.keep(P, PATH, scene('b'), 'writing', 'Low water', at(-2 * DAY - 40 * MIN));
    const c = (await history.keep(P, PATH, scene('c'), 'writing', 'Low water', at(-2 * DAY - 30 * MIN)))!;
    expect(await history.thin(P, T0)).toEqual({ removed: 1 });
    expect((await history.listVersions(P, ITEM)).map((v) => v.id)).toEqual([c.id, a.id]);
    expect((await history.listVersions(P, 'entry0000001')).map((v) => v.id)).toEqual([lone.id]);
  });

  it('keeps the book under its cap, oldest unmarked first', async () => {
    const { history, db } = fresh();
    for (let i = 0; i < 5; i++) await history.keep(P, PATH, scene(`version ${i}`), 'writing', 'Low water', at(i * MIN));
    const cap = Math.floor(new TextEncoder().encode(scene('version 0')).length * 2.5);
    const capped = new History(db, { capBytes: cap });
    const { removed } = await capped.thin(P, at(10 * MIN));
    expect(removed).toBe(3);
    expect((await history.historySize(P)).bytes).toBeLessThanOrEqual(cap);
    const left = await history.listVersions(P, ITEM);
    expect((await history.readVersion(left[0]!.id))!.text).toBe(scene('version 4'));
    expect((await history.readVersion(left[1]!.id))!.text).toBe(scene('version 3'));
    expect(useHistoryNotice.getState().notice).toBeNull();
  });

  it('when kept versions alone pass the cap, removes none of them and raises no notice: versions are still kept (T2 M6)', async () => {
    const { history, db } = fresh();
    const big = (await history.keep(P, PATH, scene('x'.repeat(200)), 'writing', 'Low water', T0))!;
    await history.markVersion(big.id, true);
    await history.keep(P, PATH, scene('newer'), 'writing', 'Low water', at(MIN));
    const newer = (await history.newestVersion(P, ITEM))!;
    expect(big.bytes).toBeGreaterThan(newer.bytes + 10);
    expect(await new History(db, { capBytes: newer.bytes + 10 }).thin(P, at(2 * MIN))).toEqual({ removed: 0 });
    expect((await history.listVersions(P, ITEM)).map((v) => v.id)).toEqual([newer.id, big.id]);
    expect(useHistoryNotice.getState().notice).toBeNull();
  });

  it('only touches the book it is asked about', async () => {
    const { history, db } = fresh();
    await history.keep('other0book01', PATH, scene('x'.repeat(100)), 'writing', 'Low water', T0);
    await history.keep('other0book01', PATH, scene('y'.repeat(100)), 'writing', 'Low water', at(MIN));
    await new History(db, { capBytes: 50 }).thin(P, at(2 * MIN));
    expect(await history.listVersions('other0book01', ITEM)).toHaveLength(2);
  });

  it('runs after keep at most once an hour per book', async () => {
    const { history } = fresh();
    const thin = vi.spyOn(history, 'thin');
    await history.keep(P, PATH, scene('1'), 'writing', 'Low water', T0);
    expect(thin).toHaveBeenCalledTimes(1);
    await history.keep(P, PATH, scene('2'), 'writing', 'Low water', at(30 * MIN));
    expect(thin).toHaveBeenCalledTimes(1);
    await history.keep('other0book01', PATH, scene('2'), 'writing', 'Low water', at(31 * MIN));
    expect(thin).toHaveBeenCalledTimes(2);
    await history.keep(P, PATH, scene('3'), 'writing', 'Low water', at(61 * MIN));
    expect(thin).toHaveBeenCalledTimes(3);
  });

  it('a thinning that fails does not fail the keep', async () => {
    const { history } = fresh();
    vi.spyOn(history, 'thin').mockRejectedValue(new Error('broken'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const v = await history.keep(P, PATH, scene('1'), 'writing', 'Low water', T0);
    expect(v).not.toBeNull();
  });
});

describe('when the browser refuses a history write (constraint 3)', () => {
  it('thins, retries once, keeps the version and says the oldest were removed', async () => {
    const { history, db } = fresh();
    for (let i = 0; i < 6; i++) await history.keep(P, PATH, scene(`old ${i}`), 'writing', 'Low water', at(i * MIN));
    const add = db.versions.add.bind(db.versions);
    const spy = vi.spyOn(db.versions, 'add').mockRejectedValueOnce(quota()).mockImplementation(add);
    const thin = vi.spyOn(history, 'thin');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const v = await history.keep(P, PATH, scene('new'), 'writing', 'Low water', at(10 * MIN));
    expect(v).not.toBeNull();
    expect(spy).toHaveBeenCalledTimes(2);
    expect(thin).toHaveBeenCalledTimes(1);
    const list = await history.listVersions(P, ITEM);
    expect(list.length).toBeLessThan(7);
    expect((await history.readVersion(list[0]!.id))!.text).toBe(scene('new'));
    expect(useHistoryNotice.getState().notice).toBe('thinned');
  });

  it('an error that is not about space thins by the bands only: nothing recent is given up for it', async () => {
    const { history, db } = fresh();
    for (let i = 0; i < 6; i++) await history.keep(P, PATH, scene(`old ${i}`), 'writing', 'Low water', at(i * MIN));
    const add = db.versions.add.bind(db.versions);
    vi.spyOn(db.versions, 'add').mockRejectedValueOnce(new Error('The transaction was closed')).mockImplementation(add);
    const thin = vi.spyOn(history, 'thin');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await history.keep(P, PATH, scene('new'), 'writing', 'Low water', at(10 * MIN))).not.toBeNull();
    expect(thin).toHaveBeenCalledTimes(1);
    expect(thin.mock.calls[0]![2]).toEqual({ refused: false });
    expect(await history.listVersions(P, ITEM)).toHaveLength(7);
    expect(useHistoryNotice.getState().notice).toBeNull();
  });

  it('knows the browser’s out-of-space error, bare or wrapped by Dexie', () => {
    expect(isQuotaError(quota())).toBe(true);
    expect(isQuotaError({ name: 'AbortError', inner: quota() })).toBe(true);
    expect(isQuotaError(new Error('no'))).toBe(false);
    expect(isQuotaError(null)).toBe(false);
  });

  it('when the retry is refused too, resolves without throwing and says versions can no longer be kept', async () => {
    const { history, db } = fresh();
    await history.keep(P, PATH, scene('old'), 'writing', 'Low water', T0);
    const spy = vi.spyOn(db.versions, 'add').mockRejectedValue(quota());
    const thin = vi.spyOn(history, 'thin');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(history.keep(P, PATH, scene('new'), 'writing', 'Low water', at(MIN))).resolves.toBeNull();
    expect(spy).toHaveBeenCalledTimes(2);
    expect(thin).toHaveBeenCalledTimes(1);
    expect(useHistoryNotice.getState().notice).toBe('cannot-keep');
  });

  it('when the database is out of reach, resolves without throwing and says so', async () => {
    const broken = new Proxy(
      {},
      {
        get() {
          throw new Error('The history database cannot be opened');
        },
      },
    ) as HistoryDb;
    const history = new History(broken);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(history.keep(P, PATH, scene('new'), 'writing', 'Low water', T0)).resolves.toBeNull();
    expect(useHistoryNotice.getState().notice).toBe('cannot-keep');
  });
});

describe('clearHistory, historySize, deleteBook', () => {
  async function twoBooks(history: History) {
    await history.keep(P, PATH, scene('a'), 'writing', 'Low water', T0);
    await history.keep(P, PATH, scene('b'), 'writing', 'Low water', at(MIN));
    await history.keep(P, 'bible/entry0000001.md', 'entry', 'writing', 'Mara', at(2 * MIN));
    await history.keep('other0book01', PATH, scene('c'), 'writing', 'Low water', at(3 * MIN));
  }

  it('historySize counts the versions and their bytes, for the book or one item', async () => {
    const { history } = fresh();
    await twoBooks(history);
    const enc = (s: string) => new TextEncoder().encode(s).length;
    expect(await history.historySize(P)).toEqual({ versions: 3, bytes: enc(scene('a')) + enc(scene('b')) + enc('entry') });
    expect(await history.historySize(P, ITEM)).toEqual({ versions: 2, bytes: enc(scene('a')) + enc(scene('b')) });
  });

  it('clears one item, marked versions too, and nothing else', async () => {
    const { history } = fresh();
    await twoBooks(history);
    await history.markVersion((await history.listVersions(P, ITEM))[0]!.id, true);
    await history.clearHistory(P, ITEM);
    expect(await history.listVersions(P, ITEM)).toEqual([]);
    expect(await history.listVersions(P, 'entry0000001')).toHaveLength(1);
    expect(await history.listVersions('other0book01', ITEM)).toHaveLength(1);
  });

  it('clears a book: its versions and its replaces, not where its trash came from, not another book', async () => {
    const { history, db } = fresh();
    await twoBooks(history);
    await db.trashed.put({ projectId: P, path: 'trash/scene0000009.md', at: T0.toISOString(), parentId: null, afterId: null });
    await db.batches.put({ id: 'batch1', projectId: P, at: T0.toISOString(), find: 'a', replace: 'b', matchCase: false, wholeWords: false, items: [] });
    await db.batches.put({ id: 'batch2', projectId: 'other0book01', at: T0.toISOString(), find: 'a', replace: 'b', matchCase: false, wholeWords: false, items: [] });
    await history.clearHistory(P);
    expect((await history.historySize(P)).versions).toBe(0);
    expect(await db.batches.toArray()).toEqual([expect.objectContaining({ id: 'batch2' })]);
    expect(await db.trashed.count()).toBe(1);
    expect((await history.historySize('other0book01')).versions).toBe(1);
  });

  it('deleteBook removes every row of the book in all three tables, and only that book', async () => {
    const { history, db } = fresh();
    await twoBooks(history);
    await db.trashed.put({ projectId: P, path: 'trash/scene0000009.md', at: T0.toISOString(), parentId: null, afterId: null });
    await db.trashed.put({ projectId: 'other0book01', path: 'trash/scene0000009.md', at: T0.toISOString(), parentId: null, afterId: null });
    await db.batches.put({ id: 'batch1', projectId: P, at: T0.toISOString(), find: 'a', replace: 'b', matchCase: false, wholeWords: false, items: [] });
    await history.deleteBook(P);
    expect((await history.historySize(P)).versions).toBe(0);
    expect(await db.trashed.where('projectId').equals(P).count()).toBe(0);
    expect(await db.batches.where('projectId').equals(P).count()).toBe(0);
    expect(await db.trashed.where('projectId').equals('other0book01').count()).toBe(1);
    expect((await history.historySize('other0book01')).versions).toBe(1);
  });
});

describe('listRemoved', () => {
  it('lists an item whose text removed on another device equals its newest version (T1 review I1)', async () => {
    const { history } = fresh();
    const written = (await history.keep(P, PATH, scene('typed, then undone'), 'writing', 'Low water', T0))!;
    const removed = (await history.keep(P, 'trash/scene0000001.md', scene('typed, then undone'), 'remote-delete', 'Low water', at(MIN)))!;
    expect(removed.id).not.toBe(written.id);
    expect(removed.reason).toBe('remote-delete');
    expect(await history.listRemoved(P, new Set())).toEqual([removed]);
    // Kept twice as removed: the second is the same version, not a third.
    expect(await history.keep(P, 'trash/scene0000001.md', scene('typed, then undone'), 'remote-delete', 'Low water', at(2 * MIN))).toEqual(removed);
    // Any other reason still gives back the version that already holds the text.
    expect(await history.keep(P, PATH, scene('typed, then undone'), 'pull', 'Low water', at(3 * MIN))).toEqual(removed);
    expect(await history.listVersions(P, ITEM)).toHaveLength(2);
  });

  it('lists items with a version kept as removed on another device and no file here, newest version first', async () => {
    const { history } = fresh();
    await history.keep(P, 'trash/gone00000001.md', scene('gone, older'), 'writing', 'Gone', T0);
    const gone = (await history.keep(P, 'trash/gone00000001.md', scene('gone'), 'remote-delete', 'Gone', at(MIN)))!;
    await history.keep(P, 'trash/back00000001.md', scene('back'), 'remote-delete', 'Back', at(2 * MIN));
    const entry = (await history.keep(P, 'trash/entry0000002.md', 'entry text', 'remote-delete', 'Mara', at(3 * MIN)))!;
    await history.keep(P, PATH, scene('live'), 'writing', 'Low water', at(4 * MIN));
    await history.keep('other0book01', 'trash/gone00000002.md', scene('x'), 'remote-delete', 'X', at(MIN));
    const removed = await history.listRemoved(P, new Set(['back00000001', ITEM]));
    expect(removed).toEqual([entry, gone]);
  });
});

describe('a text removed on another device is never thinned while its version is what lists it (controller ruling on T3)', () => {
  const GONE = 'trash/gone00000001.md';
  const goneScene = (body: string) => scene(body, 'Gone');

  it('the bands leave it, even with a newer version of the item in the same hour', async () => {
    const { history } = fresh();
    const removed = (await history.keep(P, GONE, goneScene('the only copy'), 'remote-delete', 'Gone', at(-3 * DAY - 50 * MIN)))!;
    // The file came back and was replaced once more, in the same hour: by the bands alone the older of the two would go.
    const later = (await history.keep(P, GONE, goneScene('came back, then changed'), 'pull', 'Gone', at(-3 * DAY - 40 * MIN)))!;
    expect(await history.thin(P, T0)).toEqual({ removed: 0 });
    expect((await history.listVersions(P, 'gone00000001')).map((v) => v.id)).toEqual([later.id, removed.id]);
    expect(await history.listRemoved(P, new Set())).toEqual([removed]);
  });

  it('the cap never takes it, and it does not count towards the cap', async () => {
    const { history, db } = fresh();
    const removed = (await history.keep(P, GONE, goneScene('x'.repeat(400)), 'remote-delete', 'Gone', at(-MIN)))!;
    for (let i = 0; i < 4; i++) await history.keep(P, PATH, scene(`version ${i}`), 'writing', 'Low water', at(i * MIN));
    const one = new TextEncoder().encode(scene('version 0')).length;
    // Room for two of the scene's versions: the removed text is far larger than the whole cap.
    expect(await new History(db, { capBytes: Math.floor(one * 2.5) }).thin(P, at(10 * MIN))).toEqual({ removed: 2 });
    expect(await history.listRemoved(P, new Set())).toEqual([removed]);
    expect((await history.readVersion(removed.id))!.text).toBe(goneScene('x'.repeat(400)));
    expect(await history.listVersions(P, ITEM)).toHaveLength(2);
    expect(useHistoryNotice.getState().notice).toBeNull();
  });

  it('a cap of nothing takes every other version before it, and still not it', async () => {
    const { history, db } = fresh();
    const removed = (await history.keep(P, GONE, goneScene('the only copy'), 'remote-delete', 'Gone', at(-MIN)))!;
    await history.keep(P, PATH, scene('one'), 'writing', 'Low water', T0);
    await new History(db, { capBytes: 0 }).thin(P, at(MIN));
    expect(await history.listVersions(P, ITEM)).toHaveLength(0);
    expect(await history.listRemoved(P, new Set())).toEqual([removed]);
  });

  it('a refused save that gives up half of the history does not give it up', async () => {
    const { history, db } = fresh();
    const removed = (await history.keep(P, GONE, goneScene('the only copy, and more than half of the history. '.repeat(40)), 'remote-delete', 'Gone', at(-HOUR)))!;
    for (let i = 0; i < 6; i++) await history.keep(P, PATH, scene(`old ${i}`), 'writing', 'Low water', at(i * MIN));
    const add = db.versions.add.bind(db.versions);
    vi.spyOn(db.versions, 'add').mockRejectedValueOnce(quota()).mockImplementation(add);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await history.keep(P, PATH, scene('new'), 'writing', 'Low water', at(10 * MIN))).not.toBeNull();
    expect((await history.listVersions(P, ITEM)).length).toBeLessThan(7);
    expect(await history.listRemoved(P, new Set())).toEqual([removed]);
  });

  it('only the newest removal of an item is held: an older one thins like any version', async () => {
    const { history } = fresh();
    const first = (await history.keep(P, GONE, goneScene('removed once'), 'remote-delete', 'Gone', at(-3 * DAY - 50 * MIN)))!;
    const second = (await history.keep(P, GONE, goneScene('came back, removed again'), 'remote-delete', 'Gone', at(-3 * DAY - 40 * MIN)))!;
    expect(await history.thin(P, T0)).toEqual({ removed: 1 });
    expect((await history.listVersions(P, 'gone00000001')).map((v) => v.id)).toEqual([second.id]);
    expect(first.id).not.toBe(second.id);
  });

  it('it leaves by the writer’s own delete for good or clear, and with the book', async () => {
    const { history } = fresh();
    await history.keep(P, GONE, goneScene('one'), 'remote-delete', 'Gone', T0);
    await history.clearHistory(P, 'gone00000001');
    expect(await history.listRemoved(P, new Set())).toEqual([]);
    await history.keep(P, GONE, goneScene('two'), 'remote-delete', 'Gone', at(MIN));
    await history.clearHistory(P);
    expect(await history.listRemoved(P, new Set())).toEqual([]);
    await history.keep(P, GONE, goneScene('three'), 'remote-delete', 'Gone', at(2 * MIN));
    await history.deleteBook(P);
    expect(await history.listRemoved(P, new Set())).toEqual([]);
  });

  it('no later keep stands in for it or takes its place: the same text under another reason gives it back, and it stays listed', async () => {
    const { history } = fresh();
    const removed = (await history.keep(P, GONE, goneScene('the only copy'), 'remote-delete', 'Gone', T0))!;
    // The file came back with the same text and is replaced by a pull: the version that holds the text is still the removal.
    expect(await history.keep(P, GONE, goneScene('the only copy'), 'pull', 'Gone', at(MIN))).toEqual(removed);
    // Removed again with the same text: still one version, still listed.
    expect(await history.keep(P, GONE, goneScene('the only copy'), 'remote-delete', 'Gone', at(2 * MIN))).toEqual(removed);
    // Removed with a text an older, ordinary version already holds: stored as a removal all the same.
    await history.keep(P, GONE, goneScene('other'), 'pull', 'Gone', at(3 * MIN));
    await history.keep(P, GONE, goneScene('third'), 'pull', 'Gone', at(4 * MIN));
    const again = (await history.keep(P, GONE, goneScene('other'), 'remote-delete', 'Gone', at(5 * MIN)))!;
    expect(again.reason).toBe('remote-delete');
    expect(await history.listRemoved(P, new Set())).toEqual([again]);
  });
});

describe('the notice', () => {
  it('has the exact sentences', () => {
    expect(HISTORY_THINNED).toBe('This browser is short of space, so the oldest earlier versions were removed. Your current text is safe.');
    expect(HISTORY_CANNOT_KEEP).toBe('This browser is short of space, and earlier versions can no longer be kept. Your current text is safe.');
    expect(historyNoticeText('thinned')).toBe(HISTORY_THINNED);
    expect(historyNoticeText('cannot-keep')).toBe(HISTORY_CANNOT_KEEP);
  });

  it('is raised once per session: dismissed, it does not come back; the graver one replaces the milder', async () => {
    const { raiseHistoryNotice, dismissHistoryNotice } = await import('./notice');
    raiseHistoryNotice('thinned');
    expect(useHistoryNotice.getState().notice).toBe('thinned');
    raiseHistoryNotice('cannot-keep');
    expect(useHistoryNotice.getState().notice).toBe('cannot-keep');
    raiseHistoryNotice('thinned');
    expect(useHistoryNotice.getState().notice).toBe('cannot-keep');
    dismissHistoryNotice();
    expect(useHistoryNotice.getState().notice).toBeNull();
    raiseHistoryNotice('cannot-keep');
    expect(useHistoryNotice.getState().notice).toBeNull();
  });
});

describe('a blank text is never kept as a version (controller ruling on T2 ruling 1)', () => {
  it('keeps nothing for a body with no words, whatever the card says, on every reason but two', async () => {
    const { history, db } = fresh();
    for (const reason of ['writing', 'pull', 'conflict', 'assistant', 'restore'] as const) {
      for (const body of ['', '   ', '\n\n \t\n']) {
        expect(await history.keep(P, PATH, scene(body, 'A title is not text'), reason, 'A title is not text', T0), `${reason} ${JSON.stringify(body)}`).toBeNull();
      }
    }
    expect(await db.versions.count()).toBe(0);
    expect(await db.texts.count()).toBe(0);
    expect(useHistoryNotice.getState().notice).toBeNull(); // nothing was refused: there was nothing to keep
  });

  it('still keeps a blank text removed on another device, so the item is listed as removed', async () => {
    const { history } = fresh();
    const v = await history.keep(P, 'trash/scene0000001.md', scene(''), 'remote-delete', 'Low water', T0);
    expect(v).toMatchObject({ reason: 'remote-delete', words: 0 });
    expect((await history.listRemoved(P, new Set())).map((r) => r.itemId)).toEqual([ITEM]);
  });

  it('keeps a blank text a find and replace changes, so the replace can be undone (T5 review I1)', async () => {
    const { history } = fresh();
    expect(await history.keep(P, PATH, scene('\u00a0'), 'replace', 'Low water', T0)).toMatchObject({ reason: 'replace' });
  });

  it('a picture line alone is text to keep, and project.json is kept as ever', async () => {
    const { history } = fresh();
    expect(await history.keep(P, PATH, scene('![A harbour](images/abcdefghijkl.jpg)'), 'writing', 'Low water', T0)).not.toBeNull();
    expect(await history.keep(P, 'project.json', '{}', 'pull', 'Book', T0)).not.toBeNull();
  });

  it('a blank text does not stand in the way of the next keep: the first words typed are the first version', async () => {
    const { history } = fresh();
    expect(await history.keep(P, PATH, scene(''), 'writing', 'Low water', T0)).toBeNull();
    expect(await history.lastKept(P, ITEM, at(1000))).toBeNull();
    expect(await history.keep(P, PATH, scene('The tide'), 'writing', 'Low water', at(1000))).toMatchObject({ words: 2 });
  });
});
