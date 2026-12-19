// The storyline board's records: plot/<id>.column.json, plot/<id>.storyline.json and
// plot/<id>.happening.json (src/project/paths.ts). They reach a device by sync, from a zip or by a
// hand edit, so they are input, not truth: parsePlotRecord is their only reader, never throws, and
// lets through only values this version could have written. A register it cannot read is its
// default at EPOCH, which any real register beats, so nothing it fills in ever stands against a
// real value. The rules for later builds are the world records' (src/world/records.ts):
// - only keys are added; a known key keeps its name, type and meaning for ever;
// - a new value of a known key needs a higher `formatVersion`; a file with a formatVersion above 1
//   is 'newer': never merged or written here;
// - keys added at the top level are kept as read (`extra`) and written after the known ones in name
//   order; a key added inside a register is dropped when this version writes the record back;
// - no record is longer than MAX_PLOT_RECORD_CHARS.
import { isAppId } from '../project/ids';
import { plotRecordOf } from '../project/paths';
import { EPOCH, regTime } from '../world/registers';
import { blankText, newText } from './textReg';
import { MAX_PLOT_NAME } from './types';
import type { CellPlace, ColumnRec, HappeningRec, PlotRecord, Reg, Removal, StorylineRec, TextReg } from './types';

/** No record is read past this many characters (a happening's text is at most 2,000 when typed; merges may join several). */
export const MAX_PLOT_RECORD_CHARS = 200_000;

const FORMAT_VERSION = 1;
const COLUMN_KEYS = ['formatVersion', 'column', 'name', 'order', 'bin'];
const STORYLINE_KEYS = ['formatVersion', 'storyline', 'name', 'colour', 'order', 'bin'];
const HAPPENING_KEYS = ['formatVersion', 'happening', 'title', 'text', 'cell', 'on', 'home', 'scene', 'into', 'bin'];

type Raw = Record<string, unknown>;
const isMapping = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v);
const byName = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

function extraOf(raw: Raw, known: readonly string[]): Record<string, unknown> | undefined {
  const entries = Object.entries(raw).filter(([k]) => !known.includes(k));
  return entries.length ? Object.fromEntries(entries) : undefined;
}

function withExtra(known: [string, unknown][], extra: Record<string, unknown> | undefined): Raw {
  const rest = Object.entries(extra ?? {}).sort(([a], [b]) => byName(a, b));
  return Object.fromEntries([...known, ...rest]);
}

/** One line (line breaks become spaces), at most `max` characters. */
export function oneLine(v: string, max: number): string {
  return [...v.replace(/\r\n|[\r\n\u2028\u2029]/g, ' ')].slice(0, max).join('');
}

function readReg<T>(raw: unknown, read: (v: unknown) => T | undefined, fallback: T): Reg<T> {
  const v = isMapping(raw) ? read(raw.v) : undefined;
  if (v === undefined) return { v: fallback, at: EPOCH };
  return { v, at: (isMapping(raw) && regTime(raw.at)) || EPOCH };
}

function readText(raw: unknown, read: (v: unknown) => string | undefined): TextReg {
  const v = isMapping(raw) ? read(raw.v) : undefined;
  if (v === undefined) return blankText();
  const at = (isMapping(raw) && regTime(raw.at)) || EPOCH;
  const past = isMapping(raw) && Array.isArray(raw.past) ? raw.past.filter((s): s is string => regTime(s) !== null) : [];
  return { v, at, past };
}

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
const line = (max: number) => (v: unknown): string | undefined => (typeof v === 'string' ? oneLine(v, max) : undefined);
const number = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const bool = (v: unknown): boolean | undefined => (typeof v === 'boolean' ? v : undefined);
const appId = (v: unknown): string | undefined => (typeof v === 'string' && isAppId(v) ? v : undefined);
/** A colour: a short lower-case word (a later build's colour is kept). */
const colour = (v: unknown): string | undefined => (typeof v === 'string' && /^[a-z]{1,20}$/.test(v) ? v : undefined);
/** A scene id or the id of another happening: what the app writes in a path (no slash, no white space), or null. */
export const isPlotRef = (v: unknown): v is string => typeof v === 'string' && /^[^/\s]{1,200}$/.test(v);
const ref = (v: unknown): string | null | undefined => (v === null ? null : isPlotRef(v) ? v : undefined);
const cell = (v: unknown): CellPlace | undefined => {
  if (!isMapping(v)) return undefined;
  const [column, rank] = [appId(v.column), number(v.rank)];
  return column === undefined || rank === undefined ? undefined : { column, rank };
};
const removal = (v: unknown): Removal | undefined => {
  if (!isMapping(v) || typeof v.gone !== 'boolean') return undefined;
  const seen: Record<string, string> = {};
  if (isMapping(v.seen)) for (const k of Object.keys(v.seen).sort(byName)) if (regTime(v.seen[k]) !== null) seen[k] = v.seen[k] as string;
  return { gone: v.gone, seen };
};

const NOT_REMOVED: Removal = { gone: false, seen: {} };
/** A title is one line; joined titles may pass the typed limit, so this only stops a runaway. */
const TITLE_READ_MAX = 20_000;

/** A new column, named and ordered, every register at `at`. */
export function newColumn(id: string, name: string, order: number, at: Date): ColumnRec {
  const t = at.toISOString();
  return { id, name: newText(oneLine(name, MAX_PLOT_NAME), at), order: { v: order, at: t }, bin: { v: NOT_REMOVED, at: t } };
}

