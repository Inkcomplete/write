// Keep before you replace (step 8, constraints 1–3; preflight F1, F2, F11–F14, F24): every path of
// the store that replaces a scene's, note page's or entry's text keeps the old text as a version
// first, under its own reason; restoring a version keeps the current text first and brings back
// the text only; a history that cannot be written never stops a write.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NotFoundError, ProjectStore } from './projectStore';
import { takeUnkept } from '../testing/keepGuard';
import type { KeepReason, Version } from '../history/historyDb';
import { useHistoryNotice } from '../history/notice';
import { parseManifest, serializeManifest } from '../project/manifest';
import { biblePath, notePath, scenePath } from '../project/paths';
import { parseSceneFile, serializeSceneFile } from '../project/sceneFile';
import { parseBibleFile, serializeBibleFile } from '../project/bibleFile';
import { serializeNoteFile } from '../notes/noteFile';
import { importChapters } from '../io/importIntoProject';
import { importScenes } from '../screenplay/importFountain';

const MIN = 60_000;
const T0 = new Date('2027-03-10T12:00:00.000Z').getTime();
const MANIFEST = 'project.json';

let n = 0;
async function book(kind: 'novel' | 'screenplay' = 'novel') {
  const store = new ProjectStore(`keep-${Date.now()}-${n++}`);
  await store.open();
  const m = await store.createProject('The Salt Road', kind);
  const s = await store.createScene(m.id, null, 'Low water', 'text', 'The river dropped.');
  const path = scenePath(kind, s.id);
  /** The item's versions, oldest first, with their texts' bodies. */
  const versions = async (itemId: string = s.id) => {
    const list = (await store.history.listVersions(m.id, itemId)).reverse();
    return Promise.all(list.map(async (v) => ({ ...v, body: parseSceneFile((await store.history.readVersion(v.id))!.text).body })));
  };
  const kept = async (itemId: string = s.id) => (await versions(itemId)).map((v) => [v.reason, v.body] as [KeepReason, string]);
  const row = (p: string = path) => store.db.files.get([m.id, p]);
  const clean = async (p: string = path, rev = 'r1') => {
    const r = (await row(p))!;
    await store.markPushed(m.id, p, r.localRev, rev, r.text);
    return (await row(p))!;
  };
  return { store, id: m.id, s, path, versions, kept, row, clean };
}

