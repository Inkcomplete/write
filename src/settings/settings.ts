// The writer's settings, kept on this device in their own small database. The API key is never
// stored here in plain form: the vault table (src/vault/vault.ts) holds only its encrypted file and
// a non-extractable key.
import Dexie from 'dexie';
import { create } from 'zustand';
import { useEffect } from 'react';
import { DEFAULT_DEEP_MODEL, DEFAULT_FAST_MODEL } from '../assistant/defaults';

/** The settings that are the same for every book, by name: each has its own `stamps` entry. */
export const GLOBAL_FIELDS = ['assistant.fix', 'assistant.continue', 'assistant.notes', 'models.fast', 'models.deep'] as const;
export type GlobalField = (typeof GLOBAL_FIELDS)[number];

/**
 * Settings merge field by field (src/settings/settingsSync.ts): each global setting has its own
 * stamp in `stamps`, each book's entry its own `updated`, and the newer one wins. `updated` is the
 * latest change of any of them.
 */
export interface Settings {
  version: 1;
  assistant: { fix: 'on' | 'ask' | 'off'; continue: 'on' | 'off'; notes: 'on' | 'off' };
  models: { fast: string; deep: string };
  perBook: Record<string, { assistantOff: boolean; updated: string }>;
  /** ISO time each global setting last changed. */
  stamps: Record<GlobalField, string>;
  /** ISO time of the last change. */
  updated: string;
}

export type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K] };

const EPOCH = new Date(0).toISOString();
const stampsAt = (time: string) => Object.fromEntries(GLOBAL_FIELDS.map((f) => [f, time])) as Record<GlobalField, string>;

export function defaultSettings(): Settings {
  return {
    version: 1,
    assistant: { fix: 'off', continue: 'off', notes: 'off' },
    models: { fast: DEFAULT_FAST_MODEL, deep: DEFAULT_DEEP_MODEL },
    perBook: {},
    stamps: stampsAt(EPOCH),
    updated: EPOCH,
  };
}

const ROW_ID = 'settings';

interface Row {
  id: string;
  value: unknown;
}

class SettingsDb extends Dexie {
  rows!: Dexie.Table<Row, string>;
  /** Owned by src/vault/vault.ts. */
  vault!: Dexie.Table<Row, string>;
  constructor() {
    super('inkcomplete-settings');
    this.version(1).stores({ rows: 'id' });
    this.version(2).stores({ rows: 'id', vault: 'id' });
  }
}

/** Exposed for tests only. */
export const settingsDb = new SettingsDb();

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const pick = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T =>
  allowed.includes(v as T) ? (v as T) : fallback;
const text = (v: unknown, fallback: string) => (typeof v === 'string' && v.trim() !== '' ? v : fallback);

const isStamp = (v: unknown): v is string => typeof v === 'string' && !Number.isNaN(Date.parse(v));
const time = (stamp: string) => Date.parse(stamp);
const latest = (stamps: string[]) => stamps.reduce((a, b) => (time(b) > time(a) ? b : a), EPOCH);

function getField(s: Pick<Settings, 'assistant' | 'models'>, field: GlobalField): string {
  const [group, name] = field.split('.') as ['assistant' | 'models', string];
  return (s[group] as Record<string, string>)[name]!;
}
function setField(s: Settings, field: GlobalField, value: string): void {
  const [group, name] = field.split('.') as ['assistant' | 'models', string];
  (s[group] as Record<string, string>)[name] = value;
}

/**
 * Reads a stored or synced value, falling back to the default for anything missing or malformed.
 * A field without its own stamp (settings saved before stamps existed) takes the file's `updated`.
 */
export function normaliseSettings(raw: unknown): Settings {
  const d = defaultSettings();
  if (!isObject(raw) || raw.version !== 1) return d;
  const a = isObject(raw.assistant) ? raw.assistant : {};
  const m = isObject(raw.models) ? raw.models : {};
  const fileStamp = isStamp(raw.updated) ? raw.updated : d.updated;
  const rawStamps = isObject(raw.stamps) ? raw.stamps : {};
  const stamps = Object.fromEntries(
    GLOBAL_FIELDS.map((f) => [f, isStamp(rawStamps[f]) ? rawStamps[f] : fileStamp]),
  ) as Record<GlobalField, string>;
  const perBook: Settings['perBook'] = {};
  if (isObject(raw.perBook)) {
    for (const [id, v] of Object.entries(raw.perBook)) {
      if (isObject(v) && typeof v.assistantOff === 'boolean') {
        perBook[id] = { assistantOff: v.assistantOff, updated: isStamp(v.updated) ? v.updated : fileStamp };
      }
    }
  }
  return {
    version: 1,
    assistant: {
      fix: pick(a.fix, ['on', 'ask', 'off'], d.assistant.fix),
      continue: pick(a.continue, ['on', 'off'], d.assistant.continue),
      notes: pick(a.notes, ['on', 'off'], d.assistant.notes),
    },
    models: { fast: text(m.fast, d.models.fast), deep: text(m.deep, d.models.deep) },
    perBook,
    stamps,
    updated: latest([fileStamp, ...Object.values(stamps), ...Object.values(perBook).map((b) => b.updated)]),
  };
}
const normalise = normaliseSettings;

/**
 * Two devices' settings, field by field: the newer stamp wins each global setting and each book's
 * switch. Equal stamps: a book's switch goes to off (the safe side for the writer's text); a global
 * setting goes by its value's text, so every device picks the same. The result is the same either
 * way round.
 */
