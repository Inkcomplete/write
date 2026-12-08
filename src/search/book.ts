// Find and replace across a book (step 8, T5; preflight F9, F15, F43–F46, section H). The engine
// the Find and replace page (T7) calls: the page shows the counts these functions give, and the
// replace does exactly what the find listed.
//
// - What is looked in (F46): the text of the book's scenes, always; note pages and Sideworld
//   entries when asked. Never titles, cards, plot notes, post-its, the trash or another book. Not
//   offered in a screenplay: every function refuses one (ScreenplayNotSearchedError).
// - A replace (F43, F44): for each chosen scene whose file is still the one the find read
//   (`localRev`), the text is replaced through the editor's Markdown reading (./text.ts), the old
//   text is kept as a version (`replace`), and the new text written only over that same row
//   (`ProjectStore.replaceBody`). Only scenes whose text changes are written. Each replace is one
//   batch in the history database naming every scene it wrote, the version kept and the digest of
//   the text written; the newest five batches of a book are kept.
// - Undo (F43, G14): a scene is put back only while its text is still the one the replace wrote
//   (by digest); the text it replaces is kept first (`restore`).
// The app layer around these (pending saves, another tab, sync, the open editor) is
// src/app/replaceInBook.ts.
import { sceneIds, formatSceneNumber } from '../project/binder';
import { biblePath, scenePath } from '../project/paths';
import { newId } from '../project/ids';
import { parseSceneFile } from '../project/sceneFile';
import { parseNoteFile } from '../notes/noteFile';
import { foldNotes } from '../notes/fold';
import { findAnchor, plainTextOfMarkdown } from '../notes/anchor';
import type { TextAnchor } from '../notes/types';
import type { BatchRow } from '../history/historyDb';
import type { ProjectStore } from '../store/projectStore';
import { findInText, isSearchable, replaceInText, type Match, type Query, type Which } from './text';

/** At most this many matches are listed (F46); every match is still counted and replaced. */
export const MATCH_LIST_LIMIT = 5000;
/** The replaces of a book kept for `Undo this replace` (F43). */
export const REPLACES_KEPT = 5;

/** Find and replace is not offered in a screenplay (F9, F36, G10). */
export class ScreenplayNotSearchedError extends Error {
  constructor() {
    super('Find and replace is not offered in a screenplay');
    this.name = 'ScreenplayNotSearchedError';
  }
}

/** Where to look: the book's scenes, plus note pages and entries when ticked; or one item only (`This scene`). */
export interface FindScope {
  /** An item id: look in that scene, note page or entry only, whatever the boxes say. */
  scene?: string;
  notePages: boolean;
  bible: boolean;
}

export type FoundKind = 'scene' | 'note-page' | 'entry';

/** An item with at least one match. */
export interface FoundScene {
  itemId: string;
  kind: FoundKind;
  /** The title on its card, as stored ('' for an untitled one). */
  title: string;
  /** Its number in the book ("1.2"), as the binder writes it; null for a note page or an entry. */
  number: string | null;
  /** The revision of the file the find read: hand it back in the replace's choice. */
  localRev: number;
  /** Every match in the item. */
  count: number;
  /** The matches listed, in reading order: all of them, until the book's list reaches MATCH_LIST_LIMIT. */
  matches: Match[];
  /** Notes (not in the trash) whose words overlap a match (F15). */
  notesAffected: number;
  /** An unsettled conflict is recorded for its file: a replace leaves it alone. */
  conflict: boolean;
}

export interface FindResult {
  /** Items with a match: scenes and note pages in book order, then entries in the Sideworld's order. */
  scenes: FoundScene[];
  /** Every match, listed or not. */
  matches: number;
  /** Matches listed (at most MATCH_LIST_LIMIT). */
  listed: number;
  /** Notes on words a replace of every match would change. */
  notesAffected: number;
}

/** A scene to replace in, as the find read it, and which of its matches (`'all'`, or places in its list). */
export interface ReplaceChoice {
  itemId: string;
  localRev: number;
  which: Which;
}