const at = (ms: number) => vi.setSystemTime(new Date(T0 + ms));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  at(0);
  useHistoryNotice.setState({ notice: null, dismissed: false });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('the writing rule (F2): a version before a change, at most one every ten minutes', () => {
  it('the first change of a text keeps it as it was; nine minutes of changes keep no more; after ten, one more', async () => {
    const { store, id, s, kept } = await book();
    await store.writeScene(id, s, 'The river dropped. Mara waited.');
    expect(await kept()).toEqual([['writing', 'The river dropped.']]);
    at(5 * MIN);
    await store.writeScene(id, s, 'The river dropped. Mara waited on the bank.');
    at(9 * MIN);
    await store.writeScene(id, s, 'The river dropped. Mara waited on the bank, cold.');
    expect(await kept()).toHaveLength(1);
    at(11 * MIN);
    await store.writeScene(id, s, 'The river rose.');
    expect(await kept()).toEqual([
      ['writing', 'The river dropped.'],
      ['writing', 'The river dropped. Mara waited on the bank, cold.'],
    ]);
    expect((await store.readScene(id, s.id)).body).toBe('The river rose.');
  });

  it('a new scene’s blank text is never a version: the first words written are the first one, and a pull over a blank scene keeps nothing', async () => {
    const { store, id, kept } = await book();
    const blank = await store.createScene(id, null, 'Ebb');
    await store.writeScene(id, blank, 'T');
    expect(await kept(blank.id)).toEqual([]);
    await store.writeScene(id, blank, 'The tide');
    expect(await kept(blank.id)).toEqual([['writing', 'T']]);
    await store.writeScene(id, blank, 'The tide went out.');
    expect(await kept(blank.id)).toHaveLength(1); // within the ten minutes of the first

    const other = await store.createScene(id, null, 'Flood');
    const path = scenePath('novel', other.id);
    const row = (await store.db.files.get([id, path]))!;
    await store.markPushed(id, path, row.localRev, 'r1', row.text);
    const pulled = serializeSceneFile(other, 'Written on the other device.');
    expect(await store.applyPull(id, path, pulled, 'r2', row.localRev)).toBe(true);
    expect(await kept(other.id)).toEqual([]);
  });

  it('the version holds the whole file as it was, under the title it had', async () => {
    const { store, id, s, path, versions, row } = await book();
    const before = (await row())!.text;
    await store.writeScene(id, { ...s, title: 'High water' }, 'New words.');
    const [v] = await versions();
    expect(v).toMatchObject({ projectId: id, itemId: s.id, path, reason: 'writing', title: 'Low water', words: 3, marked: false });
    expect((await store.history.readVersion(v!.id))!.text).toBe(before);
  });

  it('a save that changes only the card keeps nothing, however long ago the last version was', async () => {
    const { store, id, s, kept } = await book();
    await store.writeScene(id, { ...s, title: 'High water', synopsis: 'It rains.' }, 'The river dropped.');
    at(60 * MIN);
    await store.setDone(id, s.id, true);
    await store.setLabel(id, s.id, (await store.addLabel(id, 'Draft')).id, true);
    expect(await kept()).toEqual([]);
  });

  it('coming back to a scene after a long time keeps the text as it was left, once', async () => {
    const { store, id, s, kept } = await book();
    await store.writeScene(id, s, 'Day one.');
    at(3 * 24 * 60 * MIN);
    await store.writeScene(id, s, 'Day four.');
    await store.writeScene(id, s, 'Day four, more.');
    expect(await kept()).toEqual([
      ['writing', 'The river dropped.'],
      ['writing', 'Day one.'],
    ]);
  });

  it('holds for a story bible entry and a screenplay scene', async () => {
    const { store, id, kept } = await book('screenplay');
    const entry = await store.createBibleEntry(id, 'character', 'Mara');
    await store.writeBibleEntry(id, entry, 'A ferry pilot.');
    await store.writeBibleEntry(id, entry, 'A ferry pilot, retired.');
    at(10 * MIN);
    await store.writeBibleEntry(id, { ...entry, aliases: ['M'] }, 'A ferry pilot, retired.');
    await store.writeBibleEntry(id, entry, 'A lighthouse keeper.');
    // The entry's blank first text is never a version: the first words written are the first one.
    expect(await kept(entry.id)).toEqual([
      ['writing', 'A ferry pilot.'],
      ['writing', 'A ferry pilot, retired.'],
    ]);
    expect((await store.history.listVersions(id, entry.id))[0]).toMatchObject({ path: biblePath(entry.id), title: 'Mara' });

    const scene = await store.createScene(id, null, '', 'text', 'INT. FERRY - DAY\n\nMara steers.\n');
    await store.writeScene(id, scene, 'INT. FERRY - NIGHT\n\nMara steers.\n');
    expect(await kept(scene.id)).toEqual([['writing', 'INT. FERRY - DAY\n\nMara steers.\n']]);
    expect((await store.history.listVersions(id, scene.id))[0]).toMatchObject({ path: `manuscript/${scene.id}.fountain`, title: 'INT. FERRY - DAY' });
  });

  it('a version dated in the future (a clock that was ahead) does not make every save keep one', async () => {
    const { store, id, s, kept } = await book();
    at(3 * 24 * 60 * MIN);
    await store.writeScene(id, s, 'one');
    at(0); // the clock is put right
    const later = new ProjectStore(store.db.name); // a new session
    await later.writeScene(id, s, 'two');
    await later.writeScene(id, s, 'three');
    at(9 * MIN);
    await later.writeScene(id, s, 'four');
    expect(await kept()).toEqual([
      ['writing', 'The river dropped.'],
      ['writing', 'one'],
    ]);
    at(10 * MIN);
    await later.writeScene(id, s, 'five');
    expect(await kept()).toHaveLength(3);
  });
});

describe('Claude’s change (F11): kept whatever the ten minutes say, at most once a minute', () => {
  it('keeps the stored text before the change, and one version for a run of changes', async () => {
    const { store, id, s, kept } = await book();
    await store.writeScene(id, s, 'Teh river dropped. Mara waitted.');
    at(2 * MIN);
    await store.writeScene(id, s, 'The river dropped. Mara waitted.', { keep: 'assistant' });
    at(2 * MIN + 5_000);
    await store.writeScene(id, s, 'The river dropped. Mara waited.', { keep: 'assistant' });
    expect(await kept()).toEqual([
      ['writing', 'The river dropped.'],
      ['assistant', 'Teh river dropped. Mara waitted.'],
    ]);
    at(3 * MIN + 1);
    await store.writeScene(id, s, 'The river dropped. Mara waited. She left.', { keep: 'assistant' });
    expect((await kept())[2]).toEqual(['assistant', 'The river dropped. Mara waited.']);
  });

  it('holds for an entry, and a change that leaves the text as it is keeps nothing', async () => {
    const { store, id, s, kept } = await book();
    const entry = await store.createBibleEntry(id, 'place', 'The ferry');
    await store.writeBibleEntry(id, entry, 'It is old.');
    await store.writeBibleEntry(id, entry, 'It is very old.', { keep: 'assistant' });
    expect(await kept(entry.id)).toEqual([['assistant', 'It is old.']]);
    await store.writeScene(id, s, 'The river dropped.', { keep: 'assistant' });
    expect(await kept()).toEqual([]);
  });
});