/** A new storyline, named, coloured and ordered, every register at `at`. */
export function newStoryline(id: string, name: string, colourName: string, order: number, at: Date): StorylineRec {
  const t = at.toISOString();
  return { id, name: newText(oneLine(name, MAX_PLOT_NAME), at), colour: { v: colourName, at: t }, order: { v: order, at: t }, bin: { v: NOT_REMOVED, at: t } };
}

/** A new happening on `storylines` (the first its home row), every register at `at`. */
export function newHappening(
  id: string,
  input: { title: string; text: string; column: string; rank: number; storylines: readonly string[]; scene?: string | null },
  at: Date,
): HappeningRec {
  const t = at.toISOString();
  return {
    id,
    title: newText(oneLine(input.title, TITLE_READ_MAX), at),
    text: newText(input.text, at),
    cell: { v: { column: input.column, rank: input.rank }, at: t },
    on: Object.fromEntries([...new Set(input.storylines)].sort(byName).map((s) => [s, { v: true, at: t }])),
    home: { v: input.storylines[0] ?? '', at: t },
    scene: { v: input.scene ?? null, at: t },
    into: { v: null, at: t },
    bin: { v: NOT_REMOVED, at: t },
  };
}

/**
 * The record at `path`: a column, a storyline or a happening, as the path says. 'newer' for a file
 * a later format wrote; null for anything else (not JSON, not an object, too long, not this path's
 * id, a path that is none of these). Never throws.
 */
export function parsePlotRecord(path: string, text: string): PlotRecord | 'newer' | null {
  const at = plotRecordOf(path);
  if (at === null || text.length > MAX_PLOT_RECORD_CHARS) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isMapping(raw)) return null;
  const version = raw.formatVersion;
  if (typeof version === 'number' && Number.isFinite(version) && version > FORMAT_VERSION) return 'newer';
  if (version !== FORMAT_VERSION || raw[at.kind] !== at.id) return null;
  const bin = readReg(raw.bin, removal, NOT_REMOVED);

  if (at.kind === 'column') {
    const value: ColumnRec = { id: at.id, name: readText(raw.name, line(MAX_PLOT_NAME)), order: readReg(raw.order, number, 0), bin };
    const extra = extraOf(raw, COLUMN_KEYS);
    if (extra) value.extra = extra;
    return { kind: 'column', value };
  }
  if (at.kind === 'storyline') {
    const value: StorylineRec = {
      id: at.id,
      name: readText(raw.name, line(MAX_PLOT_NAME)),
      colour: readReg(raw.colour, colour, 'grey'),
      order: readReg(raw.order, number, 0),
      bin,
    };
    const extra = extraOf(raw, STORYLINE_KEYS);
    if (extra) value.extra = extra;
    return { kind: 'storyline', value };
  }
  const on: Record<string, Reg<boolean>> = {};
  if (isMapping(raw.on)) for (const k of Object.keys(raw.on).sort(byName)) if (isAppId(k)) on[k] = readReg(raw.on[k], bool, false);
  const value: HappeningRec = {
    id: at.id,
    title: readText(raw.title, line(TITLE_READ_MAX)),
    text: readText(raw.text, str),
    cell: readReg(raw.cell, cell, { column: '', rank: 0 }),
    on,
    home: readReg(raw.home, appId, ''),
    scene: readReg(raw.scene, ref, null),
    into: readReg(raw.into, ref, null),
    bin,
  };
  const extra = extraOf(raw, HAPPENING_KEYS);
  if (extra) value.extra = extra;
  return { kind: 'happening', value };
}

const regOut = <T>(r: Reg<T>, v: unknown = r.v): Raw => ({ v, at: r.at });
const textOut = (r: TextReg): Raw => ({ v: r.v, at: r.at, past: [...r.past] });
const binOut = (r: Reg<Removal>): Raw => {
  const seen = Object.fromEntries(Object.keys(r.v.seen).sort(byName).map((k) => [k, r.v.seen[k]]));
  return regOut(r, { gone: r.v.gone, seen });
};

/** The file's text: JSON with two-space indent and a final newline, known keys in a fixed order, then the rest in name order. */
export function serializePlotRecord(r: PlotRecord): string {
  let out: Raw;
  if (r.kind === 'column') {
    const c = r.value;
    out = withExtra([['formatVersion', FORMAT_VERSION], ['column', c.id], ['name', textOut(c.name)], ['order', regOut(c.order)], ['bin', binOut(c.bin)]], c.extra);
  } else if (r.kind === 'storyline') {
    const s = r.value;
    out = withExtra(
      [['formatVersion', FORMAT_VERSION], ['storyline', s.id], ['name', textOut(s.name)], ['colour', regOut(s.colour)], ['order', regOut(s.order)], ['bin', binOut(s.bin)]],
      s.extra,
    );
  } else {
    const h = r.value;
    out = withExtra(
      [
        ['formatVersion', FORMAT_VERSION],
        ['happening', h.id],
        ['title', textOut(h.title)],
        ['text', textOut(h.text)],
        ['cell', regOut(h.cell, { column: h.cell.v.column, rank: h.cell.v.rank })],
        ['on', Object.fromEntries(Object.keys(h.on).sort(byName).map((k) => [k, regOut(h.on[k]!)]))],
        ['home', regOut(h.home)],
        ['scene', regOut(h.scene)],
        ['into', regOut(h.into)],
        ['bin', binOut(h.bin)],
      ],
      h.extra,
    );
  }
  return `${JSON.stringify(out, null, 2)}\n`;
}
