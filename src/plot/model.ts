// The storyline board as the screen sees it: buildPlot reads the files under plot/ and gives the
// columns, the storylines and the happenings, each in order; it writes nothing and never throws.
// A board may arrive in parts: a happening whose column or storylines are not here yet waits
// (`waiting`), and nothing is invented meanwhile.
//
// What is removed is worked out here, the same on every device (spec: "a storyline or column
// removed on one device and changed on the other comes back"):
// - an item is removed when its removal register says gone and none of its registers was set
//   later than the remover saw it (isRemoved);
// - a column a shown happening is in, and a storyline a shown happening is on, are shown whatever
//   their removal says, so no happening is ever left without its row or column.
import { plotRecordOf } from '../project/paths';
import { EPOCH, regTime } from '../world/registers';
import { parsePlotRecord } from './records';
import { STORYLINE_COLOURS } from './types';
import type { ColumnRec, HappeningRec, PlotRecord, StorylineColour, StorylineRec } from './types';

export interface PlotColumn {
  id: string;
  name: string;
  order: number;
}
export interface PlotStoryline {
  id: string;
  name: string;
  /** One of STORYLINE_COLOURS; a later build's colour shows as grey. */
  colour: StorylineColour;
  order: number;
}
export interface PlotHappening {
  id: string;
  title: string;
  text: string;
  columnId: string;
  /** The storyline whose row it is drawn in. */
  home: string;
  /** Every storyline it is on, its home first, then in board order. Never empty. */
  storylines: string[];
  /** Its rank in its cell: lower first, equal ones by id. */
  rank: number;
  /** The scene it is linked to, or null. The scene may be in the trash or gone: check before showing a link. */
  sceneId: string | null;
}
/** A happening that cannot be drawn: what it holds, and what of its place is missing. */
export interface PlotWaiting {
  id: string;
  title: string;
  text: string;
  columnId: string;
  /** The storylines its record puts it on (home among them). */
  storylines: string[];
  /** Its column is not here. */
  columnMissing: boolean;
  /** Those of `storylines` that are not here. */
  storylinesMissing: string[];
}

export interface PlotRecords {
  columns: Map<string, ColumnRec>;
  storylines: Map<string, StorylineRec>;
  happenings: Map<string, HappeningRec>;
  /** Paths of records here that this version cannot read or must not write (a later format's). */
  blocked: Set<string>;
  /** Whether any record path is here, readable or not: the book has a board. */
  exists: boolean;
  unreadable: number;
  newer: number;
}
export interface Plot {
  /** Whether the book has a board (any record under plot/, even one that cannot be read). */
  exists: boolean;
  /** Columns shown, in order (by order, then id). */
  columns: PlotColumn[];
  /** Storylines shown, in order (by order, then id). The first is the top row. */
  storylines: PlotStoryline[];
  /** Happenings shown, by id. */
  happenings: Map<string, PlotHappening>;
  /**
   * Happenings that are not removed but whose column or every storyline is not here (not arrived
   * yet, or a file this version cannot read), in id order. moveHappening puts one on the board;
   * removeHappening removes it.
   */
  waiting: PlotWaiting[];
  /** Happenings removed by Merge with…: id → the id it went into (that one may itself have gone into another). */
  mergedInto: Map<string, string>;
  /** Titles of happenings that are here but removed (for naming a note's target), by id. */
  removedTitles: Map<string, string>;
  /** Names of storylines that are here but removed, by id. */
  removedStorylines: Map<string, string>;
  /** Records that could not be read; records a later version wrote. */
  unreadable: number;
  newer: number;
  /**
   * For a shown happening also on storylines that cannot be read here (or are not here yet): those
   * ids. Such a happening counts them as other storylines (it stays when a shown one is removed).
   */
  unreadStorylines: Map<string, string[]>;
  /** The happenings in each cell of their home row, in order, keyed by boardCellKey (storyline, column). */
  cells: Map<string, string[]>;
}

const byId = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const moment = (at: string): number => (regTime(at) === null ? -Infinity : Date.parse(at));

/** The key of a cell (a storyline's row in a column) in Plot.cells. */
export const boardCellKey = (storylineId: string, columnId: string): string => `${storylineId}|${columnId}`;

