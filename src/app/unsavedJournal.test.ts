import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BIBLE_JOURNAL_PREFIX,
  JOURNAL_PREFIX,
  bibleJournalEntry,
  journalBibleEdit,
  journalDrop,
  journalEdit,
  journalEntry,
  journalHas,
  journalSaved,
  recoverBook,
  recoverUnsaved,
} from './unsavedJournal';
import { ProjectStore } from '../store/projectStore';
import { takeUnkept } from '../testing/keepGuard';
import { setBookLocks } from './bookLock';
import { memoryLocks } from './testing';
import type { BibleMeta, SceneMeta } from '../project/types';
import { stringify } from 'yaml';
import { parseSceneFile } from '../project/sceneFile';
import { countsSettled, resetCounter } from '../goals/counter';
import { deviceId } from '../goals/device';
import { localDay } from '../goals/days';
import { setWordictPrefs } from '../goals/prefs';
import { parseStats, statsPath } from '../goals/stats';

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

describe('unsaved journal: labels and the complete mark', () => {
  it('a value this version cannot read stays in extra, untouched', () => {
    journalEdit(pid, { ...meta, extra: { labels: 3, done: 'yes' } }, 'Typed.', 1);
    const back = journalEntry(pid, meta.id)!;
    expect(back.meta.extra).toEqual({ labels: 3, done: 'yes' });
  });

  it('a scene record keeps its labels and complete mark, read back as they were', () => {
    journalEdit(pid, { ...meta, labels: ['rework'], done: true }, 'Typed.', 1);
    const back = journalEntry(pid, meta.id)!;
    expect(back.meta.labels).toEqual(['rework']);
    expect(back.meta.done).toBe(true);
    expect(back.meta.extra).toBeUndefined();
  });

  it('an older version of the app, recovering the record, writes the labels and mark back into the scene file', async () => {
    journalEdit(pid, { ...meta, labels: ['rework'], done: true }, 'Typed in the new version.', 1);
    // As the step 3 app recovers (a59741e): the record's meta spread as it is, then its
    // serializeSceneFile, which writes only the keys it knows plus `extra`.
    const record = JSON.parse(localStorage.getItem(keyFor(meta.id))!);
    const { id, title, synopsis, status, pov, place, wordTarget, updated, facts, factsEdited, extra } = { ...record.meta };
    const front = { ...extra, id, title, synopsis, status, pov, place, wordTarget, updated, facts, factsEdited };
    await store.writeRawFile(pid, `manuscript/${meta.id}.md`, `---\n${stringify(front)}---\n${record.body}`);
    takeUnkept(); // the older app's own write, made here by hand: it keeps no version
    const { meta: read, body } = await store.readScene(pid, meta.id);
    expect(body).toBe('Typed in the new version.');
    expect(read.labels).toEqual(['rework']);
    expect(read.done).toBe(true);
    expect(parseSceneFile(`---\n${stringify(front)}---\n`).meta.extra).toBeUndefined();
  });

  it('a change only to the labels or the complete mark counts as a difference while a write was in flight', async () => {
    for (const change of [{ labels: ['rework'] }, { done: true }]) {
      const stored = (await store.readScene(pid, meta.id)).meta;
      localStorage.setItem(
        keyFor(meta.id),
        JSON.stringify({ meta: { ...stored, ...change }, body: 'Stored.', at: later(stored.updated, -1000), token: 'x', duringWrite: true }),
      );
      expect(await recoverUnsaved(store)).toBe(1);
      expect((await store.readScene(pid, meta.id)).meta).toMatchObject(change);
    }
  });
});

