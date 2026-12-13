// A frozen copy of the settings merge as it was before Rule the World's switches (commit 91c94d5,
// src/settings/settings.ts: reading, writing and merging a settings file; storage left out). Tests
// run it as the older app version a writer may still have on another device, which keeps fields it
// does not know and joins a clash of them by their JSON text. Never change it to match new code.
/* eslint-disable */
import { DEFAULT_DEEP_MODEL, DEFAULT_FAST_MODEL } from '../../assistant/defaults';
import { LOOK_FIELDS, isLookValue, readLook, type Look } from '../../app/look';

/** The settings that are the same for every book, by name: each has its own `stamps` entry. */
export const GLOBAL_FIELDS = [
  'assistant.fix',
  'assistant.continue',
  'assistant.notes',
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
 * Settings merge field by field (src/settings/settingsSync.ts): each global setting has its own
 * stamp in `stamps`, each book's entry its own `updated`, and the newer one wins. `updated` is the
 * latest change of any of them.
 */
export interface Settings {
  version: 1;
  assistant: { fix: 'on' | 'ask' | 'off'; continue: 'on' | 'off'; notes: 'on' | 'off' };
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
    assistant: { fix: 'off', continue: 'off', notes: 'off' },
    models: { fast: DEFAULT_FAST_MODEL, deep: DEFAULT_DEEP_MODEL },
    look: {},
    perBook: {},
    stamps: stampsAt(EPOCH),
    updated: EPOCH,
  };
}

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
  assistant: ['fix', 'continue', 'notes'],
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
  return {
    ...u.top,
    version: 1,
    assistant: { ...u.assistant, ...s.assistant },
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
  // The look came after stamps: a look field without its own stamp was never changed.
  const stamps = Object.fromEntries(
    GLOBAL_FIELDS.map((f) => [f, isStamp(rawStamps[f]) ? rawStamps[f] : isLookField(f) ? EPOCH : fileStamp]),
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
    },
    models: { fast: text(m.fast, d.models.fast), deep: text(m.deep, d.models.deep) },
    look: readLook(raw.look),
    perBook,
    stamps,
    updated: latest([fileStamp, ...Object.values(stamps), ...Object.values(perBook).map((b) => b.updated)]),
  };
}

/**
 * Two devices' settings, field by field: the newer stamp wins each global setting and each book's
 * switch. Equal stamps: a book's switch goes to off (the safe side for the writer's text); a global
 * setting goes by its value's text, so every device picks the same. A stamp more than a day ahead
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
    const takeB = tb > ta || (tb === ta && String(getField(b, f)) > String(getField(a, f)));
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
