// A card's placing file (world/<id>.place.json) and a board file (world/<id>.board.json), plan D2.
// Both reach a device by sync, from a zip or by a hand edit, so they are input, not truth:
// parseWorldRecord is their only reader, never throws, and lets through only values this version
// could have written. A register it cannot read is its default at EPOCH, which any real register
// beats, so nothing it fills in ever stands against a real value.
//
// Devices running an older build keep merging and writing the records they hold, so every later
// build keeps to these rules (as src/share/shareRecord.ts does):
// - It only adds keys. A key this version knows keeps its name, its type and its meaning for ever.
// - A new value of a known key (a fourth width, a fourth state, a wider coordinate) needs a higher
//   `formatVersion`. A file with a formatVersion above 1 is 'newer': never merged or written here.
// - Every time is ISO 8601 with a zone (timeOf of src/share/shareRecord.ts), no later than the end
//   of 9999-12-30 in UTC (regTime of ./registers.ts); a later one reads as EPOCH.
// - It adds keys only at the top level, in a line or in an area. Those are kept as read (`extra`)
//   and written after the known ones in the order of their names, so two builds never write one
//   record in two ways. A key added inside a register (beside `v` and `at`) or inside a register's
//   value (a `place` or a `rect`) is dropped when this version writes the record back.
// - No record is longer than MAX_WORLD_RECORD_CHARS.
import { isAppId } from '../project/ids';
import { boardIdOf, placingIdOf } from '../project/paths';
import { EPOCH, regTime } from './registers';
import type { AreaRec, Bin, BoardFile, CardState, CardWidth, LineRec, Placing, Rect, Reg } from './types';

/** No record is read past this many characters: one with 500 lines is well under 100 000. */
export const MAX_WORLD_RECORD_CHARS = 200_000;

export type WorldRecord = { kind: 'placing'; value: Placing } | { kind: 'board'; value: BoardFile };

const FORMAT_VERSION = 1;
const PLACING_KEYS = ['formatVersion', 'card', 'board', 'place', 'width', 'state', 'bin', 'sideworld', 'lines'];
const BOARD_KEYS = ['formatVersion', 'board', 'name', 'order', 'bin', 'areas'];
const LINE_KEYS = ['label', 'gone', 'at'];
const AREA_KEYS = ['name', 'rect', 'gone'];
const WIDTHS: readonly CardWidth[] = ['s', 'm', 'l'];
const STATES: readonly CardState[] = ['idea', 'settled', 'question'];
const BINS: readonly Bin[] = ['no', 'trash', 'gone'];
/** Coordinates and sizes are whole numbers within this distance of 0. */
const COORD_LIMIT = 100_000;
/** A line's label is one line of at most this many characters. */
const LABEL_MAX = 40;
/** A board's or an area's name is one line of at most this many characters. */
const NAME_MAX = 200;

type Raw = Record<string, unknown>;
const isMapping = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v);
const byName = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** The keys of `raw` not in `known`, as a record of their own (`__proto__` included as a key), or undefined. */
function extraOf(raw: Raw, known: readonly string[]): Record<string, unknown> | undefined {
  const entries = Object.entries(raw).filter(([k]) => !known.includes(k));
  return entries.length ? Object.fromEntries(entries) : undefined;
}

/** `known` then the extra keys in name order, as one record. */
function withExtra(known: [string, unknown][], extra: Record<string, unknown> | undefined): Raw {
  const rest = Object.entries(extra ?? {}).sort(([a], [b]) => byName(a, b));
  return Object.fromEntries([...known, ...rest]);
}

/** A register read with `read`, which gives the value or undefined; a value it cannot read is `fallback` at EPOCH. */
function readReg<T>(raw: unknown, read: (v: unknown) => T | undefined, fallback: T): Reg<T> {
  const v = isMapping(raw) ? read(raw.v) : undefined;
  if (v === undefined) return { v: fallback, at: EPOCH };
  return { v, at: (isMapping(raw) && regTime(raw.at)) || EPOCH };
}

