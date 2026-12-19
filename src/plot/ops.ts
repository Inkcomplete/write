// Every change to the storyline board, as pure functions: each takes the records as read
// (readPlotRecords), the time now and a maker of new ids, and gives back the records to write and
// its own result; it writes nothing and throws PlotError, changing nothing, when the change cannot
// be made. A record this version cannot read or must not write (a later format's) is never written
// over: an item that has one is 'not-found'. Only the items a change touches are written, so two
// devices changing different items never meet in one file (src/plot/types.ts).
import { setReg } from '../world/registers';
import { boardCellKey, isRemoved, plotFromRecords, removalSeen, type Plot, type PlotRecords } from './model';
import { isPlotRef, newColumn, newHappening, newStoryline, oneLine } from './records';
import { setText } from './textReg';
import { MAX_HAPPENING_TEXT, MAX_HAPPENING_TITLE, MAX_PLOT_NAME, STORYLINE_COLOURS } from './types';
import type { ColumnRec, HappeningRec, PlotRecord, Removal, StorylineColour, StorylineRec } from './types';

export type PlotProblem =
  | 'not-found'
  | 'title-required'
  | 'title-too-long'
  | 'text-too-long'
  | 'name-too-long'
  | 'bad-colour'
  | 'last-column'
  | 'no-storyline'
  | 'same-happening'
  | 'other-column'
  | 'bad-scene';

/** A change that cannot be made; `problem` says which rule it broke. Nothing was written. */
export class PlotError extends Error {
  constructor(readonly problem: PlotProblem) {
    super(`Storyline board: ${problem}`);
    this.name = 'PlotError';
  }
}

/** The records a change writes (each whole), and what it gives back. */
export interface PlotChange<T> {
  writes: PlotRecord[];
  result: T;
}

type NewId = () => string;
const byId = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const NOT_REMOVED: Removal = { gone: false, seen: {} };

/**
 * The order values that put `id` at place `to` (0 is the first) among `rest` (the others, in the
 * order shown): one value between its new neighbours where there is room, else every item numbered
 * again 1, 2, 3… (only those whose value changes, and `id` always).
 */
export function placeIn(rest: readonly { id: string; order: number }[], id: string, to: number): { id: string; order: number }[] {
  const at = Math.max(0, Math.min(rest.length, Math.trunc(to)));
  const before = rest[at - 1];
  const after = rest[at];
  const value = before && after ? (before.order + after.order) / 2 : before ? Math.floor(before.order) + 1 : after ? after.order - 1 : 1;
  const fits = Number.isFinite(value) && (!before || value > before.order) && (!after || value < after.order);
  if (fits) return [{ id, order: value }];
  const ordered = [...rest.slice(0, at), { id, order: NaN }, ...rest.slice(at)];
  return ordered.flatMap((x, i) => (x.id === id || x.order !== i + 1 ? [{ id: x.id, order: i + 1 }] : []));
}

// ---- reading what a change needs ----

/** The board as shown, and the records, for one change. */
const shown = (rec: PlotRecords): Plot => plotFromRecords(rec);

function columnRec(rec: PlotRecords, plot: Plot, id: string): ColumnRec {
  const c = rec.columns.get(id);
  if (!c || !plot.columns.some((x) => x.id === id)) throw new PlotError('not-found');
  return c;
}
function storylineRec(rec: PlotRecords, plot: Plot, id: string): StorylineRec {
  const s = rec.storylines.get(id);
  if (!s || !plot.storylines.some((x) => x.id === id)) throw new PlotError('not-found');
  return s;
}
function happeningRec(rec: PlotRecords, plot: Plot, id: string, orWaiting = false): HappeningRec {
  const h = rec.happenings.get(id);
  if (!h || !(plot.happenings.has(id) || (orWaiting && plot.waiting.some((w) => w.id === id)))) throw new PlotError('not-found');
  return h;
}

/** A name as stored: trimmed, one line. NAME too long throws. */
function nameOf(name: string): string {
  const v = oneLine(name, Infinity).trim();
  if ([...v].length > MAX_PLOT_NAME) throw new PlotError('name-too-long');
  return v;
}

/** `Column N` or `Storyline N`, N the count after this one, not taken yet. */
function defaultName(word: string, taken: readonly string[]): string {
  let n = taken.length + 1;
  while (taken.includes(`${word} ${n}`)) n++;
  return `${word} ${n}`;
}

