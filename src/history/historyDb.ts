import Dexie from 'dexie';

// History (step 8, preflight F1) lives in its own database, `<main name>-history` (the app's is
// `inkcomplete-history`), like the pictures, never in the main database, which stays at version 3:
// - a failed history write (the browser out of space) cannot abort the transaction that saves the
//   writer's text, because it is never part of it;
// - the main database is not upgraded, so a tab still running an older build is not closed under
//   the writer.
// Nothing here is synced, zipped or sent anywhere: it is this device's alone (constraint 5).
// All the tables are made at version 1, so the trash (T3, T4) and find and replace (T5) add no
// version. A version's text is in `texts` under the version's id, apart from the row that lists
// it, so listing, sizing and thinning never read a text (F29).

/** Why a version was kept (constraints, "Reasons"; `import` is for project.json only). */
export type KeepReason = 'writing' | 'pull' | 'remote-delete' | 'conflict' | 'assistant' | 'restore' | 'replace' | 'picture' | 'import';

/** An earlier text of an item, as it is listed (without its text). */
export interface Version {
  id: string;
  projectId: string;
  /** The id in the file's name (F7): the same in manuscript/, bible/ and trash/; `project.json` for the book's list. */
  itemId: string;
  /** The path the text had when it was kept. */
  path: string;
  /** ISO time it was kept; strictly increasing per item. */
  at: string;
  reason: KeepReason;
  /** Words of the body (front matter and picture lines hold none); 0 for project.json. */
  words: number;
  /** UTF-8 bytes of the whole text. */
  bytes: number;
  /** `Keep this version`: never thinned (F23). */
  marked: boolean;
  /** The item's title when it was kept. */
  title: string;
}

/** A version's text, under the version's id: the whole file as it was (front matter included, F14). */
export interface VersionText {
  id: string;
  /** The book and item of the version, so a book's or an item's texts can be deleted without reading the versions. */
  projectId: string;
  itemId: string;
  text: string;
}

/**
 * Where a trashed file came from and when (F3, F17, F19), on this device only: the trashed file's
 * own text stays byte for byte the live file's. Written by T3 and T4.
 */
export interface TrashedRow {
  projectId: string;
  /** The path in trash/: trash/<id>.md, .fountain, .jpg or .png. */
  path: string;
  /** ISO time it was moved to the trash here, or arrived in the trash by sync. */
  at: string;
  /** The folder it was in; null at the top of the book or when not known (it arrived by sync). */
  parentId: string | null;
  /** The node before it in that folder; null when it was first or when not known. */
  afterId: string | null;
  /**
   * True when this device moved it to the trash itself, so `parentId` and `afterId` say where it
   * was (both null then: it was the first thing in the book). Absent when it arrived by sync.
   */
  placed?: boolean;
  /** A picture's description when it was trashed. */
  description?: string;
  /** Whether the picture was the book's cover. */
  wasCover?: boolean;
}

/** A scene a replace wrote (F43): the version kept before, and the digest of the text written. */
export interface BatchItem {
  itemId: string;
  versionId: string;
  afterDigest: string;
  /** Set once the scene has been put back by `Undo this replace` (non-indexed: no database version). */
  undone?: boolean;
}

/** One find-and-replace over a book, so that it can be undone as a whole (F43). Written by T5. */
export interface BatchRow {
  id: string;
  projectId: string;
  /** ISO time of the replace. */
  at: string;
  find: string;
  replace: string;
  matchCase: boolean;
  wholeWords: boolean;
  items: BatchItem[];
}

export class HistoryDb extends Dexie {
  versions!: Dexie.Table<Version, string>;
  texts!: Dexie.Table<VersionText, string>;
  trashed!: Dexie.Table<TrashedRow, [string, string]>;
  batches!: Dexie.Table<BatchRow, string>;

  constructor(name: string) {
    super(name);
    this.version(1).stores({
      // [projectId+itemId+at] finds an item's newest version without reading the others.
      versions: 'id, projectId, [projectId+itemId], [projectId+itemId+at], [projectId+reason]',
      texts: 'id, projectId, [projectId+itemId]',
      trashed: '[projectId+path], projectId',
      batches: 'id, projectId, [projectId+at]',
    });
  }
}
