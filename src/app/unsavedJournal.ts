// A synchronous journal of unsaved scene, story bible and card text in localStorage.
// An IndexedDB write can be cut off when the tab closes; this survives, and is
// applied to the store at the next start (recoverUnsaved). If localStorage is
// missing or throws (privacy mode, quota), every function here quietly does nothing.
import { NotFoundError } from '../store/projectStore';
import type { ProjectStore, WriteOptions } from '../store/projectStore';
import { BIBLE_TYPES, SCENE_STATUSES } from '../project/types';
import { whileBookFree } from './bookLock';
import type { BibleMeta, SceneMeta } from '../project/types';
import type { CardMeta } from '../world/types';
import { countRecovered } from '../goals/counter';

export const JOURNAL_PREFIX = 'inkcomplete:unsaved:';
/**
 * Story bible entries have their own prefix, which does not start with JOURNAL_PREFIX: an older
 * version of the app (in another tab) removes every record under its prefix that it cannot read
 * as a scene, and would throw an entry's unsaved text away.
 */
export const BIBLE_JOURNAL_PREFIX = 'inkcomplete:unsaved-bible:';
/**
 * Screenplay scenes (.fountain) have their own prefix too (preflight F5), for the same reason: an
 * older version looks for the scene's .md file, does not find it, and removes the record.
 */
export const SCRIPT_JOURNAL_PREFIX = 'inkcomplete:unsaved-script:';
/** Cards of Rule the World (`world/<id>.md`) have their own prefix too, for the same reason. */
export const CARD_JOURNAL_PREFIX = 'inkcomplete:unsaved-card:';

/**
 * Which kind of file a record holds: a scene (`manuscript/<id>.md`), a screenplay scene
 * (`manuscript/<id>.fountain`), a story bible entry (`bible/<id>.md`) or a card's text (`world/<id>.md`).
 */
export type DraftKind = 'scene' | 'script' | 'bible' | 'card';

interface Entry<M = SceneMeta | BibleMeta | CardMeta> {
  meta: M;
  body: string;
  /** ISO time of the edit (or of the last save that landed before it). */
  at: string;
  /** Which edit wrote the entry: this tab's id plus the save's seq. */
  token: string;
  /**
   * Typed while a write of this scene was in flight. That write is stamped
   * when it runs, possibly after `at`, so `at` alone cannot show this edit is
   * newer. Recovery now applies any record whose text or card differs from what
   * is stored; the flag is still written, for older versions of the app.
   */
  duringWrite?: boolean;
  /**
   * The reason the save must keep the stored text first whatever the ten minutes say (Claude's
   * change, a restore, a replace): recovery writes with it, so Claude's change applied from the
   * journal after a crash still keeps the writer's text first (T2 review M1).
   */
  keep?: Keep;
}

type Keep = WriteOptions['keep'];
const KEEPS: readonly string[] = ['assistant', 'restore', 'replace'];
/** Of two reasons, the one that always keeps (`restore`, `replace`) before `assistant`. */
const strongerKeep = (a: Keep, b: Keep): Keep => (a && a !== 'assistant' ? a : b && b !== 'assistant' ? b : (a ?? b));

const TAB = Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
const tokenOf = (seq: number) => `${TAB}:${seq}`;
const prefixOf = (kind: DraftKind) =>
  kind === 'bible' ? BIBLE_JOURNAL_PREFIX : kind === 'script' ? SCRIPT_JOURNAL_PREFIX : kind === 'card' ? CARD_JOURNAL_PREFIX : JOURNAL_PREFIX;
const keyOf = (projectId: string, id: string, kind: DraftKind = 'scene') => `${prefixOf(kind)}${projectId}/${id}`;