/** A happening's title as the board keeps it: one line, trimmed. */
export const normalHappeningTitle = (title: string): string => oneLine(title, Infinity).trim();
/** A happening's text as the board keeps it: blank lines before and white space after go; the writer's indentation stays. */
export const normalHappeningText = (text: string): string => text.replace(/\r\n?/g, '\n').replace(/^(?:[ \t]*\n)+/, '').trimEnd();

function checkTitle(title: string, now?: string): string {
  const v = normalHappeningTitle(title);
  if (!v) throw new PlotError('title-required');
  const len = [...v].length;
  if (len > MAX_HAPPENING_TITLE && (now === undefined || len > [...now].length)) throw new PlotError('title-too-long');
  return v;
}
function checkText(text: string, now?: string): string {
  const v = normalHappeningText(text);
  const len = [...v].length;
  if (len > MAX_HAPPENING_TEXT && (now === undefined || len > [...now].length)) throw new PlotError('text-too-long');
  return v;
}

/** A scene id as a file can hold it (records.ts reads anything else as none). */
function checkScene(sceneId: string | null | undefined): string | null {
  if (sceneId === null || sceneId === undefined) return null;
  if (!isPlotRef(sceneId)) throw new PlotError('bad-scene');
  return sceneId;
}

const removed = <T extends PlotRecord>(r: T, at: Date): T => ({ ...r, value: { ...r.value, bin: setReg(r.value.bin, { gone: true, seen: removalSeen(r) }, at) } }) as T;
const col = (value: ColumnRec): PlotRecord => ({ kind: 'column', value });
const line = (value: StorylineRec): PlotRecord => ({ kind: 'storyline', value });
const hap = (value: HappeningRec): PlotRecord => ({ kind: 'happening', value });

/** The happenings shown in one cell (home row `storylineId`, column `columnId`), in order, without `except`. */
function cellRanks(plot: Plot, storylineId: string, columnId: string, except?: string): { id: string; order: number }[] {
  return (plot.cells.get(boardCellKey(storylineId, columnId)) ?? []).filter((id) => id !== except).map((id) => ({ id, order: plot.happenings.get(id)!.rank }));
}

// ---- columns ----

/** Adds a column at `index` (default: last). An empty name is `Column N`. Resolves its id. */
export function addColumn(rec: PlotRecords, input: { name: string; index?: number }, now: Date, newId: NewId): PlotChange<string> {
  const plot = shown(rec);
  const id = newId();
  const name = nameOf(input.name) || defaultName('Column', plot.columns.map((c) => c.name));
  const writes: PlotRecord[] = [];
  let order = 1;
  for (const o of placeIn(plot.columns, id, input.index ?? plot.columns.length)) {
    if (o.id === id) order = o.order;
    else writes.push(col({ ...rec.columns.get(o.id)!, order: setReg(rec.columns.get(o.id)!.order, o.order, now) }));
  }
  writes.push(col(newColumn(id, name, order, now)));
  return { writes, result: id };
}

/** Renames a column. An empty name changes nothing (false). */
export function renameColumn(rec: PlotRecords, id: string, name: string, now: Date): PlotChange<boolean> {
  const c = columnRec(rec, shown(rec), id);
  const v = nameOf(name);
  if (!v || v === c.name.v) return { writes: [], result: false };
  return { writes: [col({ ...c, name: setText(c.name, v, now) })], result: true };
}

/** Moves a column to place `index` (0 is the first). False when it is there already. */
export function moveColumn(rec: PlotRecords, id: string, index: number, now: Date): PlotChange<boolean> {
  const plot = shown(rec);
  columnRec(rec, plot, id);
  if (plot.columns.findIndex((c) => c.id === id) === Math.max(0, Math.min(plot.columns.length - 1, Math.trunc(index)))) return { writes: [], result: false };
  const writes = placeIn(plot.columns.filter((c) => c.id !== id), id, index).map((o) => col({ ...rec.columns.get(o.id)!, order: setReg(rec.columns.get(o.id)!.order, o.order, now) }));
  return { writes, result: true };
}

/**
 * What removing a column would do, for its dialog: how many happenings it has, the column they
 * would move to (the one before; the one after for the first; null when there is no other), and
 * whether it may be removed (not the last column while it has happenings).
 */
