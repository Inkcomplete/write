import Dexie from 'dexie';
import { HistoryDb, type KeepReason, type Version } from './historyDb';
import { HISTORY_CAP_BYTES, toThin } from './policy';
import { raiseHistoryNotice } from './notice';
import { newId } from '../project/ids';
import { cardIdOf, parsePath } from '../project/paths';
import { parseSceneFile } from '../project/sceneFile';
import { countWords } from '../project/wordCount';

// Earlier texts of a book's scenes, note pages, entries and project.json, on this device only
// (step 8, preflight F1, F7, F23). Callers keep the old text first and then write (constraint 1);
// a history failure never stops that write: `keep` never throws (constraint 3).

export type { KeepReason, Version } from './historyDb';

const MANIFEST = 'project.json';
const HOUR = 60 * 60_000;

/**
 * The item a path's text belongs to (F7), or null for a file that has no history (notes, pictures,
 * placings and boards, anything else). A card's text (Rule the World) is its card's: ids are made
 * by newId, so a card never shares one with a scene or an entry.
 */
function itemIdOf(path: string): string | null {
  return path === MANIFEST ? MANIFEST : (parsePath(path)?.id ?? cardIdOf(path));
}

/** Whether a scene's, note page's or entry's file holds no text: its body is empty or white space (the card is not text). */
export function isBlankBody(text: string): boolean {
  return parseSceneFile(text).body.trim() === '';
}

const utf8Length = (text: string) => new TextEncoder().encode(text).length;

/** Whether `e` is the browser saying it is out of space, bare or as Dexie wraps it (an abort whose cause it is). */
export function isQuotaError(e: unknown): boolean {
  for (let cur = e, depth = 0; cur && typeof cur === 'object' && depth < 4; depth++) {
    const { name, inner } = cur as { name?: unknown; inner?: unknown };
    if (name === 'QuotaExceededError') return true;
    cur = inner;
  }
  return false;
}

/**
 * The versions thinning never removes because they may be the only copy of a text: the newest
 * version kept as `remote-delete` of each item. That version is what lists the item under
 * "Removed from the trash on another device" and what `Restore as new` reads (F6); it leaves only
 * by the writer's own delete for good or `Clear history`, or with the book. History does not know
 * which items still have a file, so it holds the version for every item: at most one more version
 * an item.
 */
function heldAsRemoved(rows: readonly Version[]): Set<string> {
  const newest = new Map<string, Version>();
  for (const r of rows) {
    if (r.reason !== 'remote-delete') continue;
    const seen = newest.get(r.itemId);
    if (!seen || r.at > seen.at) newest.set(r.itemId, r);
  }
  return new Set([...newest.values()].map((v) => v.id));
}

/** What one save has already cost the history: passed to every `keep` and thinning the save causes. */
export interface SaveBudget {
  /** Half of the book's history was given up for this save: further refusals thin by the bands only. */
  halved: boolean;
}

export class History {
  /** Per book, when it was last thinned in this session (ms). */
  private readonly lastThin = new Map<string, number>();
  /** Per item (`<book>/<item>`), when this session last kept a version of it, by the clock as it is now (ms). */
  private readonly keptHere = new Map<string, number>();
  private readonly capBytes: number;

  constructor(
    readonly db: HistoryDb,
    options: { capBytes?: number } = {},
  ) {
    this.capBytes = options.capBytes ?? HISTORY_CAP_BYTES;
  }

  /**
   * Keeps `text` as the newest version of the item at `path`, unless it equals the item's newest
   * version (then that version is given back; a `remote-delete` only when that version is one too). Resolves to the version that holds the text, or
   * null when nothing could be kept: a path with no history, or the database refused twice. Never
   * throws: when the browser refuses the write, the book's history is thinned once (to half when
   * the browser is out of space, by the bands otherwise) and the write tried once more; then the space notice is raised and the caller's write goes ahead (F1).
   * After a kept version, the book is thinned at most once an hour.
   * A blank text (a body of nothing but white space) is never kept: there is nothing to go back
   * to. The exceptions: a text removed on another device (`remote-delete`), whose version is
   * what lists the item as removed (F6); and the text a find and replace changes (`replace`), which
   * the replace is promised to put back (F43) — a text of no-break spaces is blank to `trim()` but
   * not to the editor (T5 review I1).
   */
  async keep(
    projectId: string,
    path: string,
    text: string,
    reason: KeepReason,
    title: string,
    now: Date = new Date(),
    /** The save this keep belongs to: one save gives up half of the history at most once (T2 review M4). */
    save?: SaveBudget,
  ): Promise<Version | null> {
    const itemId = itemIdOf(path);
    if (itemId === null) return null;
    if (reason !== 'remote-delete' && reason !== 'replace' && itemId !== MANIFEST && isBlankBody(text)) return null;
    const put = async () => {
      const version = await this.put({ projectId, itemId, path, reason, title }, text, now);
      this.keptHere.set(`${projectId}/${itemId}`, now.getTime());
      return version;
    };
    let outOfSpace = false;
    try {
      const version = await put();
      await this.thinIfDue(projectId, now);
      return version;
    } catch (e) {
      console.error(e);
      outOfSpace = isQuotaError(e);
    }
    let removed = 0;
    try {
      // Only the browser being out of space gives up half of the history; any other failure thins by the bands.
      const refused = outOfSpace && !save?.halved;
      if (refused && save) save.halved = true;
      removed = (await this.thin(projectId, now, { refused })).removed;
    } catch (e) {
      console.error(e);
    }
    try {
      const version = await put();
      if (removed > 0) raiseHistoryNotice('thinned');
      return version;
    } catch (e) {
      console.error(e);
      raiseHistoryNotice('cannot-keep');
      return null;
    }
  }

