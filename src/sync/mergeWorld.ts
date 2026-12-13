// Two copies of one world record (Rule the World, plan D2), merged field by field. A placing or a
// board file is not the writer's text: it never goes to the Conflicts screen. Every register is
// taken by mergeReg (the later time; equal times by value), so whichever device merges, in
// whichever order and however many copies, the record ends up the same, and an older copy never
// takes a newer change back. A line or an area that one side has and the other has not is kept
// (a removal is a register or a `gone` line, never a missing key).
import { mergeReg, regTime } from '../world/registers';
import type { WorldRecord } from '../world/records';
import type { AreaRec, BoardFile, LineRec, Placing } from '../world/types';

/** Keys this version does not know, from both sides, this device's winning; undefined when there are none. */
// Deliberately "this device wins" for unknown fields: two devices converge after one more pass.
function mergeExtra(local: Record<string, unknown> | undefined, remote: Record<string, unknown> | undefined): Record<string, unknown> | undefined {
  if (!local && !remote) return undefined;
  // Object.assign onto a fresh record would treat `__proto__` as the prototype: copied as own keys instead.
  const out = Object.fromEntries([...Object.entries(remote ?? {}), ...Object.entries(local ?? {})]);
  return Object.keys(out).length ? out : undefined;
}

/** `rec` with `extra` set, or without the key when there is none. */
function withExtra<T extends { extra?: Record<string, unknown> }>(rec: T, extra: Record<string, unknown> | undefined): T {
  const { extra: _dropped, ...rest } = rec;
  return (extra ? { ...rest, extra } : rest) as T;
}

/** Every key of both records, each value merged by `merge` when both have it, else kept as it is. */
function mergeKeyed<T>(local: Record<string, T>, remote: Record<string, T>, merge: (l: T, r: T) => T): Record<string, T> {
  const keys = [...new Set([...Object.keys(local), ...Object.keys(remote)])].sort();
  return Object.fromEntries(
    keys.map((k) => {
      const [l, r] = [Object.hasOwn(local, k) ? local[k] : undefined, Object.hasOwn(remote, k) ? remote[k] : undefined];
      return [k, l !== undefined && r !== undefined ? merge(l, r) : (l ?? r)!];
    }),
  );
}

/** A line's time as a moment; one that is not a time is before every other. */
const moment = (at: string): number => (regTime(at) === null ? -Infinity : Date.parse(at));

/** The line set later; equal moments go to the greater content, then the greater spelling of the time. */
function mergeLine(local: LineRec, remote: LineRec): LineRec {
  const [tl, tr] = [moment(local.at), moment(remote.at)];
  let winner: LineRec;
  if (tl !== tr) winner = tl > tr ? local : remote;
  else {
    const [cl, cr] = [JSON.stringify([local.label, local.gone]), JSON.stringify([remote.label, remote.gone])];
    winner = cl !== cr ? (cl > cr ? local : remote) : local.at >= remote.at ? local : remote;
  }
  return withExtra<LineRec>({ label: winner.label, gone: winner.gone, at: winner.at }, mergeExtra(local.extra, remote.extra));
}

function mergeArea(local: AreaRec, remote: AreaRec): AreaRec {
  return withExtra<AreaRec>(
    { name: mergeReg(local.name, remote.name), rect: mergeReg(local.rect, remote.rect), gone: mergeReg(local.gone, remote.gone) },
    mergeExtra(local.extra, remote.extra),
  );
}

/** `local` (this device's copy of a card's placing) merged with `remote`, field by field. Neither argument is changed. */
export function mergePlacing(local: Placing, remote: Placing): Placing {
  return withExtra<Placing>(
    {
      card: local.card,
      board: mergeReg(local.board, remote.board),
      place: mergeReg(local.place, remote.place),
      width: mergeReg(local.width, remote.width),
      state: mergeReg(local.state, remote.state),
      bin: mergeReg(local.bin, remote.bin),
      sideworld: mergeReg(local.sideworld, remote.sideworld),
      lines: mergeKeyed(local.lines, remote.lines, mergeLine),
    },
    mergeExtra(local.extra, remote.extra),
  );
}

/** `local` (this device's copy of a board file) merged with `remote`, field by field. Neither argument is changed. */
export function mergeBoardFile(local: BoardFile, remote: BoardFile): BoardFile {
  return withExtra<BoardFile>(
    {
      board: local.board,
      name: mergeReg(local.name, remote.name),
      order: mergeReg(local.order, remote.order),
      bin: mergeReg(local.bin, remote.bin),
      areas: mergeKeyed(local.areas, remote.areas, mergeArea),
    },
    mergeExtra(local.extra, remote.extra),
  );
}

/**
 * Two copies of one world record merged. Both are read from one path, so they are of one kind; should
 * they not be (a caller's mistake), `local` is given back as it is.
 */
export function mergeWorldRecord(local: WorldRecord, remote: WorldRecord): WorldRecord {
  if (local.kind === 'placing' && remote.kind === 'placing') return { kind: 'placing', value: mergePlacing(local.value, remote.value) };
  if (local.kind === 'board' && remote.kind === 'board') return { kind: 'board', value: mergeBoardFile(local.value, remote.value) };
  return local;
}