/** The time every register of the item was last set, by a name of its own (a removal keeps the ones it saw under the same names). */
export function stampsOf(r: PlotRecord): Record<string, string> {
  if (r.kind === 'column') return { name: r.value.name.at, order: r.value.order.at };
  if (r.kind === 'storyline') return { name: r.value.name.at, colour: r.value.colour.at, order: r.value.order.at };
  const h = r.value;
  const out: Record<string, string> = { title: h.title.at, text: h.text.at, cell: h.cell.at, home: h.home.at, scene: h.scene.at, into: h.into.at };
  for (const [s, reg] of Object.entries(h.on)) out[`on:${s}`] = reg.at;
  return out;
}

/** The key under which a removal remembers the column a happening was in when removed. */
const SEEN_COLUMN = 'column:';

/**
 * What a removal of `r` sees: the time of every register (stampsOf), and for a happening the column
 * it is in (`column:<id>`, its time the cell's), so a later change of its place in that column
 * alone (a renumbering) is not taken for a change.
 */
export function removalSeen(r: PlotRecord): Record<string, string> {
  const seen = stampsOf(r);
  if (r.kind === 'happening') seen[`${SEEN_COLUMN}${r.value.cell.v.column}`] = r.value.cell.at;
  return seen;
}

/**
 * Whether the item is removed: its removal says gone, and nothing of it was set later than the remover
 * saw. An order (a column's or storyline's place, a happening's place within a column it was seen
 * in) is not a change: a renumbering on another device does not bring it back.
 */
export function isRemoved(r: PlotRecord): boolean {
  const bin = r.value.bin.v;
  if (!bin.gone) return false;
  // A register the remover did not see at all counts as seen never set (EPOCH).
  return Object.entries(stampsOf(r)).every(([k, at]) => {
    if (k === 'order') return true;
    if (k === 'cell' && r.kind === 'happening' && Object.hasOwn(bin.seen, `${SEEN_COLUMN}${r.value.cell.v.column}`)) return true;
    return moment(at) <= moment(bin.seen[k] ?? EPOCH);
  });
}

/** Reads every record under plot/ among `files`. Never throws. */
export function readPlotRecords(files: readonly { path: string; text: string }[]): PlotRecords {
  const out: PlotRecords = { columns: new Map(), storylines: new Map(), happenings: new Map(), blocked: new Set(), exists: false, unreadable: 0, newer: 0 };
  for (const { path, text } of files) {
    if (plotRecordOf(path) === null) continue;
    out.exists = true;
    let r: ReturnType<typeof parsePlotRecord>;
    try {
      r = parsePlotRecord(path, text);
    } catch {
      r = null; // a file that breaks the reader is one that cannot be read; the rest still builds
    }
    if (r === null || r === 'newer') {
      out.blocked.add(path);
      if (r === null) out.unreadable++;
      else out.newer++;
    } else if (r.kind === 'column') out.columns.set(r.value.id, r.value);
    else if (r.kind === 'storyline') out.storylines.set(r.value.id, r.value);
    else out.happenings.set(r.value.id, r.value);
  }
  return out;
}

const colourOf = (v: string): StorylineColour => ((STORYLINE_COLOURS as readonly string[]).includes(v) ? (v as StorylineColour) : 'grey');
const inOrder = <T extends { order: { v: number }; id: string }>(a: T, b: T): number => a.order.v - b.order.v || byId(a.id, b.id);

/** The storylines a happening is on as its record says: those ticked, or its home when none is (two devices took it off all apart). */
export function ticked(h: HappeningRec): string[] {
  const on = Object.keys(h.on).filter((s) => h.on[s]!.v).sort(byId);
  return on.length ? on : h.home.v ? [h.home.v] : [];
}