export function columnRemoval(plot: Plot, id: string): { happenings: number; to: string | null; allowed: boolean } {
  const i = plot.columns.findIndex((c) => c.id === id);
  const count = [...plot.happenings.values()].filter((h) => h.columnId === id).length;
  const to = i < 0 ? null : (plot.columns[i - 1] ?? plot.columns[i + 1])?.id ?? null;
  return { happenings: count, to, allowed: i >= 0 && (count === 0 || to !== null) };
}

/**
 * Removes a column. Its happenings move to the column before it, after those there; the first
 * column's move to the one after, before those there. PlotError 'last-column' for the last column
 * while it has happenings. Resolves how many moved, and where.
 */
export function removeColumn(rec: PlotRecords, id: string, now: Date): PlotChange<{ moved: number; to: string | null }> {
  const plot = shown(rec);
  const c = columnRec(rec, plot, id);
  const { to, allowed } = columnRemoval(plot, id);
  if (!allowed) throw new PlotError('last-column');
  const writes: PlotRecord[] = [];
  const first = plot.columns[0]?.id === id;
  let moved = 0;
  for (const s of plot.storylines) {
    const going = cellRanks(plot, s.id, id);
    if (!going.length || to === null) continue;
    const there = cellRanks(plot, s.id, to);
    // Before the first of the next column, or after the last of the one before.
    const start = first ? (there.length ? Math.min(...there.map((x) => x.order)) - going.length - 1 : 0) : there.length ? Math.max(...there.map((x) => x.order)) : 0;
    going.forEach((g, n) => {
      const h = rec.happenings.get(g.id)!;
      writes.push(hap({ ...h, cell: setReg(h.cell, { column: to, rank: start + n + 1 }, now) }));
      moved++;
    });
  }
  writes.push(removed(col(c), now));
  return { writes, result: { moved, to: moved ? to : null } };
}

// ---- storylines ----

/** The first colour no storyline shown has, else the next in turn. */
function nextColour(plot: Plot): StorylineColour {
  const used = new Set(plot.storylines.map((s) => s.colour));
  return STORYLINE_COLOURS.find((c) => !used.has(c)) ?? STORYLINE_COLOURS[plot.storylines.length % STORYLINE_COLOURS.length]!;
}

function newStorylineChange(rec: PlotRecords, plot: Plot, input: { name: string; colour?: StorylineColour; index?: number }, now: Date, newId: NewId): PlotChange<string> {
  const id = newId();
  const name = nameOf(input.name) || defaultName('Storyline', plot.storylines.map((s) => s.name));
  const colour = input.colour ?? nextColour(plot);
  if (!(STORYLINE_COLOURS as readonly string[]).includes(colour)) throw new PlotError('bad-colour');
  const writes: PlotRecord[] = [];
  let order = 1;
  for (const o of placeIn(plot.storylines, id, input.index ?? plot.storylines.length)) {
    if (o.id === id) order = o.order;
    else writes.push(line({ ...rec.storylines.get(o.id)!, order: setReg(rec.storylines.get(o.id)!.order, o.order, now) }));
  }
  writes.push(line(newStoryline(id, name, colour, order, now)));
  return { writes, result: id };
}

/** Adds a storyline at `index` (default: last). An empty name is `Storyline N`; the colour is the first not in use unless given. Resolves its id. */
export function addStoryline(rec: PlotRecords, input: { name: string; colour?: StorylineColour; index?: number }, now: Date, newId: NewId): PlotChange<string> {
  return newStorylineChange(rec, shown(rec), input, now, newId);
}

/** Renames a storyline. An empty name changes nothing (false). */
export function renameStoryline(rec: PlotRecords, id: string, name: string, now: Date): PlotChange<boolean> {
  const s = storylineRec(rec, shown(rec), id);
  const v = nameOf(name);
  if (!v || v === s.name.v) return { writes: [], result: false };
  return { writes: [line({ ...s, name: setText(s.name, v, now) })], result: true };
}

/** Gives a storyline one of STORYLINE_COLOURS ('bad-colour' for any other). */
export function recolourStoryline(rec: PlotRecords, id: string, colour: StorylineColour, now: Date): PlotChange<boolean> {
  const s = storylineRec(rec, shown(rec), id);
  if (!(STORYLINE_COLOURS as readonly string[]).includes(colour)) throw new PlotError('bad-colour');
  if (s.colour.v === colour) return { writes: [], result: false };
  return { writes: [line({ ...s, colour: setReg(s.colour, colour, now) })], result: true };
}