export interface ReplaceResult {
  /** The batch to undo; null when nothing was written. */
  batchId: string | null;
  /** Scenes written, and the matches replaced in them. */
  scenes: number;
  matches: number;
  /** Scenes left alone because their file changed (or went) since the find. */
  skippedChanged: number;
  /** Scenes left alone because of an unsettled conflict. */
  skippedConflict: number;
  /** Scenes where the replace changed nothing (a text replaced by itself): not written. */
  unchanged: number;
  /** A failure stopped the run part-way: the scenes already written stay, in the batch. */
  stopped: boolean;
  /** Why it stopped: history could not keep a text first (`not-kept`), or something else went wrong (`failed`); null when it did not stop (M4). */
  stopReason: 'not-kept' | 'failed' | null;
  /** The item it stopped at (nothing written there, nor after it); null when it did not stop, or stopped after the last. */
  stoppedAt: string | null;
  /** The ids written, in order. */
  written: string[];
}

export interface UndoResult {
  /** Scenes put back. */
  restored: number;
  /** Scenes left alone: skippedChanged + skippedNoVersion + skippedConflict. */
  skipped: number;
  /** Their text is not the one the replace wrote (changed since, trashed, gone). */
  skippedChanged: number;
  /** The version kept before the replace is no longer in History (cleared). */
  skippedNoVersion: number;
  skippedConflict: number;
  stopped: boolean;
  /** The batch is not on this device (older than the last five, or history cleared): nothing done. */
  gone: boolean;
  restoredIds: string[];
}

/** An earlier replace, for `Earlier replaces on this device`. */
export interface ReplaceRecord {
  id: string;
  at: string;
  find: string;
  replace: string;
  matchCase: boolean;
  wholeWords: boolean;
  /** Scenes it wrote. */
  scenes: number;
  /** Of those, the ones not yet put back. */
  undoable: number;
}

/** SHA-256 of the text's UTF-8 bytes, lower-case hex: what a batch records of the text it wrote. */
export async function textDigest(text: string): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  return Array.from(hash, (b) => b.toString(16).padStart(2, '0')).join('');
}

const bodyOf = (text: string): string => parseSceneFile(text).body;

async function refuseScreenplay(store: ProjectStore, projectId: string) {
  const m = await store.loadManifest(projectId);
  if (m.kind === 'screenplay') throw new ScreenplayNotSearchedError();
  return m;
}

/** The anchors of the book's notes (not in the trash) on a scene, note page or entry, by item id. */
async function anchorsByItem(store: ProjectStore, projectId: string): Promise<Map<string, TextAnchor[]>> {
  const events = (await store.listNoteFiles(projectId)).flatMap(({ path, text }) => {
    const e = parseNoteFile(path, text);
    return e ? [e] : [];
  });
  const out = new Map<string, TextAnchor[]>();
  for (const note of foldNotes(events)) {
    const t = note.target;
    if (note.trashed || !t || (t.kind !== 'scene' && t.kind !== 'entry') || !t.anchor) continue;
    out.set(t.id, [...(out.get(t.id) ?? []), t.anchor]);
  }
  return out;
}