export function mergeSettings(a: Settings, b: Settings): Settings {
  const out: Settings = structuredClone(a);
  for (const f of GLOBAL_FIELDS) {
    const ta = time(a.stamps[f]);
    const tb = time(b.stamps[f]);
    const takeB = tb > ta || (tb === ta && getField(b, f) > getField(a, f));
    if (takeB) {
      setField(out, f, getField(b, f));
      out.stamps[f] = b.stamps[f];
    }
  }
  for (const [id, theirs] of Object.entries(b.perBook)) {
    const mine = a.perBook[id];
    const takeB =
      !mine ||
      time(theirs.updated) > time(mine.updated) ||
      (time(theirs.updated) === time(mine.updated) && theirs.assistantOff && !mine.assistantOff);
    if (takeB) out.perBook[id] = { ...theirs };
  }
  out.updated = time(b.updated) > time(a.updated) ? b.updated : a.updated;
  return out;
}

async function readSettings(): Promise<Settings> {
  const row = await settingsDb.rows.get(ROW_ID);
  return normalise(row?.value);
}

export async function loadSettings(): Promise<Settings> {
  try {
    return await readSettings();
  } catch {
    return defaultSettings();
  }
}

/** `patch` over `base`; only the fields it changes get a new stamp. */
function merge(base: Settings, patch: DeepPartial<Settings>): Settings {
  const now = new Date().toISOString();
  const rawBooks: Record<string, unknown> = { ...base.perBook };
  for (const [id, v] of Object.entries(patch.perBook ?? {})) rawBooks[id] = { ...base.perBook[id], ...v };
  const wanted = normalise({
    version: 1,
    assistant: { ...base.assistant, ...patch.assistant },
    models: { ...base.models, ...patch.models },
    perBook: rawBooks,
    stamps: base.stamps,
    updated: base.updated,
  });
  const next: Settings = structuredClone(base);
  let changed = false;
  for (const f of GLOBAL_FIELDS) {
    if (getField(wanted, f) !== getField(base, f)) {
      setField(next, f, getField(wanted, f));
      next.stamps[f] = now;
      changed = true;
    }
  }
  for (const [id, entry] of Object.entries(wanted.perBook)) {
    if (base.perBook[id]?.assistantOff !== entry.assistantOff) {
      next.perBook[id] = { assistantOff: entry.assistantOff, updated: now };
      changed = true;
    }
  }
  if (changed) next.updated = now;
  return next;
}

const useStore = create<{ settings: Settings; hydrated: boolean }>(() => ({
  settings: defaultSettings(),
  hydrated: false,
}));

/** Saves go one at a time, so two quick changes never overwrite each other. */
let queue: Promise<unknown> = Promise.resolve();

/** Told after each save made on this device (not after settings from elsewhere). */
const saveListeners = new Set<(settings: Settings) => void>();

function serial(next: () => Promise<Settings>, local = false): Promise<Settings> {
  const run = async () => {
    const value = await next();
    await settingsDb.rows.put({ id: ROW_ID, value });
    useStore.setState({ settings: value, hydrated: true });
    if (local) saveListeners.forEach((listener) => listener(value));
    return value;
  };
  const result = queue.then(run, run);
  queue = result.catch(() => undefined);
  return result;
}

/** Merges the patch into the stored settings and notifies `useSettings`. Rejects, changing nothing, if storage fails. */
export function saveSettings(patch: DeepPartial<Settings>): Promise<Settings> {
  return serial(async () => merge(await readSettings(), patch), true);
}

/** Settings this version of the app cannot read (made by a newer one), or not settings at all. */
export class UnsupportedSettingsError extends Error {
  constructor() {
    super('These settings were saved by a newer version of Inkcomplete.');
    this.name = 'UnsupportedSettingsError';
  }
}

/**
 * Merges settings from another device or a zip into the stored ones, field by field
 * (mergeSettings), keeping their stamps, so they do not look newer than where they came from. An
 * unknown version is refused (UnsupportedSettingsError), never turned into defaults; malformed
 * fields fall back. Not told to subscribeSettingsSaves, so a pull never starts another sync.
 */
export function applyRemoteSettings(raw: unknown): Promise<Settings> {
  if (!isObject(raw) || raw.version !== 1) return Promise.reject(new UnsupportedSettingsError());
  return serial(async () => mergeSettings(await readSettings(), normalise(raw)));
}

/** Calls `listener` whenever the settings in memory change (a save, a load, settings from elsewhere). */
export function subscribeSettings(listener: (settings: Settings) => void): () => void {
  return useStore.subscribe((now, before) => {
    if (now.settings !== before.settings) listener(now.settings);
  });
}

/** Calls `listener` after each save made on this device (saveSettings), never for settings from elsewhere. */
export function subscribeSettingsSaves(listener: (settings: Settings) => void): () => void {
  saveListeners.add(listener);
  return () => saveListeners.delete(listener);
}

let hydrating = false;

/** The current settings; re-renders when they are saved. */
export function useSettings(): Settings {
  useEffect(() => {
    if (hydrating || useStore.getState().hydrated) return;
    hydrating = true;
    void loadSettings().then((s) => {
      // A save that finished while loading is newer than what was read.
      if (!useStore.getState().hydrated) useStore.setState({ settings: s, hydrated: true });
      hydrating = false;
    });
  }, []);
  return useStore((s) => s.settings);
}

/** Whether the stored settings have been read, so `useSettings` no longer returns the defaults it starts with. */
export function useSettingsReady(): boolean {
  return useStore((s) => s.hydrated);
}

/** Forgets what is held in memory and on disk (tests only). */
export async function resetSettingsForTests(): Promise<void> {
  await queue;
  await settingsDb.rows.clear();
  hydrating = false;
  useStore.setState({ settings: defaultSettings(), hydrated: false });
}
