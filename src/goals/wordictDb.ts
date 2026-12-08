import Dexie from 'dexie';
import type { Day } from './days';

// Wordict's own database (step 10, preflight F3), `<main name>-wordict` (the app's is
// `inkcomplete-wordict`), beside the history and picture databases and never in the main one,
// which stays at version 3. It holds what belongs to this device alone: the device id, the
// promises and excuses, and the time recorded by place (section H, F21). Nothing here is in a
// book's files, a zip, a sync snapshot or the settings file, and nothing reads it but src/goals/
// and the screens over it (constraint 6). All three tables are made at version 1, so the promise
// and the time recorder (T4) add no version.

/** A promise to write (preflight section H). The rules over it are in promise.ts (T4). */
export interface PromiseRow {
  id: string;
  projectId: string;
  /** The local day it is for. */
  day: Day;
  /** ISO time it was made. */
  madeAt: string;
  /** 1–480; at least one of `minutes` and `words` is set. */
  minutes: number | null;
  /** 1–100,000. */
  words: number | null;
  /** Credited typing time, ms. */
  typedMs: number;
  /** Net words counted since it was made (may be below zero; shown as 0). */
  wordsDone: number;
  /** Added by addOwedTime (the Plotris game, later); 0 until then. */
  owedMs: number;
  /** Typing time credited after it was kept. */
  overtimeMs: number;
  state: 'open' | 'kept' | 'broken' | 'skipped';
  endedAt: string | null;
  /** Trimmed, 120 characters at most; null when none was given. */
  excuse: string | null;
  /** Made by the standing promise, not by hand. */
  standing: boolean;
}

/**
 * A device-only value by key: `deviceId` (string), and `standing:<projectId>` (the standing
 * promise, T4). Other keys may be added without a version.
 */
export interface LocalRow {
  key: string;
  value: unknown;
}

/** Active time on one day of one book, by place, in ms (F21): this device only. */
export interface TimeRow {
  projectId: string;
  day: Day;
  book: number;
  notes: number;
  sideworld: number;
  planning: number;
  game: number;
}

export class WordictDb extends Dexie {
  local!: Dexie.Table<LocalRow, string>;
  promises!: Dexie.Table<PromiseRow, string>;
  time!: Dexie.Table<TimeRow, [string, string]>;

  constructor(name: string) {
    super(name);
    this.version(1).stores({
      local: 'key',
      promises: 'id, projectId, [projectId+day]',
      time: '[projectId+day], projectId',
    });
  }
}

/** The `local` key of a book's standing promise. */
export const standingKey = (projectId: string): string => `standing:${projectId}`;

/** Removes everything the database holds about one book (the book was deleted). The device id stays. */
export async function clearBook(db: WordictDb, projectId: string): Promise<void> {
  await db.transaction('rw', [db.local, db.promises, db.time], async () => {
    await db.local.delete(standingKey(projectId));
    await db.promises.where('projectId').equals(projectId).delete();
    await db.time.where('projectId').equals(projectId).delete();
  });
}
