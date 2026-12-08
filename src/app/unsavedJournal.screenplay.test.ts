// The unsaved-text journal for screenplay scenes (preflight F5): records go under their own prefix,
// which does not start with JOURNAL_PREFIX, so an older version of the app in another tab never
// reads (and throws away) a screenplay scene's unsaved words.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  JOURNAL_PREFIX,
  SCRIPT_JOURNAL_PREFIX,
  journalDrop,
  journalEdit,
  journalEntry,
  journalHas,
  journalSaved,
  journalScriptEdit,
  recoverBook,
  recoverUnsaved,
} from './unsavedJournal';
import { ProjectStore } from '../store/projectStore';
import { setBookLocks } from './bookLock';
import type { SceneMeta } from '../project/types';
import { countsSettled } from '../goals/counter';
import { deviceId } from '../goals/device';
import { localDay } from '../goals/days';
import { parseStats, statsPath } from '../goals/stats';

let n = 0;
let store: ProjectStore;
let pid: string;
let meta: SceneMeta;
const SCRIPT = 'INT. DOCK - NIGHT\n\nMARA\nLate again.\n';

beforeEach(async () => {
  localStorage.clear();
  store = new ProjectStore(`journal-script-${Date.now()}-${n++}`);
  await store.open();
  pid = (await store.createProject('Script', 'screenplay')).id;
  meta = await store.createScene(pid, null, '');
  await store.writeScene(pid, meta, 'Stored.\n');
  meta = (await store.readScene(pid, meta.id)).meta;
});

afterEach(() => {
  vi.restoreAllMocks();
  setBookLocks(undefined);
  localStorage.clear();
});

const scriptKey = (id: string) => `${SCRIPT_JOURNAL_PREFIX}${pid}/${id}`;

/**
 * What today's app (4082c3f) does at start: every key under its prefix is read as a scene record
 * and removed, whether or not the scene was found (unsavedJournal.ts recoverEntry, journalKeys).
 */
async function olderVersionRecoverUnsaved(s: ProjectStore): Promise<void> {
  const keys = Object.keys(localStorage).filter((k) => k.startsWith('inkcomplete:unsaved:') || k.startsWith('inkcomplete:unsaved-bible:'));
  for (const key of keys) {
    const [projectId, sceneId] = key.slice(key.indexOf(':', 'inkcomplete:'.length) + 1).split('/');
    try {
      if (projectId && sceneId) await s.readScene(projectId, sceneId);
    } catch {
      /* the older version looked for manuscript/<id>.md only: NotFoundError, the record is removed */
    }
    localStorage.removeItem(key);
  }
}

describe('unsaved journal: screenplay scenes', () => {
  it('the prefix is its own and does not start with the scene prefix', () => {
    expect(SCRIPT_JOURNAL_PREFIX).toBe('inkcomplete:unsaved-script:');
    expect(SCRIPT_JOURNAL_PREFIX.startsWith(JOURNAL_PREFIX)).toBe(false);
  });

  it('records each edit synchronously under the screenplay prefix, never under the scene prefix', () => {
    journalScriptEdit(pid, meta, SCRIPT, 1);
    expect(localStorage.getItem(scriptKey(meta.id))).not.toBeNull();
    expect(localStorage.getItem(`${JOURNAL_PREFIX}${pid}/${meta.id}`)).toBeNull();
    expect(journalHas(pid, meta.id)).toBe(true);
    expect(journalEntry(pid, meta.id, 'script')).toMatchObject({ body: SCRIPT });
    expect(journalEntry(pid, meta.id)).toBeNull();
  });

  it('a confirmed save removes the record; drop removes it', () => {
    journalScriptEdit(pid, meta, SCRIPT, 1);
    journalSaved(pid, meta.id, 1, 'script');
    expect(journalHas(pid, meta.id)).toBe(false);
    journalScriptEdit(pid, meta, SCRIPT, 2);
    journalDrop(pid, meta.id, 'script');
    expect(journalHas(pid, meta.id)).toBe(false);
  });

  it('a scene-kind save or drop never touches a screenplay record', () => {
    journalScriptEdit(pid, meta, SCRIPT, 3);
    journalSaved(pid, meta.id, 3);
    journalDrop(pid, meta.id);
    expect(journalEntry(pid, meta.id, 'script')).not.toBeNull();
  });

  it('a journal entry for a .fountain scene is recovered into the .fountain file, byte for byte, and removed', async () => {
    journalScriptEdit(pid, { ...meta, labels: ['rework'] }, SCRIPT, 1);
    expect(await recoverUnsaved(store)).toBe(1);
    const read = await store.readScene(pid, meta.id);
    expect(read).toMatchObject({ body: SCRIPT, ext: 'fountain', meta: { labels: ['rework'] } });
    // Besides the scene, only this device's word record (the recovered words are counted, step 10).
    expect((await store.filePaths(pid)).filter((p) => !p.startsWith('stats/')).sort()).toEqual([`manuscript/${meta.id}.fountain`, 'project.json']);
    expect(localStorage.getItem(scriptKey(meta.id))).toBeNull();
  });

  it('recoverBook applies a book’s screenplay records too', async () => {
    journalScriptEdit(pid, meta, SCRIPT, 1);
    expect(await recoverBook(store, pid)).toBe(1);
    expect((await store.readScene(pid, meta.id)).body).toBe(SCRIPT);
  });

  it('a record for a screenplay scene that is gone is removed without writing anything', async () => {
    journalScriptEdit(pid, { ...meta, id: 'goneaway0001' }, SCRIPT, 1);
    expect(await recoverUnsaved(store)).toBe(0);
    expect(localStorage.getItem(scriptKey('goneaway0001'))).toBeNull();
    expect((await store.filePaths(pid)).sort()).toEqual([`manuscript/${meta.id}.fountain`, 'project.json']);
  });

  it('a record under the new prefix survives a recovery run by code that only knows the older prefixes', async () => {
    journalScriptEdit(pid, meta, SCRIPT, 1);
    journalEdit(pid, meta, 'Under the old prefix.', 2); // what an older tab would have written: it loses this one
    await olderVersionRecoverUnsaved(store);
    expect(localStorage.getItem(`${JOURNAL_PREFIX}${pid}/${meta.id}`)).toBeNull();
    expect(localStorage.getItem(scriptKey(meta.id))).not.toBeNull();
    expect(await recoverUnsaved(store)).toBe(1);
    expect((await store.readScene(pid, meta.id)).body).toBe(SCRIPT);
  });
});

describe('screenplay journal: recovered words are counted like a scene’s (step 10, F15)', () => {
  it('counts the words of a recovered script scene once', async () => {
    journalScriptEdit(pid, meta, 'Stored.\n\nMARA\nLate again.\n', 1);
    expect(await recoverUnsaved(store)).toBe(1);
    await countsSettled(); // the count follows the recovery, never waited for by it
    const row = await store.db.files.get([pid, statsPath(await deviceId(store))]);
    expect(parseStats(row!.text).days).toEqual({ [localDay(new Date())]: { added: 3, removed: 0 } });
  });
});