export function plotFromRecords(rec: PlotRecords): Plot {
  const liveHappenings = [...rec.happenings.values()].filter((h) => !isRemoved({ kind: 'happening', value: h })).sort((a, b) => byId(a.id, b.id));
  const placed: HappeningRec[] = [];
  const waiting: PlotWaiting[] = [];
  const usedColumns = new Set<string>();
  const usedLines = new Set<string>();
  for (const h of liveHappenings) {
    const lines = ticked(h).filter((s) => rec.storylines.has(s));
    if (!rec.columns.has(h.cell.v.column) || lines.length === 0) {
      const all = ticked(h);
      waiting.push({ id: h.id, title: h.title.v, text: h.text.v, columnId: h.cell.v.column, storylines: all, columnMissing: !rec.columns.has(h.cell.v.column), storylinesMissing: all.filter((s) => !rec.storylines.has(s)) });
      continue;
    }
    placed.push(h);
    usedColumns.add(h.cell.v.column);
    for (const s of lines) usedLines.add(s);
  }

  const columns = [...rec.columns.values()]
    .filter((c) => usedColumns.has(c.id) || !isRemoved({ kind: 'column', value: c }))
    .sort(inOrder)
    .map((c) => ({ id: c.id, name: c.name.v, order: c.order.v }));
  const storylineRecs = [...rec.storylines.values()].filter((s) => usedLines.has(s.id) || !isRemoved({ kind: 'storyline', value: s })).sort(inOrder);
  const storylines = storylineRecs.map((s) => ({ id: s.id, name: s.name.v, colour: colourOf(s.colour.v), order: s.order.v }));
  const row = new Map(storylines.map((s, i) => [s.id, i]));

  const happenings = new Map<string, PlotHappening>();
  const unreadStorylines = new Map<string, string[]>();
  const cells = new Map<string, string[]>();
  for (const h of placed) {
    const lines = ticked(h).filter((s) => row.has(s)).sort((a, b) => row.get(a)! - row.get(b)!);
    const home = lines.includes(h.home.v) ? h.home.v : lines[0]!;
    const view: PlotHappening = {
      id: h.id,
      title: h.title.v,
      text: h.text.v,
      columnId: h.cell.v.column,
      home,
      storylines: [home, ...lines.filter((s) => s !== home)],
      rank: h.cell.v.rank,
      sceneId: h.scene.v,
    };
    happenings.set(h.id, view);
    const unread = ticked(h).filter((s) => !rec.storylines.has(s));
    if (unread.length) unreadStorylines.set(h.id, unread);
    const key = boardCellKey(home, view.columnId);
    const ids = cells.get(key);
    if (ids) ids.push(h.id);
    else cells.set(key, [h.id]);
  }
  for (const ids of cells.values()) ids.sort((a, b) => happenings.get(a)!.rank - happenings.get(b)!.rank || byId(a, b));

  const mergedInto = new Map<string, string>();
  const removedTitles = new Map<string, string>();
  const waits = new Set(waiting.map((w) => w.id));
  for (const h of rec.happenings.values()) {
    if (happenings.has(h.id) || waits.has(h.id)) continue;
    removedTitles.set(h.id, h.title.v);
    if (h.into.v !== null && h.into.v !== h.id) mergedInto.set(h.id, h.into.v);
  }
  const removedStorylines = new Map<string, string>();
  for (const s of rec.storylines.values()) if (!row.has(s.id)) removedStorylines.set(s.id, s.name.v);

  return { exists: rec.exists, columns, storylines, happenings, waiting, mergedInto, removedTitles, removedStorylines, unreadable: rec.unreadable, newer: rec.newer, cells, unreadStorylines };
}

/** The board built from the book's files under plot/ (others are ignored). Never throws. */
export function buildPlot(files: readonly { path: string; text: string }[]): Plot {
  return plotFromRecords(readPlotRecords(files));
}

/** The happenings of one cell (in the row of `storylineId`, in `columnId`), in order: those whose home row it is. */
export function cellOf(plot: Plot, storylineId: string, columnId: string): PlotHappening[] {
  return (plot.cells.get(boardCellKey(storylineId, columnId)) ?? []).map((id) => plot.happenings.get(id)!);
}

/**
 * The happenings a storyline's line runs through, in column order, then (within a column) by the
 * row they are drawn in, then cell order.
 */
export function storylineRun(plot: Plot, storylineId: string): PlotHappening[] {
  const col = new Map(plot.columns.map((c, i) => [c.id, i]));
  const row = new Map(plot.storylines.map((s, i) => [s.id, i]));
  return [...plot.happenings.values()]
    .filter((h) => h.storylines.includes(storylineId))
    .sort((a, b) => col.get(a.columnId)! - col.get(b.columnId)! || row.get(a.home)! - row.get(b.home)! || a.rank - b.rank || byId(a.id, b.id));
}

/** The happening a removed (merged-away) happening's notes now belong to: follows Merge with… to one that is shown, or null. */
export function happeningFor(plot: Plot, id: string): string | null {
  const seen = new Set<string>();
  let at: string | undefined = id;
  while (at !== undefined && !seen.has(at)) {
    if (plot.happenings.has(at)) return at;
    seen.add(at);
    at = plot.mergedInto.get(at);
  }
  return null;
}
