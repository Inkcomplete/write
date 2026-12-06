// The writer's settings, kept on this device in their own small database. The API key is never
// stored here in plain form: the vault table (src/vault/vault.ts) holds only its encrypted file and
// a non-extractable key.
import Dexie from 'dexie';
import { create } from 'zustand';
import { useEffect } from 'react';
import { DEFAULT_DEEP_MODEL, DEFAULT_FAST_MODEL } from '../assistant/defaults';

export interface Settings {
  version: 1;
  assistant: { fix: 'on' | 'ask' | 'off'; continue: 'on' | 'off'; notes: 'on' | 'off' };
  models: { fast: string; deep: string };
  perBook: Record<string, { assistantOff?: boolean }>;
  /** ISO time of the last change. */
  updated: string;
}

export type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K] };

export function defaultSettings(): Settings {
  return {
    version: 1,
    assistant: { fix: 'off', continue: 'off', notes: 'off' },
    models: { fast: DEFAULT_FAST_MODEL, deep: DEFAULT_DEEP_MODEL },
    perBook: {},
    updated: new Date(0).toISOString(),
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

/** Reads a stored value, falling back to the default for anything missing or malformed. */
function normalise(raw: unknown): Settings {
  const d = defaultSettings();
  if (!isObject(raw) || raw.version !== 1) return d;
  const a = isObject(raw.assistant) ? raw.assistant : {};
  const m = isObject(raw.models) ? raw.models : {};
  const perBook: Settings['perBook'] = {};
  if (isObject(raw.perBook)) {
    for (const [id, v] of Object.entries(raw.perBook)) {
      if (isObject(v) && typeof v.assistantOff === 'boolean') perBook[id] = { assistantOff: v.assistantOff };
    }
  }
  const updated = typeof raw.updated === 'string' && !Number.isNaN(Date.parse(raw.updated)) ? raw.updated : d.updated;
  return {
    version: 1,
    assistant: {
      fix: pick(a.fix, ['on', 'ask', 'off'], d.assistant.fix),
      continue: pick(a.continue, ['on', 'off'], d.assistant.continue),
      notes: pick(a.notes, ['on', 'off'], d.assistant.notes),
    },
    models: { fast: text(m.fast, d.models.fast), deep: text(m.deep, d.models.deep) },
    perBook,
    updated,
  };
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

function merge(base: Settings, patch: DeepPartial<Settings>): Settings {
  const perBook = { ...base.perBook };
  for (const [id, v] of Object.entries(patch.perBook ?? {})) perBook[id] = { ...perBook[id], ...v };
  return normalise({
    version: 1,
    assistant: { ...base.assistant, ...patch.assistant },
    models: { ...base.models, ...patch.models },
    perBook,
    updated: new Date().toISOString(),
  });
}

const useStore = create<{ settings: Settings; hydrated: boolean }>(() => ({
  settings: defaultSettings(),
  hydrated: false,
}));

/** Saves go one at a time, so two quick changes never overwrite each other. */
let queue: Promise<unknown> = Promise.resolve();

function serial(next: () => Promise<Settings>): Promise<Settings> {
  const run = async () => {
    const value = await next();
    await settingsDb.rows.put({ id: ROW_ID, value });
    useStore.setState({ settings: value, hydrated: true });
    return value;
  };
  const result = queue.then(run, run);
  queue = result.catch(() => undefined);
  return result;
}

/** Merges the patch into the stored settings and notifies `useSettings`. Rejects, changing nothing, if storage fails. */
export function saveSettings(patch: DeepPartial<Settings>): Promise<Settings> {
  return serial(async () => merge(await readSettings(), patch));
}

/** Settings this version of the app cannot read (made by a newer one), or not settings at all. */
export class UnsupportedSettingsError extends Error {
  constructor() {
    super('These settings were saved by a newer version of Inkcomplete.');
    this.name = 'UnsupportedSettingsError';
  }
}

/**
 * Stores settings from another device or a zip as they are, keeping their `updated` stamp, so
 * they do not look newer than where they came from and travel back. An unknown version is
 * refused (UnsupportedSettingsError), never turned into defaults; malformed fields fall back.
 */
export function applyRemoteSettings(raw: unknown): Promise<Settings> {
  if (!isObject(raw) || raw.version !== 1) return Promise.reject(new UnsupportedSettingsError());
  return serial(async () => normalise(raw));
}

/** Calls `listener` whenever the settings in memory change (a save, a load, settings from elsewhere). */
export function subscribeSettings(listener: (settings: Settings) => void): () => void {
  return useStore.subscribe((now, before) => {
    if (now.settings !== before.settings) listener(now.settings);
  });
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