/** Moves a storyline to row `index` (0 is the top). False when it is there already. */
export function moveStoryline(rec: PlotRecords, id: string, index: number, now: Date): PlotChange<boolean> {
  const plot = shown(rec);
  storylineRec(rec, plot, id);
  if (plot.storylines.findIndex((s) => s.id === id) === Math.max(0, Math.min(plot.storylines.length - 1, Math.trunc(index)))) return { writes: [], result: false };
  const writes = placeIn(plot.storylines.filter((s) => s.id !== id), id, index).map((o) => line({ ...rec.storylines.get(o.id)!, order: setReg(rec.storylines.get(o.id)!.order, o.order, now) }));
  return { writes, result: true };
}

/** What removing a storyline would do, for its dialog: how many happenings go with it, and how many stay on another storyline. */
export function storylineRemoval(plot: Plot, id: string): { goWith: number; stay: number } {
  const on = [...plot.happenings.values()].filter((h) => h.storylines.includes(id));
  const goWith = on.filter((h) => h.storylines.length === 1 && !plot.unreadStorylines.has(h.id)).length;
  return { goWith, stay: on.length - goWith };
}

/** The home a happening gets when taken off `off`: its home if it stays on it, else the first of `left` in board order. */
function homeAfter(plot: Plot, h: HappeningRec, left: readonly string[]): string {
  if (left.includes(h.home.v)) return h.home.v;
  const row = new Map(plot.storylines.map((s, i) => [s.id, i]));
  return [...left].sort((a, b) => (row.get(a) ?? Infinity) - (row.get(b) ?? Infinity) || byId(a, b))[0]!;
}

/** Removes a storyline: happenings on it alone are removed with it; one also on another storyline is taken off it and stays there. */
export function removeStoryline(rec: PlotRecords, id: string, now: Date): PlotChange<{ removed: number; stayed: number }> {
  const plot = shown(rec);
  const s = storylineRec(rec, plot, id);
  const writes: PlotRecord[] = [];
  let gone = 0;
  let stayed = 0;
  for (const view of plot.happenings.values()) {
    if (!view.storylines.includes(id)) continue;
    const h = rec.happenings.get(view.id)!;
    // Storylines it is on that cannot be read here (or are not here yet) count as other storylines.
    const unseen = plot.unreadStorylines.get(h.id) ?? [];
    if (view.storylines.length === 1 && unseen.length === 0) {
      writes.push(removed(hap(h), now));
      gone++;
      continue;
    }
    const left = [...view.storylines.filter((x) => x !== id), ...unseen];
    const home = homeAfter(plot, h, left);
    writes.push(hap({ ...h, on: { ...h.on, [id]: setReg(h.on[id] ?? { v: true, at: now.toISOString() }, false, now) }, home: setReg(h.home, home, now) }));
    stayed++;
  }
  writes.push(removed(line(s), now));
  return { writes, result: { removed: gone, stayed } };
}

// ---- happenings ----

/**
 * Adds a happening in a cell (the row of `storylineId`, column `columnId`) at `index` there
 * (default: last). The title is required, one line of at most 200 characters; the text at most
 * 2,000. Resolves its id.
 */
export function addHappening(
  rec: PlotRecords,
  input: { columnId: string; storylineId: string; title: string; text?: string; sceneId?: string | null; index?: number },
  now: Date,
  newId: NewId,
): PlotChange<string> {
  const plot = shown(rec);
  columnRec(rec, plot, input.columnId);
  storylineRec(rec, plot, input.storylineId);
  const title = checkTitle(input.title);
  const text = checkText(input.text ?? '');
  const scene = checkScene(input.sceneId);
  const id = newId();
  const ranks = cellRanks(plot, input.storylineId, input.columnId);
  const writes: PlotRecord[] = [];
  let rank = 1;
  for (const o of placeIn(ranks, id, input.index ?? ranks.length)) {
    if (o.id === id) rank = o.order;
    else {
      const other = rec.happenings.get(o.id)!;
      writes.push(hap({ ...other, cell: setReg(other.cell, { column: other.cell.v.column, rank: o.order }, now) }));
    }
  }
  writes.push(hap(newHappening(id, { title, text, column: input.columnId, rank, storylines: [input.storylineId], scene }, now)));
  return { writes, result: id };
}

/**
 * Changes a happening's title and/or text, by the limits of addHappening; a title or text over the
 * limit is taken only when it is no longer than it is now (a merge may have made it long, and it
 * can then be shortened step by step). False when nothing changed.
 */