describe('the row is still the one that was kept (F1)', () => {
  it('when the text moved on between keeping and writing, the newer text is kept too before it is replaced', async () => {
    const { store, id, s, kept } = await book();
    const keep = store.history.keep.bind(store.history);
    let first = true;
    vi.spyOn(store.history, 'keep').mockImplementation(async (...args) => {
      const version = await keep(...args);
      if (first) {
        first = false;
        // Another write lands after the keep and before this write's own transaction.
        at(20 * MIN);
        await store.writeScene(id, s, 'Typed in another place.');
        at(40 * MIN);
      }
      return version;
    });
    await store.writeScene(id, s, 'The last word.');
    expect((await store.readScene(id, s.id)).body).toBe('The last word.');
    expect((await kept()).map(([, body]) => body)).toEqual(['The river dropped.', 'Typed in another place.']);
  });

  it('a pull that lands between keeping and writing is kept before the writer’s text replaces it', async () => {
    const { store, id, s, path, clean, kept } = await book();
    const keep = store.history.keep.bind(store.history);
    let first = true;
    vi.spyOn(store.history, 'keep').mockImplementation(async (...args) => {
      const version = await keep(...args);
      if (first) {
        first = false;
        const r = await clean();
        await store.applyPull(id, path, serializeSceneFile(s, 'From the other device.'), 'r2', r.localRev);
        at(15 * MIN);
      }
      return version;
    });
    await store.writeScene(id, s, 'Mine.', { keep: 'restore' });
    expect((await store.readScene(id, s.id)).body).toBe('Mine.');
    expect(await kept()).toEqual([
      ['restore', 'The river dropped.'],
      ['restore', 'From the other device.'],
    ]);
  });

  it('gives up looking again after a few tries and writes: history never stands in the way of a save', async () => {
    const { store, id, s } = await book();
    const keep = store.history.keep.bind(store.history);
    let moves = 0;
    vi.spyOn(store.history, 'keep').mockImplementation(async (...args) => {
      const version = await keep(...args);
      const r = (await store.db.files.get([id, scenePath('novel', s.id)]))!;
      await store.db.files.put({ ...r, localRev: r.localRev + 1 }); // the row moves on, every time
      moves++;
      return version;
    });
    await store.writeScene(id, s, 'Written all the same.', { keep: 'restore' });
    expect((await store.readScene(id, s.id)).body).toBe('Written all the same.');
    expect(moves).toBe(4);
  });
});

