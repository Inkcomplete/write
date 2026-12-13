// The writer's settings, kept on this device in their own small database. The API key is never
// stored here in plain form: the vault table holds the Claude key's encrypted file and a
// non-extractable key (src/vault/vault.ts), and the S3 keys' encrypted file, their non-extractable
// key and the plain storage connection (endpoint, region, bucket, folder; src/vault/storageKeys.ts).
import Dexie from 'dexie';
import { create } from 'zustand';
import { useEffect } from 'react';
import { DEFAULT_DEEP_MODEL, DEFAULT_FAST_MODEL } from '../assistant/defaults';
import { LOOK_FIELDS, isLookValue, readLook, type Look } from '../app/look';

/** The settings that are the same for every book, by name: each has its own `stamps` entry. */
export const GLOBAL_FIELDS = [
  'assistant.fix',
  'assistant.continue',
  'assistant.notes',
  'assistant.worldRules',
  'assistant.worldAsk',
  'models.fast',
  'models.deep',
  'look.font',
  'look.size',
  'look.leading',
  'look.measure',
] as const;
export type GlobalField = (typeof GLOBAL_FIELDS)[number];
const isLookField = (f: string) => f.startsWith('look.');
/**
 * Fields that came after per-field stamps: one a file has no stamp for was never changed there, so
 * its stamp is the epoch (not the file's `updated`, which would let an older device's file switch
 * it back).
 */
const LATER_FIELDS: ReadonlySet<string> = new Set(['assistant.worldRules', 'assistant.worldAsk']);
const isLaterField = (f: string) => isLookField(f) || LATER_FIELDS.has(f);

/**
 * The world switches send the writer's cards to Claude, so privacy fails safe: in every clash or
 * tie, off wins. The file stores each as `<name>Off: true | false` (absent: off), so that an older
 * version, which keeps the fields it does not know and joins a clash of them by JSON text, also
 * keeps off (`true` sorts above `false`). In memory they stay `'on' | 'off'`.
 */
const OFF_WINS: ReadonlySet<GlobalField> = new Set(['assistant.worldRules', 'assistant.worldAsk']);

/**
 * Settings merge field by field (src/settings/settingsSync.ts): each global setting has its own
 * stamp in `stamps`, each book's entry its own `updated`, and the newer one wins. `updated` is the
 * latest change of any of them.
 */
export interface Settings {
  version: 1;
  assistant: {
    fix: 'on' | 'ask' | 'off';
    continue: 'on' | 'off';
    notes: 'on' | 'off';
    /** Rule the World: the Settled cards go with notes, questions, Continue and the whole-book check. */
    worldRules: 'on' | 'off';
    /** Rule the World: asking Claude about a card. */
    worldAsk: 'on' | 'off';
  };
  models: { fast: string; deep: string };
  /**
   * How the writing page looks (src/app/look.ts): only what was chosen, each a value this version
   * can show. Nothing is written for a field until it is changed (F15), so a file without a look
   * is the file as it was.
   */
  look: Partial<Look>;
  perBook: Record<string, { assistantOff: boolean; updated: string }>;
  /** ISO time each global setting last changed. */
  stamps: Record<GlobalField, string>;
  /** ISO time of the last change. */
  updated: string;
  /**
   * Fields this version does not know (written by a later one), by where they sat in the file.
   * Kept and written back unchanged (settingsFile), never dropped.
   */
  unknown?: UnknownFields;
}

export interface UnknownFields {
  top?: Record<string, unknown>;
  assistant?: Record<string, unknown>;
  models?: Record<string, unknown>;
  /** Also a known field's value this version cannot show (a newer typeface, a size out of range). */
  look?: Record<string, unknown>;
  stamps?: Record<string, unknown>;
  books?: Record<string, Record<string, unknown>>;
}

export type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K] };

const EPOCH = new Date(0).toISOString();
const stampsAt = (time: string) => Object.fromEntries(GLOBAL_FIELDS.map((f) => [f, time])) as Record<GlobalField, string>;