const oneOf = <T extends string>(list: readonly T[]) => (v: unknown): T | undefined => (list.includes(v as T) ? (v as T) : undefined);
const coord = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(COORD_LIMIT, Math.max(-COORD_LIMIT, Math.round(v))) : undefined;
const size = (v: unknown): number | undefined => {
  const n = coord(v);
  return n === undefined ? undefined : Math.max(0, n);
};
/** One line (line breaks become spaces) of at most `max` characters. */
const oneLine = (max: number) => (v: unknown): string | undefined =>
  typeof v === 'string' ? [...v.replace(/\r\n|[\r\n\u2028\u2029]/g, ' ')].slice(0, max).join('') : undefined;
const point = (v: unknown): { x: number; y: number } | undefined => {
  if (!isMapping(v)) return undefined;
  const [x, y] = [coord(v.x), coord(v.y)];
  return x === undefined || y === undefined ? undefined : { x, y };
};
const rect = (v: unknown): Rect | undefined => {
  if (!isMapping(v)) return undefined;
  const [x, y, w, h] = [coord(v.x), coord(v.y), size(v.w), size(v.h)];
  return x === undefined || y === undefined || w === undefined || h === undefined ? undefined : { x, y, w, h };
};
const boardRef = (v: unknown): string | undefined => (typeof v === 'string' && (v === '' || isAppId(v)) ? v : undefined);
/** A story bible entry's id: what the app writes in a path (no slash, no line break), or null. */
const entryRef = (v: unknown): string | null | undefined =>
  v === null ? null : typeof v === 'string' && /^[^/\s]{1,200}$/.test(v) ? v : undefined;
const number = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const bool = (v: unknown): boolean | undefined => (typeof v === 'boolean' ? v : undefined);

function readLine(raw: unknown): LineRec | null {
  if (!isMapping(raw)) return null;
  const line: LineRec = { label: oneLine(LABEL_MAX)(raw.label) ?? '', gone: bool(raw.gone) ?? false, at: regTime(raw.at) ?? EPOCH };
  const extra = extraOf(raw, LINE_KEYS);
  if (extra) line.extra = extra;
  return line;
}

function readArea(raw: unknown): AreaRec | null {
  if (!isMapping(raw)) return null;
  const area: AreaRec = {
    name: readReg(raw.name, oneLine(NAME_MAX), ''),
    rect: readReg(raw.rect, rect, { x: 0, y: 0, w: 0, h: 0 }),
    gone: readReg(raw.gone, bool, false),
  };
  const extra = extraOf(raw, AREA_KEYS);
  if (extra) area.extra = extra;
  return area;
}

/** The entries of `raw` keyed by an app id that `read` takes, in name order. */
function readKeyed<T>(raw: unknown, read: (v: unknown) => T | null): Record<string, T> {
  if (!isMapping(raw)) return {};
  const out: [string, T][] = [];
  for (const k of Object.keys(raw).sort(byName)) {
    if (!isAppId(k)) continue;
    const v = read(raw[k]);
    if (v) out.push([k, v]);
  }
  return Object.fromEntries(out);
}

/** A new card's placing: on `boardId` at (0, 0), medium, an idea, not in the trash, no entry, no lines; every register at `at`. */
export function newPlacing(card: string, boardId: string, at: Date): Placing {
  const t = at.toISOString();
  return {
    card,
    board: { v: boardId, at: t },
    place: { v: { x: 0, y: 0 }, at: t },
    width: { v: 'm', at: t },
    state: { v: 'idea', at: t },
    bin: { v: 'no', at: t },
    sideworld: { v: null, at: t },
    lines: {},
  };
}

/** A new board: named, ordered, not in the trash, no areas; every register at `at`. */
export function newBoardFile(board: string, name: string, order: number, at: Date): BoardFile {
  const t = at.toISOString();
  return { board, name: { v: name, at: t }, order: { v: order, at: t }, bin: { v: 'no', at: t }, areas: {} };
}