/** Every match of the query in the book, item by item (F46), with the notes a replace would touch (F15). */
export async function findInBook(store: ProjectStore, projectId: string, query: Query, scope: FindScope): Promise<FindResult> {
  const m = await refuseScreenplay(store, projectId);
  const result: FindResult = { scenes: [], matches: 0, listed: 0, notesAffected: 0 };
  if (!isSearchable(query)) return result;
  const [files, index, entries, anchors] = await Promise.all([
    store.searchFiles(projectId),
    store.sceneIndex(projectId),
    store.bibleIndex(projectId),
    anchorsByItem(store, projectId),
  ]);
  const byPath = new Map(files.map((f) => [f.path, f]));
  const noteIds = new Set(index.filter((e) => e.page === 'note').map((e) => e.id));
  const titles = new Map(index.map((e) => [e.id, e.title]));
  const items: { itemId: string; kind: FoundKind; title: string; path: string }[] = [
    ...sceneIds(m.binder).map((id) => ({ itemId: id, kind: (noteIds.has(id) ? 'note-page' : 'scene') as FoundKind, title: titles.get(id) ?? '', path: scenePath('novel', id) })),
    ...entries.map((e) => ({ itemId: e.id, kind: 'entry' as const, title: e.title, path: biblePath(e.id) })),
  ];
  const wanted = items.filter((i) =>
    scope.scene !== undefined ? i.itemId === scope.scene : i.kind === 'scene' || (i.kind === 'note-page' && scope.notePages) || (i.kind === 'entry' && scope.bible),
  );
  for (const item of wanted) {
    const file = byPath.get(item.path);
    if (!file) continue;
    const body = bodyOf(file.text);
    const matches = findInText(body, query);
    if (matches.length === 0) continue;
    const plain = plainTextOfMarkdown(body);
    const notesAffected = (anchors.get(item.itemId) ?? []).filter((a) => {
      const at = findAnchor(plain, a);
      return at !== null && matches.some((mt) => at.from < mt.to && mt.from < at.to);
    }).length;
    const room = Math.max(0, MATCH_LIST_LIMIT - result.listed);
    const listed = matches.slice(0, room);
    result.listed += listed.length;
    result.matches += matches.length;
    result.notesAffected += notesAffected;
    result.scenes.push({
      itemId: item.itemId,
      kind: item.kind,
      title: item.title,
      number: item.kind === 'scene' ? formatSceneNumber(m.binder, item.itemId, noteIds) : null,
      localRev: file.localRev,
      count: matches.length,
      matches: listed,
      notesAffected,
      conflict: file.conflict,
    });
  }
  return result;
}

/** The choice that replaces every match the find found (`Replace all`). */
export function replaceAllOf(found: FindResult): ReplaceChoice[] {
  return found.scenes.map((s) => ({ itemId: s.itemId, localRev: s.localRev, which: 'all' }));
}

/** The batches of a book, newest first. */
async function batchesOf(store: ProjectStore, projectId: string): Promise<BatchRow[]> {
  return (await store.history.db.batches.where('[projectId+at]').between([projectId, ''], [projectId, '￿']).toArray()).reverse();
}

/**
 * Replaces the chosen matches (F43–F45). Each scene is written only if its file is still the one
 * the find read and the replace changes its text; its old text is kept first. Stops at the first
 * failure (history could not keep a text, the store refused): what was written stays, each with its
 * version, and the batch names it. Throws, writing nothing, for a screenplay or a replacement
 * holding a line break.
 */
export async function replaceInBook(store: ProjectStore, projectId: string, query: Query, replacement: string, selection: readonly ReplaceChoice[]): Promise<ReplaceResult> {
  await refuseScreenplay(store, projectId);
  if (/[\r\n]/.test(replacement)) throw new Error('A replacement is one line');
  const result: ReplaceResult = { batchId: null, scenes: 0, matches: 0, skippedChanged: 0, skippedConflict: 0, unchanged: 0, stopped: false, stopReason: null, stoppedAt: null, written: [] };
  if (!isSearchable(query)) return result;
  const batches = store.history.db.batches;
  let batch: BatchRow | null = null;
  try {
    for (const [i, choice] of selection.entries()) {
      result.stoppedAt = choice.itemId; // cleared below unless the run stops here
      const file = await store.readItem(projectId, choice.itemId);
      if (!file || file.localRev !== choice.localRev) {
        result.skippedChanged++;
        continue;
      }
      const body = bodyOf(file.text);
      const replaced = replaceInText(body, query, replacement, choice.which);
      if (replaced.body === body) {
        result.unchanged++;
        continue;
      }
      if (!batch) {
        // Before the first write, so that every scene written is in it.
        const newest = (await batchesOf(store, projectId))[0];
        let at = new Date().toISOString();
        if (newest && newest.at >= at) at = new Date(Date.parse(newest.at) + 1).toISOString();
        batch = { id: newId(), projectId, at, find: query.text, replace: replacement, matchCase: query.matchCase, wholeWords: query.wholeWords, items: [] };
        await batches.put(batch);
      }
      const done = await store.replaceBody(projectId, file.path, file.localRev, replaced.body, 'replace');
      if (done.status === 'written') {
        // A replace is always kept first (replaceBody writes nothing otherwise), so its version is known.
        batch.items.push({ itemId: choice.itemId, versionId: done.versionId!, afterDigest: await textDigest(bodyOf(done.text)) });
        result.scenes++;
        result.matches += replaced.replaced;
        result.written.push(choice.itemId);
        // Written: should the batch not store now, the run stops at the next one, not this one (T5 review M2).
        result.stoppedAt = selection[i + 1]?.itemId ?? null;
        await batches.put(batch);
      } else if (done.status === 'conflict') result.skippedConflict++;
      else if (done.status === 'not-kept') {
        result.stopped = true;
        result.stopReason = 'not-kept';
        break;
      } else result.skippedChanged++;
    }
  } catch (e) {
    console.error(e);
    result.stopped = true;
    result.stopReason = 'failed';
  }
  if (!result.stopped) result.stoppedAt = null;
  if (batch) {
    try {
      if (batch.items.length === 0) await batches.delete(batch.id);
      else {
        // Every scene written is in the stored batch: a put that failed after a write is tried once more.
        if (((await batches.get(batch.id))?.items.length ?? -1) < batch.items.length) await batches.put(batch);
        result.batchId = batch.id;
        const older = (await batchesOf(store, projectId)).slice(REPLACES_KEPT).map((b) => b.id);
        if (older.length) await batches.bulkDelete(older);
      }
    } catch (e) {
      console.error(e);
    }
  }
  return result;
}