  private async put(v: Pick<Version, 'projectId' | 'itemId' | 'path' | 'reason' | 'title'>, text: string, now: Date): Promise<Version> {
    const { db } = this;
    return db.transaction('rw', [db.versions, db.texts], async () => {
      const newest = await this.newestRow(v.projectId, v.itemId);
      const bytes = utf8Length(text);
      // The one text read: the newest version's, and only when its size says it could be this text.
      // A text removed on another device is listed by its reason (`listRemoved`), so it is stored
      // again unless the version that holds it says so already (T1 review I1).
      const mayStandIn = newest && newest.bytes === bytes && (v.reason !== 'remote-delete' || newest.reason === 'remote-delete');
      if (mayStandIn && (await db.texts.get(newest.id))?.text === text) return newest;
      // Strictly after the newest, so that the order of an item's versions is the order they were kept.
      let at = now.toISOString();
      if (newest && newest.at >= at) at = new Date(Date.parse(newest.at) + 1).toISOString();
      const row: Version = {
        id: newId(),
        ...v,
        at,
        words: v.itemId === MANIFEST ? 0 : countWords(parseSceneFile(text).body),
        bytes,
        marked: false,
      };
      await db.versions.add(row);
      await db.texts.add({ id: row.id, projectId: v.projectId, itemId: v.itemId, text });
      return row;
    });
  }

  /**
   * The item's newest version and when it was kept, for the keeping rules (the ten minutes of
   * writing, the minute between Claude's changes, the hour of project.json); null when it has none.
   * A version dated after `now` was stamped by a clock that was ahead (or follows one that was, as
   * the order is kept strictly increasing): its time says nothing, so `keptAt` is when this session
   * last kept a version of the item, or null when it has not (the rule then keeps once).
   */
  async lastKept(projectId: string, itemId: string, now: Date = new Date()): Promise<{ version: Version; keptAt: Date | null } | null> {
    const version = await this.newestRow(projectId, itemId);
    if (!version) return null;
    const at = Date.parse(version.at);
    if (at <= now.getTime()) return { version, keptAt: new Date(at) };
    const here = this.keptHere.get(`${projectId}/${itemId}`);
    return { version, keptAt: here !== undefined && here <= now.getTime() ? new Date(here) : null };
  }

  private newestRow(projectId: string, itemId: string): Promise<Version | undefined> {
    return this.itemVersions(projectId, itemId).last();
  }

  /** Deletes versions and their texts; call inside a transaction over both tables. */
  private async remove(ids: string[]): Promise<void> {
    await this.db.versions.bulkDelete(ids);
    await this.db.texts.bulkDelete(ids);
  }

  private itemVersions(projectId: string, itemId: string) {
    return this.db.versions.where('[projectId+itemId+at]').between([projectId, itemId, Dexie.minKey], [projectId, itemId, Dexie.maxKey]);
  }

  private async thinIfDue(projectId: string, now: Date): Promise<void> {
    const last = this.lastThin.get(projectId);
    const since = last === undefined ? Infinity : now.getTime() - last;
    if (since >= 0 && since < HOUR) return;
    try {
      await this.thin(projectId, now);
    } catch (e) {
      console.error(e);
    }
  }

  /** An item's newest version, or null: what the writing rule (T2) asks before each change of a text. */
  async newestVersion(projectId: string, itemId: string): Promise<Version | null> {
    return (await this.newestRow(projectId, itemId)) ?? null;
  }

  /** An item's versions, newest first, without their texts. */
  async listVersions(projectId: string, itemId: string): Promise<Version[]> {
    return this.itemVersions(projectId, itemId).reverse().toArray();
  }

  /** A version with its text, or null when it is gone. */
  async readVersion(id: string): Promise<{ version: Version; text: string } | null> {
    const { db } = this;
    return db.transaction('r', [db.versions, db.texts], async () => {
      const version = await db.versions.get(id);
      const text = await db.texts.get(id);
      return version && text ? { version, text: text.text } : null;
    });
  }

