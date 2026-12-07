import Dexie from 'dexie';
import { HistoryDb, type KeepReason, type Version, type VersionRow } from './historyDb';
import { HISTORY_CAP_BYTES, toThin } from './policy';
import { raiseHistoryNotice } from './notice';
import { newId } from '../project/ids';
import { parsePath } from '../project/paths';
import { parseSceneFile } from '../project/sceneFile';
import { countWords } from '../project/wordCount';

// Earlier texts of a book's scenes, note pages, entries and project.json, on this device only
// (step 8, preflight F1, F7, F23). Callers keep the old text first and then write (constraint 1);
// a history failure never stops that write: `keep` never throws (constraint 3).

export type { KeepReason, Version } from './historyDb';

const MANIFEST = 'project.json';
const HOUR = 60 * 60_000;

/** The item a path's text belongs to (F7), or null for a file that has no history (notes, pictures, anything else). */
function itemIdOf(path: string): string | null {
  return path === MANIFEST ? MANIFEST : (parsePath(path)?.id ?? null);
}

function withoutText(row: VersionRow): Version {
  const { text: _text, ...version } = row;
  return version;
}

const utf8Length = (text: string) => new TextEncoder().encode(text).length;

export class History {
  /** Per book, when it was last thinned in this session (ms). */
  private readonly lastThin = new Map<string, number>();
  private readonly capBytes: number;

  constructor(
    readonly db: HistoryDb,
    options: { capBytes?: number } = {},
  ) {
    this.capBytes = options.capBytes ?? HISTORY_CAP_BYTES;
  }

  /**
   * Keeps `text` as the newest version of the item at `path`, unless it equals the item's newest
   * version (then that version is given back). Resolves to the version that holds the text, or
   * null when nothing could be kept: a path with no history, or the database refused twice. Never
   * throws: when the browser refuses the write, the book's history is thinned once and the write
   * tried once more; then the space notice is raised and the caller's write goes ahead (F1).
   * After a kept version, the book is thinned at most once an hour.
   */
  async keep(projectId: string, path: string, text: string, reason: KeepReason, title: string, now: Date = new Date()): Promise<Version | null> {
    const itemId = itemIdOf(path);
    if (itemId === null) return null;
    const put = () => this.put({ projectId, itemId, path, text, reason, title }, now);
    try {
      const version = await put();
      await this.thinIfDue(projectId, now);
      return version;
    } catch (refused) {
      console.error(refused);
    }
    let removed = 0;
    try {
      removed = (await this.thin(projectId, now, { refused: true })).removed;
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

  private async put(v: Pick<VersionRow, 'projectId' | 'itemId' | 'path' | 'text' | 'reason' | 'title'>, now: Date): Promise<Version> {
    const { db } = this;
    return db.transaction('rw', db.versions, async () => {
      const newest = await this.newestRow(v.projectId, v.itemId);
      if (newest && newest.text === v.text) return withoutText(newest);
      // Strictly after the newest, so that the order of an item's versions is the order they were kept.
      let at = now.toISOString();
      if (newest && newest.at >= at) at = new Date(Date.parse(newest.at) + 1).toISOString();
      const row: VersionRow = {
        id: newId(),
        ...v,
        at,
        words: v.itemId === MANIFEST ? 0 : countWords(parseSceneFile(v.text).body),
        bytes: utf8Length(v.text),
        marked: false,
      };
      await db.versions.add(row);
      return withoutText(row);
    });
  }

  private newestRow(projectId: string, itemId: string): Promise<VersionRow | undefined> {
    return this.itemVersions(projectId, itemId).last();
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
    const row = await this.newestRow(projectId, itemId);
    return row ? withoutText(row) : null;
  }

  /** An item's versions, newest first, without their texts. */
  async listVersions(projectId: string, itemId: string): Promise<Version[]> {
    return (await this.itemVersions(projectId, itemId).reverse().toArray()).map(withoutText);
  }

  /** A version with its text, or null when it is gone. */
  async readVersion(id: string): Promise<{ version: Version; text: string } | null> {
    const row = await this.db.versions.get(id);
    return row ? { version: withoutText(row), text: row.text } : null;
  }

  /** `Keep this version` / `Stop keeping`. An id that is gone is ignored. */
  async markVersion(id: string, marked: boolean): Promise<void> {
    await this.db.versions.update(id, { marked });
  }

  /**
   * Thins one book's history by the bands and the cap (F23). After a refused write (`refused`),
   * the cap is half of what the book's history holds now, so that room is made whatever the bands
   * leave. When kept versions alone pass the cap, the space notice says versions can no longer be kept.
   */
  async thin(projectId: string, now: Date = new Date(), options: { refused?: boolean } = {}): Promise<{ removed: number }> {
    this.lastThin.set(projectId, now.getTime());
    const { db } = this;
    const { removed, markedBytes } = await db.transaction('rw', db.versions, async () => {
      const rows = await db.versions.where('projectId').equals(projectId).toArray();
      let total = 0;
      let markedBytes = 0;
      for (const r of rows) {
        total += r.bytes;
        if (r.marked) markedBytes += r.bytes;
      }
      const cap = options.refused ? Math.min(this.capBytes, Math.floor(total / 2)) : this.capBytes;
      const gone = toThin(rows, now, cap);
      await db.versions.bulkDelete(gone);
      return { removed: gone.length, markedBytes };
    });
    if (markedBytes > this.capBytes) raiseHistoryNotice('cannot-keep');
    return { removed };
  }

  /**
   * `Clear history`: one item's versions, or with no item every version of the book and its
   * earlier replaces (F33). Kept versions go too. Never where its trash came from: that is the trash's.
   */
  async clearHistory(projectId: string, itemId?: string): Promise<void> {
    const { db } = this;
    if (itemId !== undefined) {
      await db.versions.where('[projectId+itemId]').equals([projectId, itemId]).delete();
      return;
    }
    await db.transaction('rw', [db.versions, db.batches], async () => {
      await db.versions.where('projectId').equals(projectId).delete();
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
    const newest = new Map<string, VersionRow>();
    for (const r of rows) {
      if (present.has(r.itemId)) continue;
      const seen = newest.get(r.itemId);
      if (!seen || r.at > seen.at) newest.set(r.itemId, r);
    }
    return [...newest.values()].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0)).map(withoutText);
  }

  /** Every row of a deleted book, in all three tables. */
  async deleteBook(projectId: string): Promise<void> {
    const { db } = this;
    await db.transaction('rw', [db.versions, db.trashed, db.batches], async () => {
      await db.versions.where('projectId').equals(projectId).delete();
      await db.trashed.where('projectId').equals(projectId).delete();
      await db.batches.where('projectId').equals(projectId).delete();
    });
    this.lastThin.delete(projectId);
  }
}