describe('history never blocks writing (constraint 3)', () => {
  /** The store's history database, out of reach. */
  function breakHistory(store: ProjectStore) {
    const broken = new Proxy(
      {},
      {
        get() {
          throw new Error('The history database cannot be opened');
        },
      },
    );
    Object.defineProperty(store.history, 'db', { value: broken });
    return vi.spyOn(console, 'error').mockImplementation(() => {});
  }

  it('with the history database out of reach every write, pull, delete and choice goes ahead, and the notice says so', async () => {
    const { store, id, s, path, clean, row } = await book();
    const entry = await store.createBibleEntry(id, 'character', 'Mara');
    const error = breakHistory(store);
    await store.writeScene(id, s, 'Typed.');
    await store.writeScene(id, s, 'Claude’s.', { keep: 'assistant' });
    await store.writeBibleEntry(id, entry, 'A pilot.');
    expect((await store.readScene(id, s.id)).body).toBe('Claude’s.');
    expect(useHistoryNotice.getState().notice).toBe('cannot-keep');

    let r = await clean();
    expect(await store.applyPull(id, path, serializeSceneFile(s, 'Pulled.'), 'r2', r.localRev)).toBe(true);
    expect((await store.readScene(id, s.id)).body).toBe('Pulled.');

    await store.writeScene(id, s, 'Mine again.');
    await store.recordConflict(id, path, serializeSceneFile(s, 'Theirs.'), 'r3');
    expect(await store.resolveConflict(id, path, 'remote', { localText: (await row())!.text, remoteRev: 'r3' })).toBe('resolved');
    expect((await store.readScene(id, s.id)).body).toBe('Theirs.');

    const m = (await row(MANIFEST))!;
    await store.markPushed(id, MANIFEST, m.localRev, 'm1', m.text);
    const pulled = serializeManifest({ ...parseManifest(m.text), title: 'The Salt Road, again' });
    expect(await store.applyPull(id, MANIFEST, pulled, 'm2', (await row(MANIFEST))!.localRev)).toBe(true);
    await importChapters(store, id, [{ title: 'One', scenes: [{ title: 'Dawn', body: 'Alpha.' }] }]);

    r = (await row())!;
    expect(await store.applyRemoteDelete(id, path, r.localRev)).toBe(true);
    expect(await row()).toBeUndefined();
    expect(error).toHaveBeenCalled();
    takeUnkept(); // nothing could be kept: that is what this test is about
  });

  it('when the browser has no room for the writer’s text, history gives up half once and the save is tried once more', async () => {
    const { store, id, s } = await book();
    for (let i = 0; i < 6; i++) {
      at(i * 11 * MIN);
      await store.writeScene(id, s, `Draft ${i}.`);
    }
    expect((await store.history.historySize(id)).versions).toBe(6);
    const put = store.db.files.put.bind(store.db.files);
    const refuse = vi.spyOn(store.db.files, 'put').mockRejectedValueOnce(new DOMException('The quota has been exceeded.', 'QuotaExceededError'));
    refuse.mockImplementation(put);
    const thin = vi.spyOn(store.history, 'thin');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await store.writeScene(id, s, 'Draft 5.5.');
    expect((await store.readScene(id, s.id)).body).toBe('Draft 5.5.');
    expect(thin).toHaveBeenCalledWith(id, expect.any(Date), { refused: true });
    expect((await store.history.historySize(id)).versions).toBeLessThan(6);
    expect(useHistoryNotice.getState().notice).toBe('thinned');
  });

  // T2 review M4: the keep before the write, the write itself and the keep of the second look can
  // each be refused for lack of room; together they give up half of the history once, not three times.
  it('one save gives up half of the history at most once, however often it is refused', async () => {
    const { store, id, s } = await book();
    for (let i = 0; i < 9; i++) {
      at(i * 11 * MIN);
      await store.writeScene(id, s, `Draft ${i}.`);
    }
    at(9 * 11 * MIN);
    const before = (await store.history.historySize(id)).versions;
    expect(before).toBe(9);
    const quota = () => new DOMException('The quota has been exceeded.', 'QuotaExceededError');
    const addText = store.history.db.texts.add.bind(store.history.db.texts);
    // The version is refused twice (the first try and the one after thinning), then the save itself once.
    const refuseText = vi.spyOn(store.history.db.texts, 'add').mockRejectedValueOnce(quota()).mockRejectedValueOnce(quota());
    refuseText.mockImplementation(addText);
    const put = store.db.files.put.bind(store.db.files);
    const refuse = vi.spyOn(store.db.files, 'put').mockRejectedValueOnce(quota());
    refuse.mockImplementation(put);
    const thin = vi.spyOn(store.history, 'thin');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await store.writeScene(id, s, 'Draft 9.');
    expect((await store.readScene(id, s.id)).body).toBe('Draft 9.');
    expect(thin.mock.calls.filter((c) => c[2]?.refused)).toHaveLength(1);
    // Half went once: of nine versions more than a quarter are left.
    expect((await store.history.historySize(id)).versions).toBeGreaterThan(before / 4);
    takeUnkept(); // the first look's version was refused twice: that is what this test is about
  });

  it('a save refused twice for lack of room fails as before, after one try more and no loop', async () => {
    const { store, id, s } = await book();
    const quota = () => new DOMException('The quota has been exceeded.', 'QuotaExceededError');
    const put = vi.spyOn(store.db.files, 'put').mockImplementation(() => Promise.reject(quota()) as never);
    const thin = vi.spyOn(store.history, 'thin');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(store.writeScene(id, s, 'No room.')).rejects.toMatchObject({ name: expect.stringMatching(/QuotaExceededError|AbortError/) });
    expect(put).toHaveBeenCalledTimes(2);
    expect(thin.mock.calls.filter((c) => c[2]?.refused)).toHaveLength(1);
    put.mockRestore();
    expect((await store.readScene(id, s.id)).body).toBe('The river dropped.');
  });

  it('any other failure of a save is not taken for lack of room', async () => {
    const { store, id, s } = await book();
    vi.spyOn(store.db.files, 'put').mockImplementation(() => Promise.reject(new Error('broken')) as never);
    const thin = vi.spyOn(store.history, 'thin');
    await expect(store.writeScene(id, s, 'No.')).rejects.toThrow();
    expect(thin.mock.calls.filter((c) => c[2]?.refused)).toHaveLength(0);
  });

  it('a scene that is gone is still refused, and nothing is kept for it', async () => {
    const { store, id, s } = await book();
    await store.trash(id, s.id);
    await expect(store.writeScene(id, s, 'Late.')).rejects.toBeInstanceOf(NotFoundError);
    await expect(store.writeScene('nosuchbook00', s, 'Late.')).rejects.toBeInstanceOf(NotFoundError);
    expect((await store.history.historySize(id)).versions).toBe(0);
  });
});