describe('unsaved journal: note pages', () => {
  it('a scene record keeps its page kind, read back as a field and mirrored into extra for an older version', () => {
    journalEdit(pid, { ...meta, page: 'note' }, 'Typed.', 1);
    const raw = JSON.parse(localStorage.getItem(keyFor(meta.id))!);
    expect(raw.meta.extra).toEqual({ page: 'note' });
    const back = journalEntry(pid, meta.id)!;
    expect(back.meta.page).toBe('note');
    expect(back.meta.extra).toBeUndefined();
  });

  it('an older version of the app, recovering the record, writes the page kind back into the scene file', async () => {
    journalEdit(pid, { ...meta, page: 'note' }, 'Typed in the new version.', 1);
    // As the step 3 app recovers (a59741e): the record's meta spread as it is, then its serializeSceneFile.
    const record = JSON.parse(localStorage.getItem(keyFor(meta.id))!);
    const { id, title, synopsis, status, pov, place, wordTarget, updated, facts, factsEdited, extra } = { ...record.meta };
    const front = { ...extra, id, title, synopsis, status, pov, place, wordTarget, updated, facts, factsEdited };
    await store.writeRawFile(pid, `manuscript/${meta.id}.md`, `---\n${stringify(front)}---\n${record.body}`);
    takeUnkept(); // the older app's own write, made here by hand: it keeps no version
    const read = await store.readScene(pid, meta.id);
    expect(read.body).toBe('Typed in the new version.');
    expect(read.meta.page).toBe('note');
    expect(read.meta.extra).toBeUndefined();
  });

  it('a page value this version cannot read stays in extra, untouched', () => {
    journalEdit(pid, { ...meta, extra: { page: 'folio' } }, 'Typed.', 1);
    expect(journalEntry(pid, meta.id)!.meta.extra).toEqual({ page: 'folio' });
  });

  it('a change only to the page kind counts as a difference while a write was in flight', async () => {
    const stored = (await store.readScene(pid, meta.id)).meta;
    localStorage.setItem(
      keyFor(meta.id),
      JSON.stringify({ meta: { ...stored, page: 'note' }, body: 'Stored.', at: later(stored.updated, -1000), token: 'x', duringWrite: true }),
    );
    expect(await recoverUnsaved(store)).toBe(1);
    expect((await store.readScene(pid, meta.id)).meta.page).toBe('note');
  });
});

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

  it('a body with lists, struck and underlined text comes back from the journal with the same bytes', async () => {
    const LIST = '<!-- list -->\n\n- alpha **beta**\n\n    1. gamma\n\n<!-- end list -->\n\n- delta ~~eps~~ <u>zeta</u>';
    journalEdit(pid, meta, LIST, 1);
    expect(entry(meta.id).body).toBe(LIST);
    localStorage.setItem(keyFor(meta.id), JSON.stringify({ ...entry(meta.id), at: later(meta.updated, 1000) }));
    expect(await recoverUnsaved(store)).toBe(1);
    expect((await store.readScene(pid, meta.id)).body).toBe(LIST);
  });

  it('Claude’s change recovered from the journal keeps the writer’s text first, within the ten minutes too (T2 M1)', async () => {
    await store.writeScene(pid, meta, 'The writer’s own words.');
    meta = (await store.readScene(pid, meta.id)).meta;
    const versions = (await store.history.listVersions(pid, meta.id)).length;
    journalEdit(pid, { ...meta }, 'Claude’s words.', 1, false, 'assistant');
    // A later edit of the writer’s, before the save landed, does not lose the reason.
    journalEdit(pid, { ...meta }, 'Claude’s words, and more.', 2);
    expect(entry(meta.id).keep).toBe('assistant');
    expect(journalEntry(pid, meta.id)?.keep).toBe('assistant');
    expect(await recoverUnsaved(store)).toBe(1);
    const list = await store.history.listVersions(pid, meta.id);
    expect(list).toHaveLength(versions + 1);
    expect(list[0]!.reason).toBe('assistant');
    expect((await store.history.readVersion(list[0]!.id))!.text).toContain('The writer’s own words.');
    expect((await store.readScene(pid, meta.id)).body).toBe('Claude’s words, and more.');
  });

  it('a record whose reason to keep this version does not know is still recovered, under the writing rule', async () => {
    localStorage.setItem(keyFor(meta.id), JSON.stringify({ meta, body: 'Recovered.', at: later(meta.updated, 1000), token: 'x', keep: 'someday' }));
    expect(journalEntry(pid, meta.id)).toEqual({ meta: expect.anything(), body: 'Recovered.' });
    expect(await recoverUnsaved(store)).toBe(1);
    expect((await store.readScene(pid, meta.id)).body).toBe('Recovered.');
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

  it('recoverUnsaved removes, without writing, an entry dated before the stored scene that holds the same text and card', async () => {
    localStorage.setItem(keyFor(meta.id), JSON.stringify({ meta, body: 'Stored.', at: later(meta.updated, -1000), token: 'x' }));
    expect(await recoverUnsaved(store)).toBe(0);
    expect((await store.readScene(pid, meta.id)).meta.updated).toBe(meta.updated);
    expect(entry(meta.id)).toBeNull();
  });

  it('recoverUnsaved applies an entry dated before the stored scene whose text differs (a stamp from a faster clock)', async () => {
    // The stored time may come from another device's clock, or be the later of two kept by a marks merge.
    localStorage.setItem(keyFor(meta.id), JSON.stringify({ meta, body: 'Stored. Typed just before the crash.', at: later(meta.updated, -1000), token: 'x' }));
    expect(await recoverUnsaved(store)).toBe(1);
    expect((await store.readScene(pid, meta.id)).body).toBe('Stored. Typed just before the crash.');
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

describe('unsaved journal: story bible entries', () => {
  let entryMeta: BibleMeta;

  beforeEach(async () => {
    const created = await store.createBibleEntry(pid, 'character', 'Mara');
    await store.writeBibleEntry(pid, { ...created, aliases: ['Mar'] }, 'Keeps the lighthouse.');
    entryMeta = (await store.readBibleEntry(pid, created.id)).meta;
    // Recovery wants an edit strictly newer than the stored `updated` (to the millisecond), so
    // let the clock move on from the write above before any test journals an edit.
    await new Promise((resolve) => setTimeout(resolve, 5));
  });

  const bibleKey = (id: string, projectId = pid) => `${BIBLE_JOURNAL_PREFIX}${projectId}/${id}`;
  const bibleRaw = (id: string) => JSON.parse(localStorage.getItem(bibleKey(id)) ?? 'null');
  const put = (id: string, value: object, projectId = pid) => localStorage.setItem(bibleKey(id, projectId), JSON.stringify(value));

  it('records each edit synchronously under its own prefix, which an older version does not scan', () => {
    journalBibleEdit(pid, { ...entryMeta, title: 'Mara Vel' }, 'Typed.', 1);
    expect(bibleRaw(entryMeta.id)).toMatchObject({ meta: { id: entryMeta.id, title: 'Mara Vel', type: 'character' }, body: 'Typed.' });
    expect(localStorage.getItem(keyFor(entryMeta.id))).toBeNull();
    expect(BIBLE_JOURNAL_PREFIX.startsWith(JOURNAL_PREFIX)).toBe(false);
    expect(journalHas(pid, entryMeta.id)).toBe(true);
    expect(bibleJournalEntry(pid, entryMeta.id)).toMatchObject({ meta: { title: 'Mara Vel' }, body: 'Typed.' });
    expect(journalEntry(pid, entryMeta.id)).toBeNull();
  });

  it('a confirmed save removes the entry only if no newer edit replaced it; drop removes it', () => {
    journalBibleEdit(pid, entryMeta, 'One.', 1);
    journalBibleEdit(pid, entryMeta, 'One. Two.', 2);
    journalSaved(pid, entryMeta.id, 1, 'bible');
    expect(bibleRaw(entryMeta.id).body).toBe('One. Two.');
    journalSaved(pid, entryMeta.id, 2, 'bible');
    expect(bibleRaw(entryMeta.id)).toBeNull();
    expect(journalHas(pid, entryMeta.id)).toBe(false);
    journalBibleEdit(pid, entryMeta, 'Three.', 3);
    journalDrop(pid, entryMeta.id, 'bible');
    expect(bibleRaw(entryMeta.id)).toBeNull();
  });

  it('a scene\'s save or drop never touches an entry\'s journal, and the other way round', () => {
    journalEdit(pid, meta, 'Scene text.', 1);
    journalBibleEdit(pid, entryMeta, 'Entry text.', 2);
    journalSaved(pid, entryMeta.id, 9);
    journalDrop(pid, entryMeta.id);
    journalSaved(pid, meta.id, 9, 'bible');
    journalDrop(pid, meta.id, 'bible');
    expect(bibleRaw(entryMeta.id).body).toBe('Entry text.');
    expect(entry(meta.id).body).toBe('Scene text.');
  });

  it('recoverUnsaved applies a newer entry after a crash, with its title, type and aliases, and removes it', async () => {
    put(entryMeta.id, {
      meta: { ...entryMeta, title: 'Mara Vel', type: 'place', aliases: ['Mar', 'The Ferrywoman'] },
      body: 'Recovered.',
      at: later(entryMeta.updated, 1000),
      token: 'x',
    });
    expect(await recoverUnsaved(store)).toBe(1);
    const stored = await store.readBibleEntry(pid, entryMeta.id);
    expect(stored.body).toBe('Recovered.');
    expect(stored.meta).toMatchObject({ title: 'Mara Vel', type: 'place', aliases: ['Mar', 'The Ferrywoman'] });
    expect(bibleRaw(entryMeta.id)).toBeNull();
  });

  it('keeps a newer edit dated after the save that just landed, so recovery still applies it', async () => {
    journalBibleEdit(pid, entryMeta, 'One.', 1);
    journalBibleEdit(pid, entryMeta, 'One. Two.', 2);
    await store.writeBibleEntry(pid, entryMeta, 'One.');
    journalSaved(pid, entryMeta.id, 1, 'bible');
    expect(await recoverUnsaved(store)).toBe(1);
    expect((await store.readBibleEntry(pid, entryMeta.id)).body).toBe('One. Two.');
  });

  it('an edit made while a write was in flight is recovered even if that write stamped later; one already stored is not rewritten', async () => {
    journalBibleEdit(pid, entryMeta, 'v1 v2', 2, true);
    expect(bibleRaw(entryMeta.id).duringWrite).toBe(true);
    await new Promise((r) => setTimeout(r, 5));
    await store.writeBibleEntry(pid, entryMeta, 'v1');
    expect(await recoverUnsaved(store)).toBe(1);
    expect((await store.readBibleEntry(pid, entryMeta.id)).body).toBe('v1 v2');

    const stored = (await store.readBibleEntry(pid, entryMeta.id)).meta;
    put(entryMeta.id, { meta: stored, body: 'v1 v2', at: later(stored.updated, -1000), token: 'x', duringWrite: true });
    const write = vi.spyOn(store, 'writeBibleEntry');
    expect(await recoverUnsaved(store)).toBe(0);
    expect(write).not.toHaveBeenCalled();
    expect(bibleRaw(entryMeta.id)).toBeNull();
  });

  it('an edit dated before the stored entry (a stamp from a faster clock) is still recovered when its text differs', async () => {
    put(entryMeta.id, { meta: entryMeta, body: 'Keeps the lighthouse. Typed before the crash.', at: later(entryMeta.updated, -1000), token: 'x' });
    expect(await recoverUnsaved(store)).toBe(1);
    expect((await store.readBibleEntry(pid, entryMeta.id)).body).toBe('Keeps the lighthouse. Typed before the crash.');
  });

  it('an in-flight edit that only changes the aliases counts as a difference', async () => {
    put(entryMeta.id, { meta: { ...entryMeta, aliases: ['Mar', 'Vel'] }, body: 'Keeps the lighthouse.', at: later(entryMeta.updated, -1000), token: 'x', duringWrite: true });
    expect(await recoverUnsaved(store)).toBe(1);
    expect((await store.readBibleEntry(pid, entryMeta.id)).meta.aliases).toEqual(['Mar', 'Vel']);
  });

  it('recoverUnsaved removes, without writing, an entry dated before the stored one that holds the same text and card', async () => {
    put(entryMeta.id, { meta: entryMeta, body: 'Keeps the lighthouse.', at: later(entryMeta.updated, -1000), token: 'x' });
    const write = vi.spyOn(store, 'writeBibleEntry');
    expect(await recoverUnsaved(store)).toBe(0);
    expect(write).not.toHaveBeenCalled();
    expect(bibleRaw(entryMeta.id)).toBeNull();
  });

  it('recoverUnsaved removes entries for missing entries and books, and malformed ones', async () => {
    const at = later(entryMeta.updated, 1000);
    const gone = await store.createBibleEntry(pid, 'place', 'Gone');
    await store.trashBibleEntry(pid, gone.id);
    put(gone.id, { meta: gone, body: 'x', at, token: 'x' });
    put(entryMeta.id, { meta: entryMeta, body: 'x', at, token: 'x' }, 'zzzzzzzzzzzz');
    localStorage.setItem(`${BIBLE_JOURNAL_PREFIX}bad`, '{not json');
    // A scene-shaped record under the bible prefix is not an entry.
    put(entryMeta.id, { meta: { ...meta, id: entryMeta.id }, body: 'x', at, token: 'x' });
    localStorage.setItem('unrelated', 'kept');
    expect(await recoverUnsaved(store)).toBe(0);
    expect(Object.keys(localStorage)).toEqual(['unrelated']);
    expect((await store.readBibleEntry(pid, entryMeta.id)).body).toBe('Keeps the lighthouse.');
    expect((await store.listFiles(pid)).map((f) => f.path)).not.toContain(`bible/${gone.id}.md`);
  });

  it('two tabs: recoverUnsaved leaves alone the entries of a book another tab has open', async () => {
    const locks = memoryLocks();
    setBookLocks(locks);
    const other = (await store.createProject('Other', 'novel')).id;
    const theirs = await store.createBibleEntry(other, 'note', 'Tides');
    const at = later(entryMeta.updated, 60_000);
    put(entryMeta.id, { meta: entryMeta, body: 'Mine.', at, token: 'x' });
    const open = JSON.stringify({ meta: theirs, body: 'Being typed.', at, token: 'y' });
    localStorage.setItem(bibleKey(theirs.id, other), open);
    locks.held.add(`inkcomplete:book:${other}`);
    expect(await recoverUnsaved(store)).toBe(1);
    expect((await store.readBibleEntry(pid, entryMeta.id)).body).toBe('Mine.');
    expect((await store.readBibleEntry(other, theirs.id)).body).toBe('');
    expect(localStorage.getItem(bibleKey(theirs.id, other))).toBe(open);
    // Once this tab holds that book, recoverBook applies them.
    locks.held.delete(`inkcomplete:book:${other}`);
    expect(await recoverBook(store, other)).toBe(1);
    expect((await store.readBibleEntry(other, theirs.id)).body).toBe('Being typed.');
    expect(localStorage.getItem(bibleKey(theirs.id, other))).toBeNull();
  });

  it('recoverBook applies a book\'s scene and entry records, and only that book\'s', async () => {
    const other = (await store.createProject('Other', 'novel')).id;
    const theirs = await store.createBibleEntry(other, 'note', 'Tides');
    const at = later(entryMeta.updated, 60_000);
    put(entryMeta.id, { meta: entryMeta, body: 'Mine.', at, token: 'x' });
    localStorage.setItem(keyFor(meta.id), JSON.stringify({ meta, body: 'Scene.', at, token: 'x' }));
    const kept = JSON.stringify({ meta: theirs, body: 'Theirs.', at, token: 'y' });
    localStorage.setItem(bibleKey(theirs.id, other), kept);
    expect(await recoverBook(store, pid)).toBe(2);
    expect((await store.readBibleEntry(pid, entryMeta.id)).body).toBe('Mine.');
    expect((await store.readScene(pid, meta.id)).body).toBe('Scene.');
    expect(localStorage.getItem(bibleKey(theirs.id, other))).toBe(kept);
  });

  it('an older version of the app in another tab, recovering at start, leaves an entry\'s unsaved text alone', async () => {
    journalBibleEdit(pid, entryMeta, 'Typed in the new version.', 1);
    const written = localStorage.getItem(bibleKey(entryMeta.id));
    await olderVersionRecoverUnsaved(store);
    expect(localStorage.getItem(bibleKey(entryMeta.id))).toBe(written);
    expect(await recoverUnsaved(store)).toBe(1);
    expect((await store.readBibleEntry(pid, entryMeta.id)).body).toBe('Typed in the new version.');
  });

  it('does nothing, without throwing, when localStorage fails', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError');
    });
    expect(() => journalBibleEdit(pid, entryMeta, 'x', 1)).not.toThrow();
    expect(() => journalSaved(pid, entryMeta.id, 1, 'bible')).not.toThrow();
    expect(journalHas(pid, entryMeta.id)).toBe(false);
    expect(bibleJournalEntry(pid, entryMeta.id)).toBeNull();
    await expect(recoverUnsaved(store)).resolves.toBe(0);
  });
});

/**
 * What the step 3 app (before story bible entries) does at start, as unsavedJournal.ts had it at
 * 4ca4e8c: every key under its prefix is read as a scene, and any it cannot read is removed.
 */
async function olderVersionRecoverUnsaved(s: ProjectStore): Promise<void> {
  const keys = Object.keys(localStorage).filter((k) => k.startsWith('inkcomplete:unsaved:'));
  for (const key of keys) {
    const [projectId, sceneId] = key.slice('inkcomplete:unsaved:'.length).split('/');
    const entry = projectId && sceneId ? journalEntry(projectId, sceneId) : null;
    try {
      if (entry) await s.readScene(projectId!, sceneId!);
    } catch {
      /* missing scene: removed below */
    }
    localStorage.removeItem(key);
  }
}

describe('unsaved journal: words recovered after a crash are counted once (step 10, F15)', () => {
  const ownRecord = async () => {
    await countsSettled(); // the count follows the recovery, never waited for by it
    const row = await store.db.files.get([pid, statsPath(await deviceId(store))]);
    return row ? parseStats(row.text).days : null;
  };

  it('counts the recovered words against the stored text, once, on the day of the recovery', async () => {
    journalEdit(pid, meta, 'Stored. Typed but never saved.', 1);
    expect(await recoverUnsaved(store)).toBe(1);
    expect(await ownRecord()).toEqual({ [localDay(new Date())]: { added: 4, removed: 0 } });
    // The same entry again (another tab wrote it back): the text is stored, no difference, nothing counted.
    journalEdit(pid, meta, 'Stored. Typed but never saved.', 2);
    await recoverUnsaved(store);
    expect(await ownRecord()).toEqual({ [localDay(new Date())]: { added: 4, removed: 0 } });
  });

  it('counts nothing for a note page, for an entry holding Claude’s change, or while counting is off', async () => {
    const note = await store.createScene(pid, null, 'Ideas', 'note');
    journalEdit(pid, note, 'Words in a note page.', 1);
    journalEdit(pid, meta, 'Stored. And Claude’s words.', 2, false, 'assistant');
    await recoverUnsaved(store);
    expect((await store.readScene(pid, note.id)).body).toBe('Words in a note page.');
    expect(await ownRecord()).toBeNull();
    setWordictPrefs({ count: false });
    const fresh = (await store.readScene(pid, meta.id)).meta;
    journalEdit(pid, fresh, 'Stored. And Claude’s words. Typed while off.', 3);
    await recoverUnsaved(store);
    expect(await ownRecord()).toBeNull();
    setWordictPrefs({ count: true });
  });

  it('a record that cannot be written changes nothing about the recovery', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(store, 'addCounted').mockRejectedValue(new Error('quota'));
    journalEdit(pid, meta, 'Stored. Recovered all the same.', 1);
    expect(await recoverUnsaved(store)).toBe(1);
    expect((await store.readScene(pid, meta.id)).body).toBe('Stored. Recovered all the same.');
    expect(entry(meta.id)).toBeNull();
  });

  for (const what of ['addCounted', 'the Wordict database'] as const) {
    it(`recovery never waits for the count: ${what} never answering, every entry is still recovered`, async () => {
      if (what === 'addCounted') vi.spyOn(store, 'addCounted').mockReturnValue(new Promise(() => {}));
      else vi.spyOn(store.wordict, 'transaction').mockReturnValue(new Promise(() => {}) as never);
      const two = await store.createScene(pid, null, 'B');
      await store.writeScene(pid, two, 'Stored.');
      journalEdit(pid, meta, 'Stored. Typed in one.', 1);
      journalEdit(pid, (await store.readScene(pid, two.id)).meta, 'Stored. Typed in two.', 2);
      const done = await Promise.race([recoverUnsaved(store), new Promise((r) => setTimeout(() => r('waiting'), 1000))]);
      expect(done).toBe(2);
      expect((await store.readScene(pid, meta.id)).body).toBe('Stored. Typed in one.');
      expect((await store.readScene(pid, two.id)).body).toBe('Stored. Typed in two.');
      expect(entry(meta.id)).toBeNull();
      expect(entry(two.id)).toBeNull();
      resetCounter(); // the hung count is forgotten, so the test can end
    });
  }

  it('a story bible entry recovered is not counted', async () => {
    const created = await store.createBibleEntry(pid, 'character', 'Mara');
    journalBibleEdit(pid, created, 'Keeps the lighthouse, alone.', 1);
    expect(await recoverUnsaved(store)).toBe(1);
    expect(await ownRecord()).toBeNull();
  });
});
