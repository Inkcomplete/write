// The guard of "keep before you replace" (step 8, constraint 1; preflight F1, F2, F13). Loaded by
// the test setup, it watches every book database a test opens and every history database beside
// it, and notes each change of a scene's, note page's or entry's body, and each deletion of such a
// file, that no earlier version holds. The suites of the store, sync, import, history and the save
// path fail on any such change (see `keepGuardCovers`).
//
// It reads the databases through Dexie's own hooks, so it sees the write whatever code made it,
// and it imports nothing of the app but the file reader: a module loaded here cannot be mocked by
// a test any more.
//
// Allowed without a version, by rule:
// - the writer's own write (the row is left dirty) within ten minutes of a version of the item;
// - a file moved to the trash: deleted while trash/<id> holds its text; a trash copy written over
//   while another trash file holds its words;
// - the files of a book that is deleted in the same test;
// - a trash file this device removes itself (restored from the trash, deleted for good, the trash
//   emptied: step 8, constraint 4): the deletion leaves a tombstone for its path in the same
//   transaction, or the file was never synced. A removal that sync applies (another device
//   removed the file, D6) leaves neither, and must have kept the text first;
// - a blank body (nothing but white space): never kept, there is nothing to go back to;
// - notes/, images/ and project.json: not a body.
import Dexie from 'dexie';
import { parseSceneFile } from '../project/sceneFile';

export interface Unkept {
  projectId: string;
  path: string;
  what: 'replaced' | 'deleted';
  /** The body no version held. */
  body: string;
}

const WRITING_GAP_MS = 10 * 60_000;
const BOOK_FILE = /^(manuscript|bible|trash)\/([^/]+)\.(md|fountain)$/;
const bodyOf = (text: string) => parseSceneFile(text).body;
/** The clock the store reads (`new Date()`): a test that moves `Date.now` alone does not move it. */
const clock = () => new Date().getTime();
const itemOf = (path: string) => BOOK_FILE.exec(path)?.[2] ?? null;
/** The device a history database belongs to: the store names it `<book database>-history`. */
const deviceOfHistory = (db: Dexie) => db.name.replace(/-history$/, '');

/**
 * Bodies held by versions, per `<device>/<book>/<item>`, with when each was kept (ms; the newest
 * keep of that body). The device is the name of the book database: two stores holding the same
 * book in one test are two devices, and a version on one says nothing about the other (T2 review I1).
 */
const kept = new Map<string, Map<string, number>>();
/** Which kept body a version's text row holds, so a thinned or cleared version stops counting. */
const keptById = new Map<string, { key: string; body: string }>();
/** The text of every book file, per database: `<book>/<path>` → text. */
const mirrors = new WeakMap<Dexie, Map<string, string>>();
const deletedBooks = new Set<string>();
let found: (Unkept & { db: Dexie })[] = [];

function trashHolds(mirror: Map<string, string>, projectId: string, except: string, holds: (text: string) => boolean): boolean {
  const prefix = `${projectId}/trash/`;
  for (const [key, text] of mirror) if (key.startsWith(prefix) && key !== `${projectId}/${except}` && holds(text)) return true;
  return false;
}

interface FileRowLike {
  projectId: string;
  path: string;
  text: string;
  dirty?: boolean;
  remoteRev?: string | null;
}