describe('what sync replaces is kept first', () => {
  it('applyPull keeps the clean text it writes over, as “pull”, within the ten minutes too', async () => {
    const { store, id, s, path, clean, kept } = await book();
    await store.writeScene(id, s, 'Newer words, typed here.');
    const r = await clean();
    expect(await store.applyPull(id, path, serializeSceneFile(s, 'Older words from a stale device.'), 'r2', r.localRev)).toBe(true);
    expect(await kept()).toEqual([
      ['writing', 'The river dropped.'],
      ['pull', 'Newer words, typed here.'],
    ]);
  });

  it('applyPull keeps nothing when only the card differs, when the file is new, or when it refuses', async () => {
    const { store, id, s, path, clean, kept } = await book();
    let r = await clean();
    expect(await store.applyPull(id, path, serializeSceneFile({ ...s, title: 'Other title' }, 'The river dropped.'), 'r2', r.localRev)).toBe(true);
    expect(await store.applyPull(id, 'manuscript/newscene0001.md', serializeSceneFile({ ...s, id: 'newscene0001' }, 'New.'), 'n1', null)).toBe(true);
    await store.writeScene(id, { ...s, title: 'Other title' }, 'The river dropped.'); // dirty
    r = (await store.db.files.get([id, path]))!;
    expect(await store.applyPull(id, path, serializeSceneFile(s, 'Refused.'), 'r3', r.localRev)).toBe(false);
    expect(await store.applyPull(id, path, serializeSceneFile(s, 'Refused.'), 'r3', r.localRev - 1)).toBe(false);
    expect(await kept()).toEqual([]);
    expect(await kept('newscene0001')).toEqual([]);
  });

  it('applyPull over an entry and over a trash file keeps them under their item', async () => {
    const { store, id, s, path, clean, kept } = await book();
    const entry = await store.createBibleEntry(id, 'character', 'Mara');
    await store.writeBibleEntry(id, entry, 'A pilot.');
    const e = await clean(biblePath(entry.id));
    await store.applyPull(id, biblePath(entry.id), serializeBibleFile(entry, 'A keeper.'), 'e2', e.localRev);
    expect((await kept(entry.id)).at(-1)).toEqual(['pull', 'A pilot.']);

    await store.trash(id, s.id);
    const trash = `trash/${s.id}.md`;
    const t = await clean(trash);
    await store.applyPull(id, trash, serializeSceneFile(s, 'Other words in the trash.'), 't2', t.localRev);
    const [v] = await store.history.listVersions(id, s.id);
    expect(v).toMatchObject({ reason: 'pull', path: trash, itemId: s.id });
    expect(path).not.toBe(trash);
  });

  it('applyPull never keeps a note file', async () => {
    const { store, id } = await book();
    const path = notePath('note00000001');
    const event = { id: 'note00000001', kind: 'note' as const, note: 'note00000001', target: null, on: '', source: 'writer' as const, at: new Date(T0).toISOString(), text: 'A thought.' };
    await store.addNoteEvent(id, event);
    const r = (await store.db.files.get([id, path]))!;
    await store.markPushed(id, path, r.localRev, 'n1', r.text);
    expect(await store.applyPull(id, path, serializeNoteFile({ ...event, text: 'Another.' }), 'n2', r.localRev)).toBe(true);
    expect((await store.history.historySize(id)).versions).toBe(0);
  });

  it('applyRemoteDelete keeps the text before it removes the file, as “remote-delete”; a refusal keeps nothing', async () => {
    const { store, id, s, path, clean, kept, row } = await book();
    await store.writeScene(id, s, 'Dirty.');
    expect(await store.applyRemoteDelete(id, path, (await row())!.localRev)).toBe(false);
    expect((await kept()).map(([reason]) => reason)).toEqual(['writing']);
    const r = await clean();
    expect(await store.applyRemoteDelete(id, path, r.localRev)).toBe(true);
    expect(await row()).toBeUndefined();
    expect((await kept()).at(-1)).toEqual(['remote-delete', 'Dirty.']);
  });

  it('“Keep other device” keeps this device’s text as “conflict”, and still makes the trash entry', async () => {
    const { store, id, s, path, kept, row } = await book();
    await store.writeScene(id, s, 'Mine.');
    await store.recordConflict(id, path, serializeSceneFile(s, 'Theirs.'), 'r5');
    expect(await store.resolveConflict(id, path, 'remote', { localText: (await row())!.text, remoteRev: 'r5' })).toBe('resolved');
    expect((await kept()).at(-1)).toEqual(['conflict', 'Mine.']);
    const trash = (await store.listFiles(id)).filter((f) => f.path.startsWith('trash/'));
    expect(trash.map((f) => parseSceneFile(f.text).body)).toEqual(['Mine.']);
  });

  it('“Keep this device”, “Keep both” and a choice the writer was not shown keep nothing', async () => {
    const { store, id, s, path, kept, row } = await book();
    await store.writeScene(id, s, 'Mine.');
    const before = await kept();
    await store.recordConflict(id, path, serializeSceneFile(s, 'Theirs.'), 'r5');
    expect(await store.resolveConflict(id, path, 'remote', { localText: 'not what is there', remoteRev: 'r5' })).toBe('changed');
    expect(await store.resolveConflict(id, path, 'local', { localText: (await row())!.text, remoteRev: 'r5' })).toBe('resolved');
    await store.recordConflict(id, path, serializeSceneFile(s, 'Theirs again.'), 'r6');
    expect(await store.resolveConflict(id, path, 'both', { localText: (await row())!.text, remoteRev: 'r6' })).toBe('resolved');
    expect(await kept()).toEqual(before);
  });

  it('merged marks, pushes and moving to the trash keep nothing: no text is replaced', async () => {
    const { store, id, s, path, clean } = await book();
    const r = await clean();
    const marked = serializeSceneFile({ ...s, done: true }, 'The river dropped.');
    expect(await store.saveMergedScene(id, path, marked, r.localRev, 'r2')).toBe(true);
    await store.markPushing(id, path, marked);
    await store.adoptRemoteRev(id, path, 'r3');
    await store.trash(id, s.id);
    expect((await store.history.historySize(id)).versions).toBe(0);
  });
});