export function editHappening(rec: PlotRecords, id: string, change: { title?: string; text?: string }, now: Date): PlotChange<boolean> {
  const h = happeningRec(rec, shown(rec), id);
  const title = change.title === undefined ? h.title : setText(h.title, checkTitle(change.title, h.title.v), now);
  const text = change.text === undefined ? h.text : setText(h.text, checkText(change.text, h.text.v), now);
  return title === h.title && text === h.text ? { writes: [], result: false } : { writes: [hap({ ...h, title, text })], result: true };
}

/**
 * Moves a happening to a cell, at `index` among the happenings there (default: last). Another row
 * takes it off the row it is drawn in and puts it on that storyline (a row it is already on just
 * becomes its home row); its other storylines stay. A waiting happening (Plot.waiting) moves the
 * same way, onto the board.
 */
export function moveHappening(rec: PlotRecords, id: string, to: { columnId: string; storylineId: string; index?: number }, now: Date): PlotChange<boolean> {
  const plot = shown(rec);
  const h = happeningRec(rec, plot, id, true);
  columnRec(rec, plot, to.columnId);
  storylineRec(rec, plot, to.storylineId);
  const view = plot.happenings.get(id);
  let next = h;
  if (!view) {
    // A waiting happening onto the board: as a move to another row, off its home row (when that row
    // can be read here) onto this one; its other storylines stay.
    const on = { ...h.on, [to.storylineId]: setReg(h.on[to.storylineId] ?? { v: false, at: now.toISOString() }, true, now) };
    // A home that cannot be read here keeps the happening (it is not drawn there to be taken off).
    if (h.home.v && h.home.v !== to.storylineId && on[h.home.v] && rec.storylines.has(h.home.v)) on[h.home.v] = setReg(on[h.home.v]!, false, now);
    next = { ...h, on, home: setReg(h.home, to.storylineId, now) };
  } else if (to.storylineId !== view.home) {
    const on = { ...h.on };
    if (!view.storylines.includes(to.storylineId)) {
      on[view.home] = setReg(h.on[view.home] ?? { v: true, at: now.toISOString() }, false, now);
      on[to.storylineId] = setReg(h.on[to.storylineId] ?? { v: false, at: now.toISOString() }, true, now);
    }
    next = { ...next, on, home: setReg(h.home, to.storylineId, now) };
  }
  const ranks = cellRanks(plot, to.storylineId, to.columnId, id);
  const writes: PlotRecord[] = [];
  let rank = h.cell.v.rank;
  for (const o of placeIn(ranks, id, to.index ?? ranks.length)) {
    if (o.id === id) rank = o.order;
    else {
      const other = rec.happenings.get(o.id)!;
      writes.push(hap({ ...other, cell: setReg(other.cell, { column: other.cell.v.column, rank: o.order }, now) }));
    }
  }
  next = { ...next, cell: setReg(next.cell, { column: to.columnId, rank }, now) };
  if (next !== h && JSON.stringify(next) !== JSON.stringify(h)) writes.push(hap(next));
  return { writes, result: writes.length > 0 };
}

/** Removes a happening, shown or waiting (Undo puts it back with restoreHappening). */
export function removeHappening(rec: PlotRecords, id: string, now: Date): PlotChange<true> {
  const h = happeningRec(rec, shown(rec), id, true);
  return { writes: [removed(hap(h), now)], result: true };
}

/**
 * Puts a removed happening back as it was (Undo). False, writing nothing, when it is not removed
 * (it is shown, or came back by a change on another device) or is not here.
 */
export function restoreHappening(rec: PlotRecords, id: string, now: Date): PlotChange<boolean> {
  const h = rec.happenings.get(id);
  if (!h || !isRemoved(hap(h))) return { writes: [], result: false };
  return { writes: [hap({ ...h, bin: setReg(h.bin, NOT_REMOVED, now) })], result: true };
}

