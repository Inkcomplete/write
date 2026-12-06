// A synchronous journal of unsaved scene text in localStorage. An IndexedDB
// write can be cut off when the tab closes; this survives, and is applied to
// the store at the next start (recoverUnsaved). If localStorage is missing or
// throws (privacy mode, quota), every function here quietly does nothing.
import { NotFoundError } from '../store/projectStore';
import type { ProjectStore } from '../store/projectStore';
import { SCENE_STATUSES } from '../project/types';
import { whileBookFree } from './bookLock';
import type { SceneMeta } from '../project/types';

export const JOURNAL_PREFIX = 'inkcomplete:unsaved:';

interface Entry {
  meta: SceneMeta;
  body: string;
  /** ISO time of the edit (or of the last save that landed before it). */
  at: string;
  /** Which edit wrote the entry: this tab's id plus the save's seq. */
  token: string;
  /**
   * Typed while a write of this scene was in flight. That write is stamped
   * when it runs, possibly after `at`, so `at` alone cannot show this edit is
   * newer; recovery applies it whenever its text differs from what is stored.
   */
  duringWrite?: boolean;
}

const TAB = Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
const tokenOf = (seq: number) => `${TAB}:${seq}`;
const keyOf = (projectId: string, sceneId: string) => `${JOURNAL_PREFIX}${projectId}/${sceneId}`;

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

function parseEntry(raw: string | null, sceneId: string): Entry | null {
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
  const { duringWrite } = v as Record<string, unknown>;
  if (duringWrite !== undefined && typeof duringWrite !== 'boolean') return null;
  if (!meta || typeof meta !== 'object') return null;
  const m = meta as Record<string, unknown>;
  const valid =
    m.id === sceneId &&
    [m.title, m.synopsis, m.pov, m.place, m.updated].every(isString) &&
    SCENE_STATUSES.includes(m.status as SceneMeta['status']) &&
    (m.wordTarget === null || typeof m.wordTarget === 'number') &&
    Array.isArray(m.facts) &&
    m.facts.every(isString) &&
    // Absent in entries written before writer-edited facts were tracked.
    (m.factsEdited === undefined || (Array.isArray(m.factsEdited) && m.factsEdited.every(isString))) &&
    (m.extra === undefined || (typeof m.extra === 'object' && m.extra !== null));
  if (!valid) return null;
  const read = { ...(meta as SceneMeta), factsEdited: (m.factsEdited as string[] | undefined) ?? [] };
  return { meta: read, body, at, token, ...(duringWrite ? { duringWrite } : {}) };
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
export function journalEdit(projectId: string, meta: SceneMeta, body: string, seq: number, duringWrite = false): void {
  const entry: Entry = { meta, body, at: new Date().toISOString(), token: tokenOf(seq) };
  if (duringWrite) entry.duringWrite = true;
  const key = keyOf(projectId, meta.id);
  if (attempt((s) => s.setItem(key, JSON.stringify(entry))) === null) attempt((s) => s.removeItem(key));
}

/**
 * The save with this seq has landed. An entry from this tab with that seq or
 * older is now stored, so it is removed. A newer edit of this tab keeps its
 * entry, re-dated after the save that just landed so recovery still sees it as
 * newer than the stored scene. Another tab's entry is left as it is.
 */
export function journalSaved(projectId: string, sceneId: string, seq: number): void {
  attempt((s) => {
    const key = keyOf(projectId, sceneId);
    const raw = s.getItem(key);
    if (raw === null) return;
    const entry = parseEntry(raw, sceneId);
    const own = entry && ownSeq(entry.token);
    if (!entry || (own !== null && own <= seq)) s.removeItem(key);
    else if (own !== null) s.setItem(key, JSON.stringify({ ...entry, at: new Date(Date.now() + 1).toISOString() }));
  });
}

/** Whether the scene has journalled text not yet known to be stored. */
export function journalHas(projectId: string, sceneId: string): boolean {
  return attempt((s) => s.getItem(keyOf(projectId, sceneId)) !== null) ?? false;
}

/** The scene's journalled text, if any. */
export function journalEntry(projectId: string, sceneId: string): { meta: SceneMeta; body: string } | null {
  const entry = parseEntry(attempt((s) => s.getItem(keyOf(projectId, sceneId))), sceneId);
  return entry && { meta: entry.meta, body: entry.body };
}

/** The scene no longer exists, so its unsaved text has nowhere to go. */
export function journalDrop(projectId: string, sceneId: string): void {
  attempt((s) => s.removeItem(keyOf(projectId, sceneId)));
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
    const projectId = key.slice(JOURNAL_PREFIX.length).split('/')[0] ?? '';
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
    if (key.startsWith(`${JOURNAL_PREFIX}${projectId}/`) && (await recoverEntry(store, key))) recovered++;
  }
  return recovered;
}

function journalKeys(): string[] {
  return (
    attempt((s) => {
      const found: string[] = [];
      for (let i = 0; i < s.length; i++) {
        const k = s.key(i);
        if (k?.startsWith(JOURNAL_PREFIX)) found.push(k);
      }
      return found;
    }) ?? []
  );
}

/** Applies one entry if it is newer than the stored scene. Resolves true if the scene changed. */
async function recoverEntry(store: ProjectStore, key: string): Promise<boolean> {
  const [projectId, sceneId] = key.slice(JOURNAL_PREFIX.length).split('/');
  const entry = projectId && sceneId ? parseEntry(attempt((s) => s.getItem(key)), sceneId) : null;
  let changed = false;
  try {
    if (entry) {
      const stored = await store.readScene(projectId!, sceneId!);
      const newer = Date.parse(entry.at) > Date.parse(stored.meta.updated);
      const card = (m: SceneMeta) =>
        JSON.stringify([m.title, m.synopsis, m.status, m.pov, m.place, m.wordTarget, m.facts, m.factsEdited]);
      const differs = entry.body !== stored.body || card(entry.meta) !== card(stored.meta);
      if (newer || (entry.duringWrite && differs)) {
        await store.writeScene(projectId!, entry.meta, entry.body);
        changed = true;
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