describe('project.json (F24): kept before a pull, a merge and an import, at most once an hour', () => {
  async function cleanManifest(b: Awaited<ReturnType<typeof book>>, rev: string) {
    const r = (await b.row(MANIFEST))!;
    await b.store.markPushed(b.id, MANIFEST, r.localRev, rev, r.text);
    return (await b.row(MANIFEST))!;
  }
  const reasons = async (b: Awaited<ReturnType<typeof book>>) => (await b.store.history.listVersions(b.id, MANIFEST)).reverse().map((v) => v.reason);

  it('a pulled list that replaces a clean one keeps it as “pull”, with the book’s title and no words counted', async () => {
    const b = await book();
    const r = await cleanManifest(b, 'm1');
    const pulled = serializeManifest({ ...parseManifest(r.text), title: 'The Salt Road, again' });
    expect(await b.store.applyPull(b.id, MANIFEST, pulled, 'm2', r.localRev)).toBe(true);
    const [v] = await b.store.history.listVersions(b.id, MANIFEST);
    expect(v).toMatchObject({ reason: 'pull', itemId: MANIFEST, path: MANIFEST, title: 'The Salt Road', words: 0 });
    expect((await b.store.history.readVersion(v!.id))!.text).toBe(r.text);
  });

  it('keeps at most one version an hour, whatever replaces the list', async () => {
    const b = await book();
    let r = await cleanManifest(b, 'm1');
    const next = (title: string) => serializeManifest({ ...parseManifest(r.text), title });
    await b.store.applyPull(b.id, MANIFEST, next('Two'), 'm2', r.localRev);
    at(30 * MIN);
    r = (await b.row(MANIFEST))!;
    await b.store.applyPull(b.id, MANIFEST, next('Three'), 'm3', r.localRev);
    r = (await b.row(MANIFEST))!;
    expect(await b.store.saveMergedManifest(b.id, parseManifest(next('Four')), r.localRev, { text: next('Three'), remoteRev: 'm4' })).toBe(true);
    await importChapters(b.store, b.id, [{ title: 'One', scenes: [{ title: 'Dawn', body: 'Alpha.' }] }]);
    expect(await reasons(b)).toEqual(['pull']);
    at(61 * MIN);
    r = (await b.row(MANIFEST))!;
    expect(await b.store.saveMergedManifest(b.id, parseManifest(next('Five')), r.localRev, { text: next('Four'), remoteRev: 'm5' })).toBe(true);
    expect(await reasons(b)).toEqual(['pull', 'pull']);
  });

  it('a merge that is refused, and a pull of the same list, keep nothing', async () => {
    const b = await book();
    const r = await cleanManifest(b, 'm1');
    expect(await b.store.saveMergedManifest(b.id, parseManifest(r.text), r.localRev - 1, { text: r.text, remoteRev: 'm2' })).toBe(false);
    expect(await b.store.applyPull(b.id, MANIFEST, r.text, 'm2', r.localRev)).toBe(true);
    expect(await reasons(b)).toEqual([]);
  });

  it('an import keeps the list once as “import”, and no version of any scene: it replaces no text (F12)', async () => {
    const b = await book();
    const before = (await b.row(MANIFEST))!.text;
    await importChapters(b.store, b.id, [
      { title: 'One', scenes: [{ title: 'Dawn', body: 'Alpha beta.' }, { title: 'Scene 2', body: 'Gamma.' }] },
      { title: 'Two', scenes: [{ title: 'Scene 1', body: 'Delta.' }] },
    ]);
    const all = await b.store.history.db.versions.where('projectId').equals(b.id).toArray();
    expect(all.map((v) => [v.itemId, v.reason])).toEqual([[MANIFEST, 'import']]);
    expect((await b.store.history.readVersion(all[0]!.id))!.text).toBe(before);

    const film = await book('screenplay');
    await importScenes(film.store, film.id, { scenes: ['INT. A - DAY\n', 'INT. B - DAY\n'], author: 'Mara' });
    const kept = await film.store.history.db.versions.where('projectId').equals(film.id).toArray();
    expect(kept.map((v) => [v.itemId, v.reason])).toEqual([[MANIFEST, 'import']]);
  });

  it('the writer’s own changes to the list (a new scene, a move, a label) keep no version of it', async () => {
    const b = await book();
    await b.store.createScene(b.id, null, 'Two');
    await b.store.addLabel(b.id, 'Draft');
    await b.store.trash(b.id, b.s.id);
    expect(await reasons(b)).toEqual([]);
  });
});