export function defaultSettings(): Settings {
  return {
    version: 1,
    assistant: { fix: 'off', continue: 'off', notes: 'off', worldRules: 'off', worldAsk: 'off' },
    models: { fast: DEFAULT_FAST_MODEL, deep: DEFAULT_DEEP_MODEL },
    look: {},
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
  /** Shared by src/vault/vault.ts (the Claude key) and src/vault/storageKeys.ts (the S3 keys and connection). */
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

/** A stamp further ahead of this device's clock than this is not believed. */
export const STAMP_AHEAD_LIMIT_MS = 24 * 60 * 60_000;

/** `stamp`, or now if it is more than STAMP_AHEAD_LIMIT_MS ahead of this device's clock. */
function believable(stamp: string, now: number): string {
  return time(stamp) > now + STAMP_AHEAD_LIMIT_MS ? new Date(now).toISOString() : stamp;
}

/** A copy whose stamps are all believable (far-future ones become now). */
function believed(s: Settings, now = Date.now()): Settings {
  const out: Settings = structuredClone(s);
  for (const f of GLOBAL_FIELDS) out.stamps[f] = believable(out.stamps[f], now);
  for (const b of Object.values(out.perBook)) b.updated = believable(b.updated, now);
  out.updated = believable(out.updated, now);
  return out;
}

const KNOWN = {
  top: ['version', 'assistant', 'models', 'look', 'perBook', 'stamps', 'updated'],
  // `worldRules` and `worldAsk` were the file's names before they were released: read as nothing, never kept.
  assistant: ['fix', 'continue', 'notes', 'worldRulesOff', 'worldAskOff', 'worldRules', 'worldAsk'],
  models: ['fast', 'deep'],
  stamps: [...GLOBAL_FIELDS] as string[],
  book: ['assistantOff', 'updated'],
};

/** The entries of `value` whose names are not in `known`, or undefined when there are none. */
function unknownIn(value: unknown, known: readonly string[]): Record<string, unknown> | undefined {
  if (!isObject(value)) return undefined;
  const extra = Object.entries(value).filter(([k]) => !known.includes(k));
  return extra.length ? Object.fromEntries(extra) : undefined;
}

function unknownFields(raw: Record<string, unknown>, books: string[]): UnknownFields | undefined {
  const out: UnknownFields = {};
  const top = unknownIn(raw, KNOWN.top);
  const assistant = unknownIn(raw.assistant, KNOWN.assistant);
  const models = unknownIn(raw.models, KNOWN.models);
  const stamps = unknownIn(raw.stamps, KNOWN.stamps);
  // In the look group, a known field whose value this version cannot show is kept too (F15).
  const look = isObject(raw.look)
    ? Object.fromEntries(
        Object.entries(raw.look).filter(([k, v]) => !(LOOK_FIELDS as readonly string[]).includes(k) || !isLookValue(k as keyof Look, v)),
      )
    : {};
  if (top) out.top = top;
  if (assistant) out.assistant = assistant;
  if (models) out.models = models;
  if (Object.keys(look).length) out.look = look;
  if (stamps) out.stamps = stamps;
  const perBook = isObject(raw.perBook) ? raw.perBook : {};
  for (const id of books) {
    const extra = unknownIn(perBook[id], KNOWN.book);
    if (extra) (out.books ??= {})[id] = extra;
  }
  return Object.keys(out).length ? out : undefined;
}

/** Two sets of unknown fields joined; a clash goes by text, so every device keeps the same. */
function joinUnknown(a?: UnknownFields, b?: UnknownFields): UnknownFields | undefined {
  if (!a) return b && structuredClone(b);
  if (!b) return structuredClone(a);
  const join = (x?: Record<string, unknown>, y?: Record<string, unknown>) => {
    if (!x || !y) return structuredClone(x ?? y);
    const out = structuredClone(x);
    for (const [k, v] of Object.entries(y)) {
      if (!(k in out) || JSON.stringify(v) > JSON.stringify(out[k])) out[k] = structuredClone(v);
    }
    return out;
  };
  const out: UnknownFields = {};
  for (const group of ['top', 'assistant', 'models', 'look', 'stamps'] as const) {
    const joined = join(a[group], b[group]);
    if (joined) out[group] = joined;
  }
  const ids = new Set([...Object.keys(a.books ?? {}), ...Object.keys(b.books ?? {})]);
  for (const id of ids) {
    const joined = join(a.books?.[id], b.books?.[id]);
    if (joined) (out.books ??= {})[id] = joined;
  }
  return out;
}

/** A world switch as the file stores it (OFF_WINS); nothing while it is off and was never changed. */
const offField = (name: string, value: 'on' | 'off', stamp: string): Record<string, boolean> =>
  value === 'off' && stamp === EPOCH ? {} : { [name]: value !== 'on' };

/**
 * The settings as the file stores them: the known fields with the unknown ones back in place. The
 * look group and its stamps appear only once a look setting has been changed somewhere (F15).
 */
export function settingsFile(s: Settings): Record<string, unknown> {
  const u = s.unknown ?? {};
  const perBook: Record<string, unknown> = {};
  for (const [id, b] of Object.entries(s.perBook)) perBook[id] = { ...u.books?.[id], ...b };
  const look = { ...u.look, ...s.look };
  const stamps = Object.fromEntries(
    Object.entries({ ...u.stamps, ...s.stamps }).filter(([f, stamp]) => !isLookField(f) || stamp !== EPOCH),
  );
  const { worldRules, worldAsk, ...assistant } = s.assistant;
  return {
    ...u.top,
    version: 1,
    assistant: {
      ...u.assistant,
      ...assistant,
      // A switch never changed is left out (absent reads as off), so an older device's join takes another device's `on`.
      ...offField('worldRulesOff', worldRules, s.stamps['assistant.worldRules']),
      ...offField('worldAskOff', worldAsk, s.stamps['assistant.worldAsk']),
    },
    models: { ...u.models, ...s.models },
    ...(Object.keys(look).length ? { look } : {}),
    perBook,
    stamps,
    updated: s.updated,
  };
}
const latest = (stamps: string[]) => stamps.reduce((a, b) => (time(b) > time(a) ? b : a), EPOCH);

type FieldValue = string | number | undefined;
type Group = 'assistant' | 'models' | 'look';

/** A global setting's value; a look setting not chosen is undefined. */
function getField(s: Pick<Settings, Group>, field: GlobalField): FieldValue {
  const [group, name] = field.split('.') as [Group, string];
  return (s[group] as Record<string, FieldValue>)[name];
}
function setField(s: Settings, field: GlobalField, value: FieldValue): void {
  const [group, name] = field.split('.') as [Group, string];
  const fields = s[group] as Record<string, FieldValue>;
  if (value === undefined) delete fields[name];
  else fields[name] = value;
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
  // The look and the world switches came after stamps: such a field without its own stamp was never changed.
  const stamps = Object.fromEntries(
    GLOBAL_FIELDS.map((f) => [f, isStamp(rawStamps[f]) ? rawStamps[f] : isLaterField(f) ? EPOCH : fileStamp]),
  ) as Record<GlobalField, string>;
  const perBook: Settings['perBook'] = {};
  if (isObject(raw.perBook)) {
    for (const [id, v] of Object.entries(raw.perBook)) {
      if (isObject(v) && typeof v.assistantOff === 'boolean') {
        perBook[id] = { assistantOff: v.assistantOff, updated: isStamp(v.updated) ? v.updated : fileStamp };
      }
    }
  }
  const unknown = unknownFields(raw, Object.keys(perBook));
  return {
    ...(unknown ? { unknown } : {}),
    version: 1,
    assistant: {
      fix: pick(a.fix, ['on', 'ask', 'off'], d.assistant.fix),
      continue: pick(a.continue, ['on', 'off'], d.assistant.continue),
      notes: pick(a.notes, ['on', 'off'], d.assistant.notes),
      worldRules: a.worldRulesOff === false ? 'on' : 'off',
      worldAsk: a.worldAskOff === false ? 'on' : 'off',
    },
    models: { fast: text(m.fast, d.models.fast), deep: text(m.deep, d.models.deep) },
    look: readLook(raw.look),
    perBook,
    stamps,
    updated: latest([fileStamp, ...Object.values(stamps), ...Object.values(perBook).map((b) => b.updated)]),
  };
}
const normalise = normaliseSettings;

/**
 * Two devices' settings, field by field: the newer stamp wins each global setting and each book's
 * switch. Equal stamps: a book's switch goes to off (the safe side for the writer's text); a global
 * setting goes by its value's text, so every device picks the same, except a world switch, which
 * goes to off. A stamp more than a day ahead
 * of this device's clock counts as now, so it pins nothing. Unknown fields of both are kept. The
 * result is the same either way round.
 */
export function mergeSettings(first: Settings, second: Settings): Settings {
  const now = Date.now();
  const a = believed(first, now);
  const b = believed(second, now);
  const out: Settings = structuredClone(a);
  const unknown = joinUnknown(a.unknown, b.unknown);
  if (unknown) out.unknown = unknown;
  for (const f of GLOBAL_FIELDS) {
    const ta = time(a.stamps[f]);
    const tb = time(b.stamps[f]);
    const tie = OFF_WINS.has(f) ? getField(b, f) === 'off' && getField(a, f) !== 'off' : String(getField(b, f)) > String(getField(a, f));
    const takeB = tb > ta || (tb === ta && tie);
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

/**
 * `patch` over `base`; only the fields it changes get a new stamp: the later of now and the stamp
 * it replaces + 1 ms, so a change made after this device saw another value always wins, whatever
 * the other device's clock said. Stamps too far ahead to believe are rewritten as now.
 */
function merge(stored: Settings, patch: DeepPartial<Settings>): Settings {
  const clock = Date.now();
  const base = believed(stored, clock);
  const after = (stamp: string | undefined) =>
    new Date(Math.min(Math.max(clock, stamp ? time(stamp) + 1 : 0), 8.64e15)).toISOString();
  const rawBooks: Record<string, unknown> = { ...base.perBook };
  for (const [id, v] of Object.entries(patch.perBook ?? {})) rawBooks[id] = { ...base.perBook[id], ...v };
  const { worldRules, worldAsk, ...assistant } = { ...base.assistant, ...patch.assistant };
  const wanted = normalise({
    version: 1,
    // In the file's terms (OFF_WINS), as normalise reads them.
    assistant: { ...assistant, worldRulesOff: worldRules !== 'on', worldAskOff: worldAsk !== 'on' },
    models: { ...base.models, ...patch.models },
    // A look value this version cannot show changes nothing (rather than clearing the field).
    look: { ...base.look, ...readLook(patch.look) },
    perBook: rawBooks,
    stamps: base.stamps,
    updated: base.updated,
  });
  const next: Settings = structuredClone(base);
  let changed = false;
  for (const f of GLOBAL_FIELDS) {
    if (getField(wanted, f) !== getField(base, f)) {
      setField(next, f, getField(wanted, f));
      next.stamps[f] = after(base.stamps[f]);
      changed = true;
    }
  }
  for (const [id, entry] of Object.entries(wanted.perBook)) {
    if (base.perBook[id]?.assistantOff !== entry.assistantOff) {
      next.perBook[id] = { assistantOff: entry.assistantOff, updated: after(base.perBook[id]?.updated) };
      changed = true;
    }
  }
  if (changed) {
    next.updated = latest([...Object.values(next.stamps), ...Object.values(next.perBook).map((b) => b.updated), base.updated]);
  }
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

/**
 * `next` reads the stored settings and works out the new ones; the read and the write are one
 * read-write transaction, so another tab (a pull, a switch turned off) cannot write in between and
 * be overwritten by what this tab read before it.
 */
function serial(next: () => Promise<Settings>, local = false): Promise<Settings> {
  const run = async () => {
    const value = await settingsDb.transaction('rw', settingsDb.rows, async () => {
      const merged = await next();
      await settingsDb.rows.put({ id: ROW_ID, value: settingsFile(merged) });
      return merged;
    });
    useStore.setState({ settings: value, hydrated: true });
    announce();
    if (local) saveListeners.forEach((listener) => listener(value));
    return value;
  };
  const result = queue.then(run, run);
  queue = result.catch(() => undefined);
  return result;
}

// ---- other tabs ----
// A switch changed in one tab must hold in every tab at once (a book switched off never sends
// text), so a save is announced and the other tabs read the stored settings again. What they read
// is not told to saveListeners: another tab's change never starts a sync here.

const CHANNEL = 'inkcomplete-settings';
let channel: BroadcastChannel | null = null;
let stopFallback: (() => void) | null = null;

function onOtherTab(): void {
  const run = async () => {
    const value = await readSettings();
    useStore.setState({ settings: value, hydrated: true });
  };
  queue = queue.then(run, run).catch(() => undefined);
}

function listen(): void {
  if (channel || stopFallback) return;
  if (typeof BroadcastChannel === 'function') {
    channel = new BroadcastChannel(CHANNEL);
    channel.onmessage = onOtherTab;
    (channel as { unref?: () => void }).unref?.();
    return;
  }
  // Without BroadcastChannel Dexie cannot tell other tabs either; showing the page again catches up.
  const onMutated = (parts: Record<string, unknown>) => {
    if (Object.keys(parts).some((part) => part.includes('inkcomplete-settings/rows'))) onOtherTab();
  };
  const onShown = () => document.visibilityState !== 'hidden' && onOtherTab();
  Dexie.on('storagemutated', onMutated);
  document.addEventListener('visibilitychange', onShown);
  stopFallback = () => {
    Dexie.on('storagemutated').unsubscribe(onMutated);
    document.removeEventListener('visibilitychange', onShown);
  };
}
listen();

function announce(): void {
  channel?.postMessage('changed');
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

/** The current settings, for code outside React (editor plugins). The defaults until they have been read. */
export function getSettings(): Settings {
  return useStore.getState().settings;
}

/** Whether the stored settings have been read, so `useSettings` no longer returns the defaults it starts with. */
export function useSettingsReady(): boolean {
  return useStore((s) => s.hydrated);
}

/**
 * Forgets what is held in memory and, unless `keepStorage`, on disk (tests only). `closeChannel`
 * stops listening to other tabs (a tab being closed).
 */
export async function resetSettingsForTests(opts: { keepStorage?: boolean; closeChannel?: boolean } = {}): Promise<void> {
  await queue;
  if (!opts.keepStorage) await settingsDb.rows.clear();
  hydrating = false;
  useStore.setState({ settings: defaultSettings(), hydrated: false });
  if (opts.closeChannel) {
    channel?.close();
    channel = null;
    stopFallback?.();
    stopFallback = null;
    settingsDb.close();
  }
}