  /** `Keep this version` / `Stop keeping`. An id that is gone is ignored. */
  async markVersion(id: string, marked: boolean): Promise<void> {
    await this.db.versions.update(id, { marked });
  }

  /**
   * Thins one book's history by the bands and the cap (F23), never a version held as the only
   * copy of a text removed on another device (`heldAsRemoved`). After a refused write (`refused`),
   * the cap is half of what the book's history holds now, so that room is made whatever the bands
   * leave. Kept versions alone passing the cap raise no notice: the others are still kept and
   * thinned (T2 review M6); `cannot-keep` is raised only when a version could not be stored.
   */
  async thin(projectId: string, now: Date = new Date(), options: { refused?: boolean } = {}): Promise<{ removed: number }> {
    this.lastThin.set(projectId, now.getTime());
    const { db } = this;
    const removed = await db.transaction('rw', [db.versions, db.texts], async () => {
      const rows = await db.versions.where('projectId').equals(projectId).toArray();
      const held = heldAsRemoved(rows);
      let total = 0; // of the versions thinning may remove: the cap is measured on these (F23)
      for (const r of rows) if (!r.marked && !held.has(r.id)) total += r.bytes;
      const cap = options.refused ? Math.min(this.capBytes, Math.floor(total / 2)) : this.capBytes;
      // To the bands and the cap a held version is a kept one: neither removed nor counted.
      const gone = toThin(
        rows.map((r) => (held.has(r.id) ? { ...r, marked: true } : r)),
        now,
        cap,
      );
      await this.remove(gone);
      return gone.length;
    });
    return { removed };
  }

  /**
   * `Clear history`: one item's versions, or with no item every version of the book and its
   * earlier replaces (F33), except the versions in `spare` (the store passes those that list an
   * item removed from the trash on another device: they leave only by that list's delete for good,
   * I1). Kept versions go too. Never where its trash came from: that is the trash's.
   */
  async clearHistory(projectId: string, itemId?: string, spare: ReadonlySet<string> = new Set()): Promise<void> {
    const { db } = this;
    if (itemId !== undefined) {
      await db.transaction('rw', [db.versions, db.texts], async () => {
        await db.versions.where('[projectId+itemId]').equals([projectId, itemId]).delete();
        await db.texts.where('[projectId+itemId]').equals([projectId, itemId]).delete();
      });
      return;
    }
    await db.transaction('rw', [db.versions, db.texts, db.batches], async () => {
      const ids = (await db.versions.where('projectId').equals(projectId).primaryKeys()).filter((id) => !spare.has(id));
      await this.remove(ids);
      await db.batches.where('projectId').equals(projectId).delete();
    });
  }

  /** How many versions the book (or one item) has here, and their bytes. */
  async historySize(projectId: string, itemId?: string): Promise<{ versions: number; bytes: number }> {
    const rows = itemId === undefined ? this.db.versions.where('projectId').equals(projectId) : this.db.versions.where('[projectId+itemId]').equals([projectId, itemId]);
    let versions = 0;
    let bytes = 0;
    await rows.each((r) => {
      versions++;
      bytes += r.bytes;
    });
    return { versions, bytes };
  }

  /**
   * Items removed from the trash on another device (F6): the newest version kept as
   * `remote-delete` of each item whose id is not in `present` (the ids of the book's live and trash
   * files here), newest first.
   */
  async listRemoved(projectId: string, present: ReadonlySet<string>): Promise<Version[]> {
    const rows = await this.db.versions.where('[projectId+reason]').equals([projectId, 'remote-delete']).toArray();
    const newest = new Map<string, Version>();
    for (const r of rows) {
      if (present.has(r.itemId)) continue;
      const seen = newest.get(r.itemId);
      if (!seen || r.at > seen.at) newest.set(r.itemId, r);
    }
    return [...newest.values()].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  }

  /**
   * Gives an item's versions to another item: text removed from the trash on another device and
   * brought back here as a new scene or entry takes its earlier versions with it, and is no longer
   * listed as removed (F6).
   */
  async moveItem(projectId: string, from: string, to: string): Promise<void> {
    const { db } = this;
    await db.transaction('rw', [db.versions, db.texts], async () => {
      await db.versions.where('[projectId+itemId]').equals([projectId, from]).modify({ itemId: to });
      await db.texts.where('[projectId+itemId]').equals([projectId, from]).modify({ itemId: to });
    });
  }

  /** Every row of a deleted book, in every table. */
  async deleteBook(projectId: string): Promise<void> {
    const { db } = this;
    await db.transaction('rw', [db.versions, db.texts, db.trashed, db.batches], async () => {
      await db.versions.where('projectId').equals(projectId).delete();
      await db.texts.where('projectId').equals(projectId).delete();
      await db.trashed.where('projectId').equals(projectId).delete();
      await db.batches.where('projectId').equals(projectId).delete();
    });
    this.lastThin.delete(projectId);
  }
}