describe('restoreVersion (F14): the text of a version, under the card as it is now', () => {
  async function withVersion() {
    const b = await book();
    await b.store.writeScene(b.id, b.s, 'Second draft.');
    const [first] = await b.versions();
    at(MIN);
    await b.store.writeScene(b.id, { ...b.s, title: 'High water', synopsis: 'It rains.', status: 'first-draft', labels: ['label0000001'], done: true }, 'Second draft.');
    return { ...b, first: first as Version };
  }

  it('keeps the current text first, as “restore”, within the ten minutes too, and brings back the text only', async () => {
    const { store, id, s, first, kept, row } = await withVersion();
    const before = (await row())!;
    expect(await store.restoreVersion(id, first.id)).toEqual({ kind: 'scene', id: s.id, changed: true });
    const { meta, body } = await store.readScene(id, s.id);
    expect(body).toBe('The river dropped.');
    expect(meta).toMatchObject({ title: 'High water', synopsis: 'It rains.', status: 'first-draft', labels: ['label0000001'], done: true });
    expect(await kept()).toEqual([
      ['writing', 'The river dropped.'],
      ['restore', 'Second draft.'],
    ]);
    // An ordinary edit for sync: dirty, one revision on, the remote revision left alone.
    expect(await row()).toMatchObject({ dirty: true, localRev: before.localRev + 1, remoteRev: before.remoteRev });
    expect((await store.sceneIndex(id)).find((e) => e.id === s.id)).toMatchObject({ title: 'High water', words: 3 });
  });

  it('restoring back again loses nothing: every text is still a version', async () => {
    const { store, id, s, first, versions } = await withVersion();
    await store.restoreVersion(id, first.id);
    const second = (await versions()).find((v) => v.reason === 'restore')!;
    expect(await store.restoreVersion(id, second.id)).toMatchObject({ changed: true });
    expect((await store.readScene(id, s.id)).body).toBe('Second draft.');
    const bodies = (await versions()).map((v) => v.body);
    expect(bodies).toContain('The river dropped.');
    expect(bodies).toContain('Second draft.');
  });

  it('a version that holds the current text changes nothing and keeps nothing', async () => {
    const { store, id, s, first, kept, row } = await withVersion();
    await store.writeScene(id, s, 'The river dropped.');
    const before = (await row())!;
    const versions = await kept();
    expect(await store.restoreVersion(id, first.id)).toEqual({ kind: 'scene', id: s.id, changed: false });
    expect(await row()).toEqual(before);
    expect(await kept()).toEqual(versions);
  });

  it('restores an entry under its current title, type and aliases', async () => {
    const { store, id, versions } = await book();
    const entry = await store.createBibleEntry(id, 'character', 'Mara');
    await store.writeBibleEntry(id, entry, 'A pilot.');
    at(11 * MIN);
    await store.writeBibleEntry(id, { ...entry, title: 'Mara Voss', aliases: ['M'] }, 'A keeper.');
    const old = (await versions(entry.id)).find((v) => v.body === 'A pilot.')!;
    expect(await store.restoreVersion(id, old.id)).toEqual({ kind: 'bible', id: entry.id, changed: true });
    const now = await store.readBibleEntry(id, entry.id);
    expect(now.body).toBe('A pilot.');
    expect(now.meta).toMatchObject({ title: 'Mara Voss', type: 'character', aliases: ['M'] });
    expect(parseBibleFile((await store.db.files.get([id, biblePath(entry.id)]))!.text).body).toBe('A pilot.');
    expect((await versions(entry.id)).at(-1)).toMatchObject({ reason: 'restore', body: 'A keeper.' });
  });

  it('changes nothing for a version that is gone, of another book, of project.json, or of an item not in the book', async () => {
    const { store, id, s, first, row } = await withVersion();
    const other = await store.createProject('Other', 'novel');
    const foreign = (await store.history.keep(other.id, scenePath('novel', s.id), serializeSceneFile(s, 'Foreign.'), 'writing', 'x'))!;
    const list = (await store.history.keep(id, MANIFEST, (await row(MANIFEST))!.text, 'pull', 'x'))!;
    const before = (await row())!;
    expect(await store.restoreVersion(id, 'nosuchversion')).toBeNull();
    expect(await store.restoreVersion(id, foreign.id)).toBeNull();
    expect(await store.restoreVersion(id, list.id)).toBeNull();
    expect(await row()).toEqual(before);
    await store.trash(id, s.id);
    expect(await store.restoreVersion(id, first.id)).toBeNull();
    expect((await store.listFiles(id)).filter((f) => f.path.startsWith('manuscript/'))).toEqual([]);
  });
});