/**
 * The record at `path`: a placing at a placing's path, a board at a board's. 'newer' for a file a
 * later format wrote; null for anything else (not JSON, not an object, too long, not this path's
 * id, a path that is neither). Never throws.
 */
export function parseWorldRecord(path: string, text: string): WorldRecord | 'newer' | null {
  const cardId = placingIdOf(path);
  const boardId = boardIdOf(path);
  if ((cardId === null && boardId === null) || text.length > MAX_WORLD_RECORD_CHARS) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isMapping(raw)) return null;
  const version = raw.formatVersion;
  if (typeof version === 'number' && Number.isFinite(version) && version > FORMAT_VERSION) return 'newer';
  if (version !== FORMAT_VERSION) return null;

  if (cardId !== null) {
    if (raw.card !== cardId) return null;
    const value: Placing = {
      card: cardId,
      board: readReg(raw.board, boardRef, ''),
      place: readReg(raw.place, point, { x: 0, y: 0 }),
      width: readReg(raw.width, oneOf(WIDTHS), 'm'),
      state: readReg(raw.state, oneOf(STATES), 'idea'),
      bin: readReg(raw.bin, oneOf(BINS), 'no'),
      sideworld: readReg(raw.sideworld, entryRef, null),
      lines: readKeyed(raw.lines, readLine),
    };
    const extra = extraOf(raw, PLACING_KEYS);
    if (extra) value.extra = extra;
    return { kind: 'placing', value };
  }

  if (raw.board !== boardId) return null;
  const value: BoardFile = {
    board: boardId!,
    name: readReg(raw.name, oneLine(NAME_MAX), ''),
    order: readReg(raw.order, number, 0),
    bin: readReg(raw.bin, oneOf(BINS), 'no'),
    areas: readKeyed(raw.areas, readArea),
  };
  const extra = extraOf(raw, BOARD_KEYS);
  if (extra) value.extra = extra;
  return { kind: 'board', value };
}

const regOut = <T>(r: Reg<T>, v: unknown = r.v): Raw => ({ v, at: r.at });
const keyed = <T>(rec: Record<string, T>, write: (v: T) => Raw): Raw =>
  Object.fromEntries(Object.keys(rec).sort(byName).map((k) => [k, write(rec[k]!)]));

/** The file's text: JSON with two-space indent and a final newline, known keys in the order of D2, then the rest in name order. */
export function serializeWorldRecord(r: WorldRecord): string {
  let out: Raw;
  if (r.kind === 'placing') {
    const p = r.value;
    out = withExtra(
      [
        ['formatVersion', FORMAT_VERSION],
        ['card', p.card],
        ['board', regOut(p.board)],
        ['place', regOut(p.place, { x: p.place.v.x, y: p.place.v.y })],
        ['width', regOut(p.width)],
        ['state', regOut(p.state)],
        ['bin', regOut(p.bin)],
        ['sideworld', regOut(p.sideworld)],
        ['lines', keyed(p.lines, (l) => withExtra([['label', l.label], ['gone', l.gone], ['at', l.at]], l.extra))],
      ],
      p.extra,
    );
  } else {
    const b = r.value;
    out = withExtra(
      [
        ['formatVersion', FORMAT_VERSION],
        ['board', b.board],
        ['name', regOut(b.name)],
        ['order', regOut(b.order)],
        ['bin', regOut(b.bin)],
        [
          'areas',
          keyed(b.areas, (a) => {
            const { x, y, w, h } = a.rect.v;
            return withExtra([['name', regOut(a.name)], ['rect', regOut(a.rect, { x, y, w, h })], ['gone', regOut(a.gone)]], a.extra);
          }),
        ],
      ],
      b.extra,
    );
  }
  return `${JSON.stringify(out, null, 2)}\n`;
}