function storage(): Storage | null {
  try {
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

/** Runs a localStorage operation; any failure means "no journal". */
function attempt<T>(fn: (s: Storage) => T): T | null {
  const s = storage();
  if (!s) return null;
  try {
    return fn(s);
  } catch {
    return null;
  }
}

const isString = (v: unknown): v is string => typeof v === 'string';

function parseEntry(raw: string | null, id: string, kind: 'scene' | 'script'): Entry<SceneMeta> | null;
function parseEntry(raw: string | null, id: string, kind: 'bible'): Entry<BibleMeta> | null;
function parseEntry(raw: string | null, id: string, kind: 'card'): Entry<CardMeta> | null;
function parseEntry(raw: string | null, id: string, kind: DraftKind): Entry | null;
function parseEntry(raw: string | null, id: string, kind: DraftKind): Entry | null {
  if (raw === null) return null;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!v || typeof v !== 'object') return null;
  const { meta, body, at, token } = v as Record<string, unknown>;
  if (!isString(body) || !isString(at) || Number.isNaN(Date.parse(at)) || !isString(token)) return null;
  const { duringWrite, keep: rawKeep } = v as Record<string, unknown>;
  if (duringWrite !== undefined && typeof duringWrite !== 'boolean') return null;
  // A reason this version does not know is ignored: the text is still recovered, under the writing rule.
  const keep = typeof rawKeep === 'string' && KEEPS.includes(rawKeep) ? { keep: rawKeep as Keep } : {};
  if (!meta || typeof meta !== 'object') return null;
  const m = meta as Record<string, unknown>;
  const extraOk = m.extra === undefined || (typeof m.extra === 'object' && m.extra !== null);
  if (kind === 'card') {
    if (!(m.id === id && [m.title, m.updated].every(isString) && extraOk)) return null;
    return { meta: meta as CardMeta, body, at, token, ...(duringWrite ? { duringWrite } : {}), ...keep };
  }
  if (kind === 'bible') {
    const valid =
      m.id === id &&
      [m.title, m.updated].every(isString) &&
      BIBLE_TYPES.includes(m.type as BibleMeta['type']) &&
      Array.isArray(m.aliases) &&
      m.aliases.every(isString) &&
      extraOk;
    if (!valid) return null;
    return { meta: meta as BibleMeta, body, at, token, ...(duringWrite ? { duringWrite } : {}), ...keep };
  }
  const valid =
    m.id === id &&
    [m.title, m.synopsis, m.pov, m.place, m.updated].every(isString) &&
    SCENE_STATUSES.includes(m.status as SceneMeta['status']) &&
    (m.wordTarget === null || typeof m.wordTarget === 'number') &&
    Array.isArray(m.facts) &&
    m.facts.every(isString) &&
    // Absent in entries written before writer-edited facts were tracked.
    (m.factsEdited === undefined || (Array.isArray(m.factsEdited) && m.factsEdited.every(isString))) &&
    extraOk;
  if (!valid) return null;
  const read = withMarks({ ...(meta as SceneMeta), factsEdited: (m.factsEdited as string[] | undefined) ?? [] });
  return { meta: read, body, at, token, ...(duringWrite ? { duringWrite } : {}), ...keep };
}

const isLabelList = (v: unknown): v is string[] => Array.isArray(v) && v.every(isString);

/**
 * A scene record holds its labels, complete mark and page kind twice: as fields, and in `extra`, where an
 * older version of the app (which knows neither) finds them and writes them back into the scene
 * file if it recovers the record. Read back, they are fields again.
 */
function mirrorMarks(meta: SceneMeta): SceneMeta {
  if (!meta.labels?.length && meta.done !== true && meta.page !== 'note') return meta;
  const extra = { ...meta.extra };
  if (meta.labels?.length) extra.labels = meta.labels;
  if (meta.done === true) extra.done = true;
  if (meta.page === 'note') extra.page = 'note';
  return { ...meta, extra };
}

function withMarks(meta: SceneMeta): SceneMeta {
  const { extra, ...rest } = meta;
  const out: SceneMeta = { ...rest };
  const labels = isLabelList(meta.labels) ? meta.labels : isLabelList(extra?.labels) ? extra.labels : [];
  const done = meta.done === true || (meta.done === undefined && extra?.done === true);
  delete out.labels;
  delete out.done;
  delete out.page;
  if (labels.length) out.labels = labels;
  if (done) out.done = true;
  if (meta.page === 'note' || (meta.page === undefined && extra?.page === 'note')) out.page = 'note';
  if (extra) {
    // Only a value this version can read moves to a field; one it cannot read stays in extra.
    const { labels: oldLabels, done: oldDone, page: oldPage, ...others } = extra;
    if (oldPage !== undefined && oldPage !== 'note' && oldPage !== 'text') others.page = oldPage;
    if (oldLabels !== undefined && !isLabelList(oldLabels)) others.labels = oldLabels;
    if (oldDone !== undefined && typeof oldDone !== 'boolean') others.done = oldDone;
    if (Object.keys(others).length) out.extra = others;
  }
  return out;
}

/** The seq of an entry written by this tab, or null for another tab's entry. */
function ownSeq(token: string): number | null {
  const [tab, seq] = token.split(':');
  return tab === TAB && seq !== undefined && /^\d+$/.test(seq) ? Number(seq) : null;
}

/**
 * Records an edit; called synchronously for every scheduled save. If the entry
 * cannot be written (quota), the scene's older entry is removed rather than
 * left to stand for text it no longer matches.
 */
export function journalEdit(projectId: string, meta: SceneMeta, body: string, seq: number, duringWrite = false, keep?: Keep): void {
  record('scene', projectId, meta, body, seq, duringWrite, keep);
}

/** As journalEdit, for a screenplay scene (its own prefix, preflight F5). */
export function journalScriptEdit(projectId: string, meta: SceneMeta, body: string, seq: number, duringWrite = false, keep?: Keep): void {
  record('script', projectId, meta, body, seq, duringWrite, keep);
}

/** As journalEdit, for a card's text (Rule the World). */
export function journalCardEdit(projectId: string, meta: CardMeta, body: string, seq: number, duringWrite = false, keep?: Keep): void {
  record('card', projectId, meta, body, seq, duringWrite, keep);
}

/** As journalEdit, for a story bible entry. */
export function journalBibleEdit(projectId: string, meta: BibleMeta, body: string, seq: number, duringWrite = false, keep?: Keep): void {
  record('bible', projectId, meta, body, seq, duringWrite, keep);
}

function record(kind: DraftKind, projectId: string, meta: SceneMeta | BibleMeta | CardMeta, body: string, seq: number, duringWrite: boolean, keep: Keep): void {
  const entry: Entry = { meta: kind === 'bible' || kind === 'card' ? meta : mirrorMarks(meta as SceneMeta), body, at: new Date().toISOString(), token: tokenOf(seq) };
  if (duringWrite) entry.duringWrite = true;
  const key = keyOf(projectId, meta.id, kind);
  // A reason to keep stays with the record until it is recovered or its save lands: an earlier
  // edit's save may still be on its way, its text not yet stored.
  const before = parseEntry(attempt((s) => s.getItem(key)), meta.id, kind);
  const kept = strongerKeep(keep, before?.keep);
  if (kept) entry.keep = kept;
  if (attempt((s) => s.setItem(key, JSON.stringify(entry))) === null) attempt((s) => s.removeItem(key));
}

/**
 * The save with this seq has landed. An entry from this tab with that seq or
 * older is now stored, so it is removed. A newer edit of this tab keeps its
 * entry, re-dated after the save that just landed so recovery still sees it as
 * newer than the stored scene. Another tab's entry is left as it is.
 */
export function journalSaved(projectId: string, id: string, seq: number, kind: DraftKind = 'scene'): void {
  attempt((s) => {
    const key = keyOf(projectId, id, kind);
    const raw = s.getItem(key);
    if (raw === null) return;
    const entry = parseEntry(raw, id, kind);
    const own = entry && ownSeq(entry.token);
    if (!entry || (own !== null && own <= seq)) s.removeItem(key);
    else if (own !== null) s.setItem(key, JSON.stringify({ ...entry, at: new Date(Date.now() + 1).toISOString() }));
  });
}

/** Whether the scene, screenplay scene, story bible entry or card (ids are unique) has journalled text not yet known to be stored. */
export function journalHas(projectId: string, id: string): boolean {
  return attempt((s) => (['scene', 'script', 'bible', 'card'] as const).some((kind) => s.getItem(keyOf(projectId, id, kind)) !== null)) ?? false;
}

/** The scene's journalled text, if any (`kind` 'script' for a screenplay scene). */
export function journalEntry(projectId: string, sceneId: string, kind: 'scene' | 'script' = 'scene'): { meta: SceneMeta; body: string; keep?: Keep } | null {
  const entry = parseEntry(attempt((s) => s.getItem(keyOf(projectId, sceneId, kind))), sceneId, kind);
  return entry && { meta: entry.meta, body: entry.body, ...(entry.keep ? { keep: entry.keep } : {}) };
}

/** The story bible entry's journalled text, if any. */
export function bibleJournalEntry(projectId: string, id: string): { meta: BibleMeta; body: string; keep?: Keep } | null {
  const entry = parseEntry(attempt((s) => s.getItem(keyOf(projectId, id, 'bible'))), id, 'bible');
  return entry && { meta: entry.meta, body: entry.body, ...(entry.keep ? { keep: entry.keep } : {}) };
}

/** The card's journalled text, if any. */
export function cardJournalEntry(projectId: string, id: string): { meta: CardMeta; body: string; keep?: Keep } | null {
  const entry = parseEntry(attempt((s) => s.getItem(keyOf(projectId, id, 'card'))), id, 'card');
  return entry && { meta: entry.meta, body: entry.body, ...(entry.keep ? { keep: entry.keep } : {}) };
}

/** The scene (or entry) no longer exists, so its unsaved text has nowhere to go. */
export function journalDrop(projectId: string, id: string, kind: DraftKind = 'scene'): void {
  attempt((s) => s.removeItem(keyOf(projectId, id, kind)));
}

/**
 * Applies journal entries newer than the stored scene, then clears the journal.
 * Call once at start, before any scene is read. Entries of a book another tab
 * has open are left alone: that tab is still writing them. Returns how many
 * scenes changed.
 */
export async function recoverUnsaved(store: ProjectStore): Promise<number> {
  const byBook = new Map<string, string[]>();
  for (const key of journalKeys()) {
    const { projectId } = splitKey(key);
    byBook.set(projectId, [...(byBook.get(projectId) ?? []), key]);
  }
  let recovered = 0;
  for (const [projectId, bookKeys] of byBook) {
    const recoverBook = async () => {
      for (const key of bookKeys) if (await recoverEntry(store, key)) recovered++;
    };
    try {
      if (projectId) await whileBookFree(projectId, recoverBook);
      else await recoverBook(); // malformed keys: removed below
    } catch (e) {
      console.error(e); // keep the entries: the lock or store may work next time
    }
  }
  return recovered;
}

/**
 * Applies one book's journal entries, as recoverUnsaved does. For a book
 * skipped at start because another tab held it: call once this tab holds the
 * book, before any of its scenes is read. Returns how many scenes changed.
 */
export async function recoverBook(store: ProjectStore, projectId: string): Promise<number> {
  let recovered = 0;
  for (const key of journalKeys()) {
    if (splitKey(key).projectId === projectId && (await recoverEntry(store, key))) recovered++;
  }
  return recovered;
}

function journalKeys(): string[] {
  return (
    attempt((s) => {
      const found: string[] = [];
      for (let i = 0; i < s.length; i++) {
        const k = s.key(i);
        if (k?.startsWith(JOURNAL_PREFIX) || k?.startsWith(BIBLE_JOURNAL_PREFIX) || k?.startsWith(SCRIPT_JOURNAL_PREFIX) || k?.startsWith(CARD_JOURNAL_PREFIX)) found.push(k);
      }
      return found;
    }) ?? []
  );
}

/** The kind, book and id a journal key names; empty strings where the key is malformed. */
function splitKey(key: string): { kind: DraftKind; projectId: string; id: string } {
  const kind: DraftKind = key.startsWith(BIBLE_JOURNAL_PREFIX)
    ? 'bible'
    : key.startsWith(SCRIPT_JOURNAL_PREFIX)
      ? 'script'
      : key.startsWith(CARD_JOURNAL_PREFIX)
        ? 'card'
        : 'scene';
  const [projectId = '', id = ''] = key.slice(prefixOf(kind).length).split('/');
  return { kind, projectId, id };
}

const sceneCard = (m: SceneMeta) =>
  JSON.stringify([m.title, m.synopsis, m.status, m.pov, m.place, m.wordTarget, m.facts, m.factsEdited, m.labels ?? [], m.done === true, m.page === 'note']);
const bibleCard = (m: BibleMeta) => JSON.stringify([m.title, m.type, m.aliases]);
const worldCard = (m: CardMeta) => JSON.stringify([m.title]);

/** Applies one entry if it differs from, or is newer than, the stored scene or story bible entry. Resolves true if it changed. */
async function recoverEntry(store: ProjectStore, key: string): Promise<boolean> {
  const { kind, projectId, id } = splitKey(key);
  const raw = projectId && id ? attempt((s) => s.getItem(key)) : null;
  let changed = false;
  try {
    // Different from what is stored, or newer. Times alone cannot tell: the stored time may come from
    // another device's clock, or be the later of two kept by a marks merge. Text that differs is
    // never older than the store's: a landed save removes its record, and sync holds back a scene
    // or entry with a record until this has run.
    const wanted = (entry: Entry, stored: { meta: { updated: string }; body: string }, cardsDiffer: boolean) =>
      entry.body !== stored.body || cardsDiffer || Date.parse(entry.at) > Date.parse(stored.meta.updated);
    if (kind === 'card') {
      const entry = parseEntry(raw, id, 'card');
      if (entry) {
        let stored: { meta: CardMeta; body: string } | null = null;
        try {
          stored = await store.readCard(projectId, id);
        } catch (e) {
          if (!(e instanceof NotFoundError)) throw e;
        }
        if (stored === null) {
          // Its text file is gone (deleted for good, here or elsewhere): the typed words are never
          // dropped, they become a new Idea card on the first board.
          await store.keepCardWords(projectId, entry.meta, entry.body);
          changed = true;
        } else if (wanted(entry, stored, worldCard(entry.meta) !== worldCard(stored.meta))) {
          await store.writeCard(projectId, entry.meta, entry.body, { keep: entry.keep });
          changed = true;
        }
      }
    } else if (kind === 'bible') {
      const entry = parseEntry(raw, id, 'bible');
      if (entry) {
        const stored = await store.readBibleEntry(projectId, id);
        if (wanted(entry, stored, bibleCard(entry.meta) !== bibleCard(stored.meta))) {
          await store.writeBibleEntry(projectId, entry.meta, entry.body, { keep: entry.keep });
          changed = true;
        }
      }
    } else {
      const entry = parseEntry(raw, id, kind);
      if (entry) {
        const stored = await store.readScene(projectId, id);
        if (wanted(entry, stored, sceneCard(entry.meta) !== sceneCard(stored.meta))) {
          await store.writeScene(projectId, entry.meta, entry.body, { keep: entry.keep });
          changed = true;
          // Typed here and never saved: counted once, against the stored text (step 10, F15). Never
          // rejects, and never waited for: recovering the writer's text cannot wait on counting.
          void countRecovered(store, projectId, entry.meta, stored.body, entry.body, entry.keep);
        }
      }
    }
  } catch (e) {
    if (!(e instanceof NotFoundError)) {
      console.error(e);
      return false; // keep the entry: the store may work next time
    }
  }
  attempt((s) => s.removeItem(key));
  return changed;
}