function watchBook(db: Dexie): void {
  const mirror = new Map<string, string>();
  mirrors.set(db, mirror);
  const files = db.table<FileRowLike>('files');
  files.hook('creating', (_key, row) => {
    mirror.set(`${row.projectId}/${row.path}`, row.text);
  });
  files.hook('updating', (mods, _key, row) => {
    const next = { ...row, ...(mods as Partial<FileRowLike>) };
    const item = itemOf(row.path);
    mirror.set(`${row.projectId}/${row.path}`, next.text);
    if (item === null || typeof next.text !== 'string') return;
    const body = bodyOf(row.text);
    if (body === bodyOf(next.text) || body.trim() === '') return;
    const versions = kept.get(`${db.name}/${row.projectId}/${item}`);
    if (versions?.has(body)) return;
    // The writer's own write, within ten minutes of a version of the item (F2).
    // (A version stamped by a clock that was ahead says nothing: only times up to now count.)
    const now = clock();
    const newest = Math.max(-Infinity, ...[...(versions?.values() ?? [])].filter((at) => at <= now));
    if (next.dirty === true && now - newest < WRITING_GAP_MS) return;
    // A trash copy written over by trash(): its words were first kept as another trash entry (F13).
    if (row.path.startsWith('trash/') && trashHolds(mirror, row.projectId, row.path, (t) => bodyOf(t) === body)) return;
    found.push({ db, projectId: row.projectId, path: row.path, what: 'replaced', body });
  });
  /** Per transaction, the paths it left a tombstone for: this device's own deletions, to be carried to the storage. */
  const tombstoned = new WeakMap<object, Set<string>>();
  const noteTombstone = (row: { projectId: string; path: string }, trans: object) => {
    if (!tombstoned.has(trans)) tombstoned.set(trans, new Set());
    tombstoned.get(trans)!.add(`${row.projectId}/${row.path}`);
  };
  // (A database from before sync has no such table.)
  if (db.tables.some((t) => t.name === 'tombstones')) {
    const tombstones = db.table<{ projectId: string; path: string }>('tombstones');
    tombstones.hook('creating', (_key, row, trans) => noteTombstone(row, trans));
    tombstones.hook('updating', (_mods, _key, row, trans) => noteTombstone(row, trans));
  }
  files.hook('deleting', (_key, row, trans) => {
    mirror.delete(`${row.projectId}/${row.path}`);
    const item = itemOf(row.path);
    if (item === null) return;
    const body = bodyOf(row.text);
    if (body.trim() === '' || kept.get(`${db.name}/${row.projectId}/${item}`)?.has(body)) return;
    // Moved to the trash: trash/<id> holds the file's text (F13).
    if (!row.path.startsWith('trash/') && ['md', 'fountain'].some((ext) => mirror.get(`${row.projectId}/trash/${item}.${ext}`) === row.text)) return;
    // A trash file this device removes itself (constraint 4): never synced, or its tombstone is in this transaction.
    if (row.path.startsWith('trash/') && (row.remoteRev == null || tombstoned.get(trans)?.has(`${row.projectId}/${row.path}`))) return;
    found.push({ db, projectId: row.projectId, path: row.path, what: 'deleted', body });
  });
  db.table<{ id: string }>('projects').hook('deleting', (key) => {
    deletedBooks.add(String(key));
  });
}

interface TextRowLike {
  id: string;
  projectId: string;
  itemId: string;
  text: string;
}

function watchHistory(db: Dexie): void {
  const texts = db.table<TextRowLike>('texts');
  const device = deviceOfHistory(db);
  texts.hook('creating', (_key, row) => {
    const key = `${device}/${row.projectId}/${row.itemId}`;
    const body = bodyOf(row.text);
    let versions = kept.get(key);
    if (!versions) kept.set(key, (versions = new Map()));
    versions.set(body, clock());
    keptById.set(`${device}/${row.id}`, { key, body });
  });
  // An item's versions given to another item (text removed elsewhere, restored here as new).
  texts.hook('updating', (mods, key, row) => {
    const next = { ...row, ...(mods as Partial<TextRowLike>) };
    if (next.itemId === row.itemId) return;
    const id = `${device}/${String(key)}`;
    const was = keptById.get(id);
    if (!was) return;
    const at = kept.get(was.key)?.get(was.body) ?? clock();
    if (![...keptById].some(([other, v]) => other !== id && v.key === was.key && v.body === was.body)) kept.get(was.key)?.delete(was.body);
    const to = `${device}/${next.projectId}/${next.itemId}`;
    if (!kept.has(to)) kept.set(to, new Map());
    kept.get(to)!.set(was.body, at);
    keptById.set(id, { key: to, body: was.body });
  });
  texts.hook('deleting', (key) => {
    const id = `${device}/${String(key)}`;
    const was = keptById.get(id);
    if (!was) return;
    keptById.delete(id);
    // Another version may hold the same body.
    for (const other of keptById.values()) if (other.key === was.key && other.body === was.body) return;
    kept.get(was.key)?.delete(was.body);
  });
}

Dexie.addons.push((db) => {
  db.on('ready', () => {
    const names = new Set(db.tables.map((t) => t.name));
    if (names.has('files') && names.has('projects') && !mirrors.has(db)) watchBook(db);
    if (names.has('versions') && names.has('texts')) watchHistory(db);
  });
});

/** The changes no version held since the last call (those of a book deleted meanwhile left out), and starts afresh. */
export function takeUnkept(): Unkept[] {
  const out = found.filter((f) => !deletedBooks.has(f.projectId)).map(({ db: _db, ...rest }) => rest);
  found = [];
  return out;
}

/** The suites the guard fails: everything that writes through the store without a screen in front of it. */
export function keepGuardCovers(testPath: string): boolean {
  const path = testPath.replace(/\\/g, '/');
  return (
    /\/src\/(store|sync|io|history|search|screenplay)\//.test(path) ||
    /\/src\/app\/(autosave|unsavedJournal|useProject|restoreVersion|replaceInBook|TrashScreen|HistoryPanel|HistorySettings|FindReplace)[^/]*\.test\.tsx?$/.test(path)
  );
}