/** Puts a happening on exactly these storylines (at least one, each shown). Its home row stays when kept. False when nothing changed. */
export function setStorylines(rec: PlotRecords, id: string, storylineIds: readonly string[], now: Date): PlotChange<boolean> {
  const plot = shown(rec);
  const h = happeningRec(rec, plot, id);
  const want = [...new Set(storylineIds)];
  if (!want.length) throw new PlotError('no-storyline');
  for (const s of want) storylineRec(rec, plot, s);
  const t = now.toISOString();
  const on = { ...h.on };
  // A storyline this version cannot read (or not here yet) is left as it is.
  for (const s of new Set([...Object.keys(on).filter((x) => rec.storylines.has(x)), ...want])) {
    const v = want.includes(s);
    if ((on[s]?.v ?? false) !== v) on[s] = setReg(on[s] ?? { v: !v, at: t }, v, now);
  }
  const home = homeAfter(plot, h, want);
  const next: HappeningRec = { ...h, on, home: setReg(h.home, home, now) };
  return JSON.stringify(next) === JSON.stringify(h) ? { writes: [], result: false } : { writes: [hap(next)], result: true };
}

/**
 * Merge with…: `otherId` (in the same column) goes into `id`, which then is on both's storylines:
 * titles joined with " / ", texts by a blank line, the scene of `id` kept when both have one.
 * `otherId` is removed, remembering where it went (its notes show on `id`).
 */
export function mergeHappenings(rec: PlotRecords, id: string, otherId: string, now: Date): PlotChange<true> {
  if (id === otherId) throw new PlotError('same-happening');
  const plot = shown(rec);
  const h = happeningRec(rec, plot, id);
  const o = happeningRec(rec, plot, otherId);
  const [vh, vo] = [plot.happenings.get(id)!, plot.happenings.get(otherId)!];
  if (vh.columnId !== vo.columnId) throw new PlotError('other-column');
  const t = now.toISOString();
  const on = { ...h.on };
  for (const s of vo.storylines) if (!vh.storylines.includes(s)) on[s] = setReg(on[s] ?? { v: false, at: t }, true, now);
  const text = [vh.text, vo.text].filter((x) => x !== '').join('\n\n');
  const next: HappeningRec = {
    ...h,
    title: setText(h.title, `${vh.title} / ${vo.title}`, now),
    text: setText(h.text, text, now),
    on,
    scene: vh.sceneId === null && vo.sceneId !== null ? setReg(h.scene, vo.sceneId, now) : h.scene,
  };
  const gone = removed(hap({ ...o, into: setReg(o.into, id, now) }), now);
  return { writes: [hap(next), gone], result: true };
}

/**
 * Split apart: a happening on several storylines stays on its home row alone, and a copy (title,
 * text and scene) goes to each other storyline's row, last in its cell. Resolves the copies' ids,
 * in board order; none for a happening on one storyline.
 */
export function splitHappening(rec: PlotRecords, id: string, now: Date, newId: NewId): PlotChange<string[]> {
  const plot = shown(rec);
  const h = happeningRec(rec, plot, id);
  const view = plot.happenings.get(id)!;
  if (view.storylines.length < 2) return { writes: [], result: [] };
  const others = view.storylines.slice(1);
  const on = { ...h.on };
  for (const s of others) on[s] = setReg(on[s] ?? { v: true, at: now.toISOString() }, false, now);
  const writes: PlotRecord[] = [hap({ ...h, on, home: setReg(h.home, view.home, now) })];
  const copies: string[] = [];
  for (const s of others) {
    const copy = newId();
    const ranks = cellRanks(plot, s, view.columnId);
    const rank = ranks.length ? Math.floor(Math.max(...ranks.map((r) => r.order))) + 1 : 1;
    writes.push(hap(newHappening(copy, { title: view.title, text: view.text, column: view.columnId, rank, storylines: [s], scene: view.sceneId }, now)));
    copies.push(copy);
  }
  return { writes, result: copies };
}

/** Start a new storyline here…: a new storyline, last, that this happening is also on. Resolves its id. */
export function startStorylineHere(rec: PlotRecords, id: string, name: string, now: Date, newId: NewId): PlotChange<string> {
  const plot = shown(rec);
  const h = happeningRec(rec, plot, id);
  const made = newStorylineChange(rec, plot, { name }, now, newId);
  const s = made.result;
  const next: HappeningRec = { ...h, on: { ...h.on, [s]: { v: true, at: now.toISOString() } } };
  return { writes: [...made.writes, hap(next)], result: s };
}

/** Links a happening to a scene (or unlinks it, with null). False when nothing changed. */
export function linkScene(rec: PlotRecords, id: string, sceneId: string | null, now: Date): PlotChange<boolean> {
  const h = happeningRec(rec, shown(rec), id);
  checkScene(sceneId);
  if (h.scene.v === sceneId) return { writes: [], result: false };
  return { writes: [hap({ ...h, scene: setReg(h.scene, sceneId, now) })], result: true };
}
