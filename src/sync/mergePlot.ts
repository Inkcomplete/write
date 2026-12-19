// Two copies of one record of the storyline board (src/plot/records.ts), merged field by field.
// A record is never sent to the Conflicts screen: what clashed is said in a sentence for "Needs
// your attention" (`clashes`), and nothing written is thrown away (spec, Storage and sync):
// - a name changed on both devices keeps the later one, and says so;
// - a happening's title or text changed on both devices keeps both, or the longer when one holds
//   the other (src/plot/textReg.ts), and says so;
// - every other field is a register: the later wins (src/world/registers.ts);
// - an item removed on one device and changed on the other comes back (src/plot/model.ts
//   isRemoved), and says so; removed on both stays removed, silently (mergeBin); a renumbering of
//   an order alone is not a change.
// Whichever device merges, in whichever order, the record ends up the same.
import { mergeReg, regTime } from '../world/registers';
import { isRemoved, stampsOf } from '../plot/model';
import { mergeText, type TextClash } from '../plot/textReg';
import type { ColumnRec, HappeningRec, PlotRecord, Reg, Removal, StorylineRec } from '../plot/types';

/** The latest time anything of the record was set. */
function latest(r: PlotRecord): number {
  return Math.max(...[...Object.values(stampsOf(r)), r.value.bin.at].map((at) => (regTime(at) === null ? -Infinity : Date.parse(at))));
}

/**
 * Keys this version does not know, from both sides; a key on both comes from the copy changed later
 * (on a tie, the value that spells greater, so either order gives the same); undefined when none.
 */
function mergeExtra(local: PlotRecord, remote: PlotRecord): Record<string, unknown> | undefined {
  const [l, r] = [local.value.extra ?? {}, remote.value.extra ?? {}];
  const [tl, tr] = [latest(local), latest(remote)];
  const out: Record<string, unknown> = {};
  for (const k of [...new Set([...Object.keys(l), ...Object.keys(r)])].sort()) {
    if (!Object.hasOwn(r, k)) out[k] = l[k];
    else if (!Object.hasOwn(l, k)) out[k] = r[k];
    else if (tl !== tr) out[k] = tl > tr ? l[k] : r[k];
    else out[k] = JSON.stringify(l[k]) >= JSON.stringify(r[k]) ? l[k] : r[k];
  }
  return Object.keys(out).length ? out : undefined;
}

function withExtra<T extends { extra?: Record<string, unknown> }>(rec: T, extra: Record<string, unknown> | undefined): T {
  const { extra: _dropped, ...rest } = rec;
  return (extra ? { ...rest, extra } : rest) as T;
}

function mergeKeyed<T>(local: Record<string, Reg<T>>, remote: Record<string, Reg<T>>): Record<string, Reg<T>> {
  const keys = [...new Set([...Object.keys(local), ...Object.keys(remote)])].sort();
  return Object.fromEntries(
    keys.map((k) => {
      const [l, r] = [Object.hasOwn(local, k) ? local[k] : undefined, Object.hasOwn(remote, k) ? remote[k] : undefined];
      return [k, l && r ? mergeReg(l, r) : (l ?? r)!];
    }),
  );
}

/**
 * Two removals. Removed on both devices: one removal that saw what either saw (the later time of
 * each register), so an edit one remover made before removing does not bring it back. Otherwise
 * the later register, as any other.
 */
function mergeBin(a: Reg<Removal>, b: Reg<Removal>): Reg<Removal> {
  if (!a.v.gone || !b.v.gone) return mergeReg(a, b);
  const later = mergeReg(a, b);
  const seen: Record<string, string> = {};
  for (const k of [...new Set([...Object.keys(a.v.seen), ...Object.keys(b.v.seen)])].sort()) {
    const [x, y] = [a.v.seen[k], b.v.seen[k]];
    seen[k] = x === undefined ? y! : y === undefined ? x : mergeReg({ v: 0, at: x }, { v: 0, at: y }).at;
  }
  return { v: { gone: true, seen }, at: later.at };
}

const WHAT = { column: 'Column', storyline: 'Storyline', happening: 'The happening' } as const;
const nameOf = (r: PlotRecord): string => (r.kind === 'happening' ? r.value.title.v : r.value.name.v);

/** The sentence for a name changed on both devices, or none. */
function renamed(kind: 'column' | 'storyline', clash: TextClash, kept: string, a: string, b: string): string[] {
  if (clash !== 'later') return [];
  const other = kept === a ? b : a;
  return [`A ${kind} was renamed on both devices, as “${kept}” and as “${other}”. It keeps “${kept}”.`];
}

/**
 * `local` (this device's copy) merged with `remote` (the storage's), with a sentence for each thing
 * that clashed. Both are read from one path, so they are of one kind and one id; should they not be
 * (a caller's mistake), `local` is given back as it is. Neither argument is changed.
 */
export function mergePlotRecord(local: PlotRecord, remote: PlotRecord): { merged: PlotRecord; clashes: string[] } {
  if (local.kind !== remote.kind || local.value.id !== remote.value.id) return { merged: local, clashes: [] };
  const clashes: string[] = [];
  let merged: PlotRecord;
  if (local.kind === 'column') {
    const [l, r] = [local.value, remote.value as ColumnRec];
    const name = mergeText(l.name, r.name, null);
    clashes.push(...renamed('column', name.clash, name.reg.v, l.name.v, r.name.v));
    merged = { kind: 'column', value: withExtra<ColumnRec>({ id: l.id, name: name.reg, order: mergeReg(l.order, r.order), bin: mergeBin(l.bin, r.bin) }, mergeExtra(local, remote)) };
  } else if (local.kind === 'storyline') {
    const [l, r] = [local.value, remote.value as StorylineRec];
    const name = mergeText(l.name, r.name, null);
    clashes.push(...renamed('storyline', name.clash, name.reg.v, l.name.v, r.name.v));
    merged = {
      kind: 'storyline',
      value: withExtra<StorylineRec>(
        { id: l.id, name: name.reg, colour: mergeReg(l.colour, r.colour), order: mergeReg(l.order, r.order), bin: mergeBin(l.bin, r.bin) },
        mergeExtra(local, remote),
      ),
    };
  } else {
    const [l, r] = [local.value, remote.value as HappeningRec];
    const title = mergeText(l.title, r.title, ' / ');
    const text = mergeText(l.text, r.text, '\n\n');
    const value = withExtra<HappeningRec>(
      {
        id: l.id,
        title: title.reg,
        text: text.reg,
        cell: mergeReg(l.cell, r.cell),
        on: mergeKeyed(l.on, r.on),
        home: mergeReg(l.home, r.home),
        scene: mergeReg(l.scene, r.scene),
        into: mergeReg(l.into, r.into),
        bin: mergeBin(l.bin, r.bin),
      },
      mergeExtra(local, remote),
    );
    const kinds = [title.clash, text.clash];
    if (kinds.includes('both')) clashes.push(`The happening “${value.title.v}” was changed on both devices. It now holds both versions.`);
    else if (kinds.includes('longer')) clashes.push(`The happening “${value.title.v}” was changed on both devices. The longer version is kept.`);
    merged = { kind: 'happening', value };
  }
  // Removed on one side, and the other side's change brings it back.
  if (merged.value.bin.v.gone && !isRemoved(merged)) {
    const what = `${WHAT[merged.kind]} “${nameOf(merged)}”`;
    if (isRemoved(local)) clashes.push(`${what} was removed on this device but changed on the other, so it was kept.`);
    else if (isRemoved(remote)) clashes.push(`${what} was removed on the other device but changed on this one, so it was kept.`);
  }
  return { merged, clashes };
}