/**
 * Puts back what a replace wrote: every scene of the batch, or the one `itemId` names, while its
 * text is still the one the replace wrote (by digest; a change of its card alone does not count).
 * The text it replaces is kept first (`restore`); the text put back goes under the card as it is
 * now. A scene already put back is passed over without a count. Stops at the first failure.
 */
export async function undoReplace(store: ProjectStore, batchId: string, itemId?: string): Promise<UndoResult> {
  const result: UndoResult = { restored: 0, skipped: 0, skippedChanged: 0, skippedNoVersion: 0, skippedConflict: 0, stopped: false, gone: false, restoredIds: [] };
  const batches = store.history.db.batches;
  const batch = await batches.get(batchId);
  if (!batch) return { ...result, gone: true };
  await refuseScreenplay(store, batch.projectId);
  try {
    for (const item of batch.items) {
      if (item.undone || (itemId !== undefined && item.itemId !== itemId)) continue;
      const version = await store.history.readVersion(item.versionId);
      if (!version || version.version.projectId !== batch.projectId) {
        result.skippedNoVersion++;
        continue;
      }
      const file = await store.readItem(batch.projectId, item.itemId);
      if (!file || (await textDigest(bodyOf(file.text))) !== item.afterDigest) {
        result.skippedChanged++;
        continue;
      }
      const done = await store.replaceBody(batch.projectId, file.path, file.localRev, bodyOf(version.text), 'restore');
      if (done.status === 'changed' || done.status === 'gone') result.skippedChanged++;
      else if (done.status === 'conflict') result.skippedConflict++;
      else if (done.status === 'not-kept') {
        result.stopped = true;
        break;
      } else {
        item.undone = true;
        result.restored++;
        result.restoredIds.push(item.itemId);
        await batches.put(batch);
      }
    }
  } catch (e) {
    console.error(e);
    result.stopped = true;
  }
  result.skipped = result.skippedChanged + result.skippedNoVersion + result.skippedConflict;
  return result;
}

/** The book's replaces kept on this device, newest first (at most REPLACES_KEPT). */
export async function listReplaces(store: ProjectStore, projectId: string): Promise<ReplaceRecord[]> {
  return (await batchesOf(store, projectId)).slice(0, REPLACES_KEPT).map((b) => ({
    id: b.id,
    at: b.at,
    find: b.find,
    replace: b.replace,
    matchCase: b.matchCase,
    wholeWords: b.wholeWords,
    scenes: b.items.length,
    undoable: b.items.filter((i) => !i.undone).length,
  }));
}