describe('each reason comes from its own path and no other', () => {
  it('writing, assistant, restore, pull, conflict, remote-delete on a scene; pull and import on project.json', async () => {
    const { store, id, s, path, clean, row, versions } = await book();
    await store.writeScene(id, s, 'a'); // writing
    await store.writeScene(id, s, 'b', { keep: 'assistant' });
    const first = (await versions())[0]!;
    await store.restoreVersion(id, first.id);
    let r = await clean(path, 'r1');
    await store.applyPull(id, path, serializeSceneFile(s, 'c'), 'r2', r.localRev);
    await store.writeScene(id, s, 'd');
    await store.recordConflict(id, path, serializeSceneFile(s, 'e'), 'r3');
    await store.resolveConflict(id, path, 'remote', { localText: (await row())!.text, remoteRev: 'r3' });
    r = (await row())!;
    await store.applyRemoteDelete(id, path, r.localRev);
    expect((await versions()).map((v) => [v.reason, v.body])).toEqual([
      ['writing', 'The river dropped.'],
      ['assistant', 'a'],
      ['restore', 'b'],
      ['pull', 'The river dropped.'],
      ['conflict', 'd'],
      ['remote-delete', 'e'],
    ]);
  });
});

describe('the guard itself', () => {
  it('reports a body replaced, and a file deleted, that no version held', async () => {
    const { store, id, s, path, row } = await book();
    const r = (await row())!;
    await store.db.files.put({ ...r, text: serializeSceneFile(s, 'Written straight over.'), dirty: false });
    expect(takeUnkept()).toEqual([{ projectId: id, path, what: 'replaced', body: 'The river dropped.' }]);
    await store.db.files.delete([id, path]);
    expect(takeUnkept()).toEqual([{ projectId: id, path, what: 'deleted', body: 'Written straight over.' }]);
  });

  it('reports a version kept only after the write, and the writer’s own write once ten minutes have passed', async () => {
    const { store, id, s, path, row } = await book();
    const r = (await row())!;
    await store.db.files.put({ ...r, text: serializeSceneFile(s, 'Over.'), dirty: false });
    await store.history.keep(id, path, r.text, 'pull', 'Low water');
    expect(takeUnkept()).toHaveLength(1);
    // A version of the item now exists: the writer's own write within ten minutes of it is allowed…
    const second = (await row())!;
    await store.db.files.put({ ...second, text: serializeSceneFile(s, 'Typed.'), dirty: true });
    expect(takeUnkept()).toEqual([]);
    // …a write by sync is not, nor the writer's own once the ten minutes are over.
    const third = (await row())!;
    await store.db.files.put({ ...third, text: serializeSceneFile(s, 'Pulled.'), dirty: false });
    expect(takeUnkept()).toHaveLength(1);
    at(11 * MIN);
    await store.db.files.put({ ...third, text: serializeSceneFile(s, 'Typed late.'), dirty: true });
    expect(takeUnkept()).toHaveLength(1);
  });

  it('a version kept on one device does not stand for a keep on another device holding the same book (T2 review I1)', async () => {
    const A = await book();
    const B = new ProjectStore(`keep-${Date.now()}-${n++}`);
    await B.open();
    const r = (await A.row())!;
    // The same book and file on B, as a download would leave it: clean.
    await B.db.projects.put({ id: A.id, title: 'The Salt Road', kind: 'novel', updated: '' });
    await B.db.files.put({ ...r, dirty: false, remoteRev: 'r1' });
    await A.store.history.keep(A.id, A.path, r.text, 'pull', 'Low water');
    await B.db.files.put({ ...r, text: serializeSceneFile(A.s, 'Pulled over it on B.'), dirty: false, remoteRev: 'r2' });
    expect(takeUnkept()).toEqual([{ projectId: A.id, path: A.path, what: 'replaced', body: 'The river dropped.' }]);
    // Nor does A's version open B's ten minutes of writing.
    const second = (await B.db.files.get([A.id, A.path]))!;
    await B.db.files.put({ ...second, text: serializeSceneFile(A.s, 'Typed on B.'), dirty: true });
    expect(takeUnkept()).toHaveLength(1);
    // B's own version does.
    await B.history.keep(A.id, A.path, serializeSceneFile(A.s, 'Typed on B.'), 'pull', 'Low water');
    const third = (await B.db.files.get([A.id, A.path]))!;
    await B.db.files.put({ ...third, text: serializeSceneFile(A.s, 'Pulled again.'), dirty: false });
    expect(takeUnkept()).toEqual([]);
  });

  it('allows a card change, a move to the trash, a note file and a deleted book', async () => {
    const { store, id, s, row } = await book();
    const r = (await row())!;
    await store.db.files.put({ ...r, text: serializeSceneFile({ ...s, title: 'Other' }, 'The river dropped.') });
    await store.trash(id, s.id);
    const again = await store.createScene(id, null, 'Again', 'text', 'Words.');
    await store.deleteProject(id);
    expect(again.id).not.toBe(s.id);
    expect(takeUnkept()).toEqual([]);
  });
});
