import type { BinderNode, Label, Manifest, PlotLine } from '../project/types';
import { findNode, insertNode, removeNode, sceneIds } from '../project/binder';
import { beatsOf, splitCellKey, STARTER_LABELS } from '../project/manifest';
import { DETAIL_KEYS, detailsRecord, type DetailKey } from '../project/details';
import { goalsRecord } from '../goals/goals';
import { isDay } from '../goals/days';

type Folder = Extract<BinderNode, { type: 'folder' }>;
/** Per side, whether its folders' marks are unknown to it (see mergeManifest). */
type MarksUnknown = { local: boolean; remote: boolean };
/** Labels kept although one side deleted them, with the side that deleted them. */
type Revived = Map<string, 'local' | 'remote'>;

/** Said when a plot grid note typed on one device belongs to a scene that went to the trash. */
export const TRASHED_NOTE = 'A note on the plot grid belongs to a scene that is now in the trash. The note is kept with the scene.';

export interface MergeOptions {
  /**
   * Where a scene's file is on either device: in the manuscript, only in the trash, or nowhere.
   * Used only in sentences: for a note that belongs to a scene left only in the trash, even if the
   * binder still has it, and for a scene moved on one device and trashed on the other, which the
   * binder keeps but which is in the trash. Notes are never dropped: those of a scene in no binder
   * and no file are kept.
   */
  sceneFile?: (sceneId: string) => 'manuscript' | 'trash' | null;
  /**
   * Whether picture `pictureId`'s file is in images/ on either device (preflight F17): an entry of
   * the picture list removed on one side is kept while it is. Without it, a removal lands.
   */
  pictureFile?: (pictureId: string) => boolean;
}

/** Said when the two devices chose different covers (step 7). */
export const COVER_CLASH = 'The cover differs on the other device. This device’s cover is kept.';

/** A detail as the clash sentences name it (step 9, preflight section F). */
const DETAIL_NAMES: Record<DetailKey, string> = {
  subtitle: 'subtitle',
  author: 'author',
  language: 'language',
  copyright: 'copyright notice',
  dedication: 'dedication',
  aboutAuthor: '“About the author” text',
  aboutHeading: '“About the author” heading',
  publisher: 'publisher',
  isbn: 'ISBN',
};

/** A goal as its clash sentence names it (step 10, preflight section F). `dailySince` has none: it follows the daily goal. */
const GOAL_NAMES = { target: 'target', deadline: 'deadline', daily: 'daily goal' } as const;

/**
 * Three-way merge of a book's manifest (project.json). Pure: inputs are never mutated.
 * `base` is the last version both devices agreed on (null when unknown).
 * Local wins every real disagreement, except that a plot grid note changed on both devices keeps
 * both texts; each one is reported to the writer in `clashes`. Keys this version does not know
 * (written by a newer version) are kept.
 */
export function mergeManifest(
  base: Manifest | null,
  local: Manifest,
  remote: Manifest,
  options: MergeOptions = {},
): { merged: Manifest; clashes: string[] } {
  const clashes: string[] = [];
  const hasBase = base !== null;

  if (local.formatVersion !== remote.formatVersion)
    clashes.push('The other device saved this book in a different format. This device’s copy is kept.');
  if (local.id !== remote.id)
    clashes.push('The other device’s copy does not look like the same book. This device’s copy is kept.');
  if (local.kind !== remote.kind)
    clashes.push(`This device has the book as a ${local.kind}, the other device as a ${remote.kind}. It stays a ${local.kind}.`);

  const title = merge3(hasBase, base?.title, local.title, remote.title);
  if (title.clash) clashes.push(`The book’s title was changed on both devices. It keeps this device’s title, “${local.title}”.`);
  const author = merge3(hasBase, base?.author, local.author, remote.author);
  if (author.clash) {
    // merge3 keeps the other device's value only when this device removed it.
    clashes.push(local.author === undefined
      ? 'The author’s name was removed on this device and changed on the other. The other device’s is kept.'
      : 'The author’s name differs on the other device. This device’s is kept.');
  }
  const beat = merge3(hasBase, base?.beatTemplate, local.beatTemplate, remote.beatTemplate);
  if (beat.clash) clashes.push('The beat template was changed on both devices. It keeps this device’s choice.');

  // This version writes the labels key before the first mark on a chapter or section, and never
  // removes it. A side without it while the other has it was rebuilt by an older version of the app
  // (which drops the key and keeps its own copy of each folder), or never had a folder mark: either
  // way its folders' marks say nothing.
  const marksUnknown: MarksUnknown = {
    local: local.labels === undefined && remote.labels !== undefined,
    remote: remote.labels === undefined && local.labels !== undefined,
  };
  const labels = mergeLabels(base, local, remote, marksUnknown, clashes);
  const { sceneFile } = options;
  const inTrash = (sceneId: string) => sceneFile?.(sceneId) === 'trash';
  const binder = mergeBinder(base?.binder ?? null, local.binder, remote.binder, clashes, labels, marksUnknown, inTrash);
  const { plotLines, revived } = mergePlotLines(base, local, remote, clashes);
  const cells = mergeCells(base, local, remote, revived, clashes);
  const beats = mergeBeats(base, local, remote, clashes);
  const pictures = mergePictures(base, local, remote, options.pictureFile ?? (() => false));
  const cover = merge3(hasBase, jsonOf(base, 'cover'), jsonOf(local, 'cover'), jsonOf(remote, 'cover'));
  if (cover.clash) clashes.push(COVER_CLASH);
  const details = mergeDetails(base, local, remote, clashes);
  const goals = mergeGoals(base, local, remote, clashes);

  const known: Record<string, unknown> = {
    formatVersion: local.formatVersion,
    id: local.id,
    title: title.value ?? local.title,
    kind: local.kind,
    binder,
    plotLines,
    cells,
    beatTemplate: beat.value ?? null,
  };
  // An optional key is written only once a book uses it (absent means empty).
  if (author.value !== undefined) known.author = author.value;
  if ('beats' in local || 'beats' in remote || Object.keys(beats).length) known.beats = beats;
  // Absent means the starters (F34): written only once a side has changed a label.
  if (labels.list !== undefined) known.labels = labels.list;
  // Written at the first picture and never removed after (F17).
  if (pictures !== undefined) known.pictures = pictures;
  // On a clash this device's cover is kept, even none.
  const coverJson = cover.clash ? jsonOf(local, 'cover') : cover.value;
  if (coverJson !== undefined) known.cover = JSON.parse(coverJson);
  // Absent in a book that never filled a detail in, and when the last one was removed.
  if (details !== undefined) known.details = details;
  // Absent in a book that never set a goal, and when the last one was removed.
  if (goals !== undefined) known.goals = goals;

  const merged = assemble(base, local, remote, known);
  if (base) noteNotesOfTrashedScenes(base, local, remote, merged, inTrash, clashes);
  // Several nodes taken out of one removed folder produce the same sentence; say it once.
  return { merged, clashes: [...new Set(clashes)] };
}

/**
 * A note added or changed on a device that still had its scene, for a scene the merge took out of
 * the binder (moved to the trash on the other device), or one left only in the trash, is kept but
 * no longer shown: say so.
 */
function noteNotesOfTrashedScenes(
  base: Manifest,
  local: Manifest,
  remote: Manifest,
  merged: Manifest,
  onlyInTrash: (sceneId: string) => boolean,
  clashes: string[],
): void {
  const [inBase, inMerged, inLocal, inRemote] = [base, merged, local, remote].map((m) => new Set(sceneIds(m.binder)));
  const changedWithScene = (side: Manifest, has: Set<string>, key: string, sceneId: string) =>
    has.has(sceneId) && own(side.cells, key) !== undefined && own(side.cells, key) !== own(base.cells, key);
  for (const key of Object.keys(merged.cells)) {
    const sceneId = splitCellKey(key)?.sceneId;
    if (sceneId === undefined || !inBase!.has(sceneId) || (inMerged!.has(sceneId) && !onlyInTrash(sceneId))) continue;
    if (changedWithScene(local, inLocal!, key, sceneId) || changedWithScene(remote, inRemote!, key, sceneId)) {
      clashes.push(TRASHED_NOTE);
      return;
    }
  }
}

/**
 * The merged manifest in local's key order, then remote's, then any other known key. A key this
 * version does not know (written by a newer version) merges three-way as a whole value: a change
 * on one side lands (a removal too); a change on both keeps local's, unless local removed it.
 */
function assemble(base: Manifest | null, local: Manifest, remote: Manifest, known: Record<string, unknown>): Manifest {
  const out: Record<string, unknown> = {};
  const record = (m: Manifest | null) => (m ?? {}) as unknown as Record<string, unknown>;
  const [b, l, r] = [record(base), record(local), record(remote)];
  /** The value as JSON text (the three-way rule compares by identity), or undefined when absent. */
  const json = (m: Record<string, unknown>, key: string) => (Object.hasOwn(m, key) ? JSON.stringify(m[key]) : undefined);
  for (const key of new Set([...Object.keys(l), ...Object.keys(r), ...Object.keys(known)])) {
    if (Object.hasOwn(known, key)) out[key] = known[key];
    else if (!KNOWN_KEYS.has(key)) {
      const res = merge3(base !== null, json(b, key), json(l, key), json(r, key));
      if (res.value !== undefined) out[key] = res.value === json(l, key) ? l[key] : r[key];
    }
  }
  return out as unknown as Manifest;
}

const KNOWN_KEYS = new Set([
  'formatVersion', 'id', 'title', 'kind', 'binder', 'plotLines', 'cells', 'beatTemplate', 'beats', 'labels', 'author', 'pictures', 'cover', 'details', 'goals',
]);

/** A key's value as JSON text (so the three-way rule can compare it), or undefined when absent. */
function jsonOf(m: Manifest | null, key: 'cover' | 'pictures' | 'details' | 'goals'): string | undefined {
  return m !== null && Object.hasOwn(m, key) ? JSON.stringify(m[key]) : undefined;
}

/**
 * A novel's details merge per key (step 9, preflight F14): a detail filled in, changed or removed on
 * one side lands; one changed on both keeps this device's, unless this device removed it, and is
 * said in `clashes`. A key inside `details` that this version does not know merges the same way as
 * one value, with no sentence (as an unknown key of the file does). Keys keep this device's order,
 * then the other device's new ones. Undefined when no detail is left: the key is then not written.
 * A screenplay has no details, and a value that is not an object cannot be read per key: there
 * `details` merges whole, as it did before this step and as an older build still does.
 */
function mergeDetails(base: Manifest | null, local: Manifest, remote: Manifest, clashes: string[]): unknown {
  const hasBase = base !== null;
  const [b, l, r] = [base ? detailsRecord(base) : undefined, detailsRecord(local), detailsRecord(remote)];
  const readable = (m: Manifest, d: Record<string, unknown> | undefined) => d !== undefined || !Object.hasOwn(m, 'details');
  if (local.kind !== 'novel' || !readable(local, l) || !readable(remote, r)) {
    const whole = merge3(hasBase, jsonOf(base, 'details'), jsonOf(local, 'details'), jsonOf(remote, 'details'));
    if (whole.value === undefined) return undefined;
    return whole.value === jsonOf(local, 'details') ? local.details : remote.details;
  }
  const json = (d: Record<string, unknown> | undefined, key: string) => (d && Object.hasOwn(d, key) ? JSON.stringify(d[key]) : undefined);
  const out: Record<string, unknown> = {};
  for (const key of new Set([...Object.keys(l ?? {}), ...Object.keys(r ?? {})])) {
    const res = merge3(hasBase, json(b, key), json(l, key), json(r, key));
    if (res.clash && (DETAIL_KEYS as readonly string[]).includes(key)) {
      const name = DETAIL_NAMES[key as DetailKey];
      // merge3 keeps the other device's value only when this device removed it.
      clashes.push(json(l, key) === undefined
        ? `The book’s ${name} was removed on this device and changed on the other. The other device’s is kept.`
        : `The book’s ${name} differs on the other device. This device’s is kept.`);
    }
    if (res.value !== undefined) out[key] = res.value === json(l, key) ? l![key] : r![key];
  }
  return Object.keys(out).length ? out : undefined;
}

/**
 * A book's goals merge per key (step 10, preflight F13), in a novel and a screenplay alike. A goal
 * set, changed or removed on one side lands. One changed on both keeps this device's, even when
 * this device removed it, so that the one sentence said for it is true. `dailySince` is never
 * spoken of: it follows the side whose daily goal was taken; when both sides hold the same daily
 * goal it merges three-way, and two different days (the debt cleared on both) give the later one,
 * on either device. A key inside `goals` that this version does not know merges as one value with
 * no sentence. Keys keep this device's order, then the other device's new ones. Undefined when no
 * key is left: `goals` is then not written. A value that is not an object cannot be read per key:
 * there `goals` merges whole, as it did before this step and as an older build still does.
 */
function mergeGoals(base: Manifest | null, local: Manifest, remote: Manifest, clashes: string[]): unknown {
  const hasBase = base !== null;
  const [b, l, r] = [base ? goalsRecord(base) : undefined, goalsRecord(local), goalsRecord(remote)];
  const readable = (m: Manifest, g: Record<string, unknown> | undefined) => g !== undefined || !Object.hasOwn(m, 'goals');
  if (!readable(local, l) || !readable(remote, r)) {
    const whole = merge3(hasBase, jsonOf(base, 'goals'), jsonOf(local, 'goals'), jsonOf(remote, 'goals'));
    if (whole.value === undefined) return undefined;
    return whole.value === jsonOf(local, 'goals') ? local.goals : remote.goals;
  }
  const json = (g: Record<string, unknown> | undefined, key: string) => (g && Object.hasOwn(g, key) ? JSON.stringify(g[key]) : undefined);
  const clashed = new Set<string>();
  /** The key as merged: its JSON text, or undefined when it is gone. */
  const mergeKey = (key: string): string | undefined => {
    const res = merge3(hasBase, json(b, key), json(l, key), json(r, key));
    if (!res.clash) return res.value;
    if (Object.hasOwn(GOAL_NAMES, key)) {
      clashed.add(key);
      return json(l, key);
    }
    return res.value;
  };
  const since = (daily: string | undefined): string | undefined => {
    const [jl, jr] = [json(l, 'dailySince'), json(r, 'dailySince')];
    if (json(l, 'daily') !== json(r, 'daily')) return daily === json(l, 'daily') ? jl : jr;
    const res = merge3(hasBase, json(b, 'dailySince'), jl, jr);
    if (!res.clash) return res.value;
    const [dl, dr] = [l?.dailySince, r?.dailySince];
    const days = typeof dl === 'string' && isDay(dl) && typeof dr === 'string' && isDay(dr);
    return days ? (dl >= dr ? jl : jr) : res.value;
  };
  const keys = new Set([...Object.keys(l ?? {}), ...Object.keys(r ?? {})]);
  const daily = keys.has('daily') ? mergeKey('daily') : undefined;
  const out: Record<string, unknown> = {};
  for (const key of keys) {
    const value = key === 'daily' ? daily : key === 'dailySince' ? since(daily) : mergeKey(key);
    if (value !== undefined) out[key] = JSON.parse(value);
  }
  // One sentence a goal, always in the same order.
  for (const [key, name] of Object.entries(GOAL_NAMES))
    if (clashed.has(key)) clashes.push(`The book’s ${name} was changed on both devices. It keeps this device’s ${name}.`);
  return Object.keys(out).length ? out : undefined;
}

/**
 * The picture list merges per id (preflight F17): an entry added on either side lands; one removed
 * on one side goes, unless its file is still in images/ on either side (`hasFile`); each field
 * merges three-way and this device's wins a clash, with no sentence (a description is the writer's
 * label, both versions are still in use); an entry added on both sides with no start in common
 * takes the other side's description or size where this side's is empty or zero. A side whose list is absent or not a list has the base's
 * (with no base, the other side's), as for labels. Undefined when neither side has a list: the key
 * then stays as this device has it (absent, or a value this version cannot read).
 */
function mergePictures(base: Manifest | null, local: Manifest, remote: Manifest, hasFile: (id: string) => boolean): unknown {
  const listOf = (m: Manifest | null): unknown[] | undefined => (m && Array.isArray(m.pictures) ? m.pictures : undefined);
  if (listOf(local) === undefined && listOf(remote) === undefined) return local.pictures;
  const known = (m: Manifest, other: Manifest) => listOf(m) ?? (base ? (listOf(base) ?? []) : (listOf(other) ?? []));
  type Entry = Record<string, unknown> & { id: string };
  const byId = (list: unknown[]) =>
    new Map(
      list.flatMap((v) => {
        const e = v as Entry | null;
        return e && typeof e === 'object' && !Array.isArray(e) && typeof e.id === 'string' ? [[e.id, e] as const] : [];
      }),
    );
  const [l, r] = [known(local, remote), known(remote, local)];
  const [B, L, R] = [byId(listOf(base) ?? []), byId(l), byId(r)];
  const kept = new Map<string, Entry>();
  for (const id of new Set([...L.keys(), ...R.keys()])) {
    const [be, le, re] = [B.get(id), L.get(id), R.get(id)];
    if (le && re) {
      const out: Entry = { ...re, ...le };
      for (const key of new Set([...Object.keys(le), ...Object.keys(re)])) {
        const json = (e: Entry | undefined) => (e && Object.hasOwn(e, key) ? JSON.stringify(e[key]) : undefined);
        // Added on both sides with no start in common: one of the two was made from the file alone
        // by the sync engine's mending (no description, sizes unknown). What it does not know
        // gives way to the other side's value.
        const unknown = (e: Entry) => (key === 'description' ? e[key] === '' : (key === 'width' || key === 'height') && e[key] === 0);
        const res = !be && unknown(le) && !unknown(re) ? { value: json(re) } : merge3(be !== undefined, json(be), json(le), json(re));
        if (res.value === undefined) delete out[key];
        else out[key] = JSON.parse(res.value);
      }
      kept.set(id, out);
    } else if (!be || hasFile(id)) {
      kept.set(id, (le ?? re)!);
    }
  }
  const ids = (list: unknown[]) => [...byId(list).keys()].filter((id) => kept.has(id));
  return mergeOrder(ids(l), ids(r), new Set(B.keys())).map((id) => kept.get(id)!);
}

/** `undefined` means absent. On a real disagreement local wins, unless local removed what remote changed. */
function merge3<T>(hasBase: boolean, b: T | undefined, l: T | undefined, r: T | undefined): { value: T | undefined; clash: boolean } {
  if (l === r) return { value: l, clash: false };
  if (!hasBase) {
    if (l === undefined) return { value: r, clash: false };
    if (r === undefined) return { value: l, clash: false };
    return { value: l, clash: true };
  }
  if (l === b) return { value: r, clash: false };
  if (r === b) return { value: l, clash: false };
  return { value: l === undefined ? r : l, clash: true };
}

/** Plot line ids with a cell that `side` added or changed since `base` (a cleared cell does not count). */
function linesWithChangedCells(base: Manifest | null, side: Manifest): Set<string> {
  const out = new Set<string>();
  for (const [key, text] of Object.entries(side.cells)) {
    const line = splitCellKey(key)?.plotLineId ?? null;
    if (line !== null && (base === null || own(base.cells, key) !== text)) out.add(line);
  }
  return out;
}

/**
 * Two orders of plot line ids as one: `primary` as it is, then each id only `secondary` has,
 * placed after the id it follows there (or first, if it leads). Lines added in the same place on
 * both sides are ordered by id, so the result does not depend on which side is primary.
 */
function mergeOrder(primary: string[], secondary: string[], base: Set<string>): string[] {
  const out = [...primary];
  const inSecondary = new Set(secondary);
  secondary.forEach((id, i) => {
    if (out.includes(id)) return;
    let at = 0;
    for (let j = i - 1; j >= 0; j--) {
      const before = out.indexOf(secondary[j]!);
      if (before >= 0) {
        at = before + 1;
        break;
      }
    }
    while (at < out.length && !inSecondary.has(out[at]!) && !base.has(out[at]!) && out[at]! < id) at++;
    out.splice(at, 0, id);
  });
  return out;
}

/**
 * Plot lines merge per id (titles with the three-way rule). The order is local's, unless only
 * remote reordered the lines both kept. A line removed on one side while the other side renamed it,
 * or added or changed one of its notes, is kept (`revived`), so no note is left without its line.
 */
function mergePlotLines(
  base: Manifest | null,
  local: Manifest,
  remote: Manifest,
  clashes: string[],
): { plotLines: PlotLine[]; revived: Map<string, 'local' | 'remote'> } {
  const titles = (m: Manifest | null) => new Map((m?.plotLines ?? []).map((p) => [p.id, p.title]));
  const [b, l, r] = [titles(base), titles(local), titles(remote)];
  const ids = (m: Manifest) => m.plotLines.map((p) => p.id);
  const shared = (m: Manifest) => ids(m).filter((id) => b.has(id) && l.has(id) && r.has(id)).join();
  const reordered = (m: Manifest) => base !== null && shared(m) !== shared(base);
  const changedCells = { local: linesWithChangedCells(base, local), remote: linesWithChangedCells(base, remote) };
  /** Lines kept although one side removed them, with the side that removed them. */
  const revived = new Map<string, 'local' | 'remote'>();
  const kept = new Map<string, string>();
  for (const id of new Set([...ids(local), ...ids(remote)])) {
    const res = merge3(base !== null, b.get(id), l.get(id), r.get(id));
    const name = b.get(id) ?? l.get(id) ?? r.get(id);
    if (res.clash) {
      if (l.get(id) === undefined) clashes.push(`Plot line “${name}” was removed on this device but renamed on the other, so it was kept.`);
      else if (r.get(id) === undefined) clashes.push(`Plot line “${name}” was removed on the other device but renamed on this one, so it was kept.`);
      else clashes.push(`Plot line “${name}” was renamed on both devices. It keeps this device’s name, “${l.get(id)}”.`);
    }
    let title = res.value;
    if (title === undefined && !l.has(id) && changedCells.remote.has(id)) {
      title = r.get(id);
      clashes.push(`Plot line “${name}” was removed on this device but a note in it was changed on the other, so it was kept.`);
    } else if (title === undefined && !r.has(id) && changedCells.local.has(id)) {
      title = l.get(id);
      clashes.push(`Plot line “${name}” was removed on the other device but a note in it was changed on this one, so it was kept.`);
    }
    // A line kept although one side removed it is kept whole.
    if (title !== undefined && b.has(id) && !l.has(id)) revived.set(id, 'local');
    else if (title !== undefined && b.has(id) && !r.has(id)) revived.set(id, 'remote');
    if (title !== undefined) kept.set(id, title);
  }

  // Order only the lines kept: a line one side removed is no landmark for the other side's additions.
  const keptIds = (m: Manifest) => ids(m).filter((id) => kept.has(id));
  const baseIds = new Set(b.keys());
  const order =
    reordered(local) || !reordered(remote)
      ? mergeOrder(keptIds(local), keptIds(remote), baseIds)
      : mergeOrder(keptIds(remote), keptIds(local), baseIds);
  const out: PlotLine[] = order.map((id) => ({ id, title: kept.get(id)! }));
  return { plotLines: out, revived };
}

/**
 * Cells merge per key with the three-way rule. A note changed on both devices keeps both texts:
 * the one that holds the other, else this device's, a blank line, then the other's. The notes of
 * a revived plot line that its remover deleted come back as the other side has them.
 */
function mergeCells(
  base: Manifest | null,
  local: Manifest,
  remote: Manifest,
  revived: Map<string, 'local' | 'remote'>,
  clashes: string[],
): Record<string, string> {
  const keys = [...new Set([...Object.keys(local.cells), ...Object.keys(remote.cells)])];
  const out: Record<string, string> = {};
  for (const key of keys) {
    const b = base ? own(base.cells, key) : undefined;
    const line = splitCellKey(key)?.plotLineId;
    const remover = line === undefined ? undefined : revived.get(line);
    let l = own(local.cells, key);
    let r = own(remote.cells, key);
    if (remover === 'local' && l === undefined) l = b;
    if (remover === 'remote' && r === undefined) r = b;
    const res = merge3(base !== null, b, l, r);
    let value = res.value;
    if (res.clash) {
      if (l === undefined) clashes.push('A note on the plot grid was removed on this device but changed on the other, so it was kept.');
      else if (r === undefined) clashes.push('A note on the plot grid was removed on the other device but changed on this one, so it was kept.');
      else {
        const longer = l.includes(r) ? l : r.includes(l) ? r : null;
        value = longer ?? `${l}\n\n${r}`;
        clashes.push(
          longer === null
            ? 'A note on the plot grid was changed on both devices. It now holds both versions.'
            : 'A note on the plot grid was changed on both devices. The longer version is kept.',
        );
      }
    }
    if (value !== undefined) out[key] = value;
  }
  return out;
}

/**
 * Beats merge per scene id with the three-way rule; on a real clash this device's choice is kept.
 * A side with no `beats` key has the base's beats: either the book never had one, or an older
 * version of the app dropped the key while merging (this version never removes it once written, so
 * clearing every beat leaves an empty map). With no base such a side has the other side's beats.
 */
function mergeBeats(base: Manifest | null, local: Manifest, remote: Manifest, clashes: string[]): Record<string, string> {
  const b = base ? beatsOf(base) : {};
  const beatsAsKnown = (m: Manifest, other: Manifest) => (m.beats !== undefined ? m.beats : base ? b : beatsOf(other));
  const [l, r] = [beatsAsKnown(local, remote), beatsAsKnown(remote, local)];
  const out: Record<string, string> = {};
  for (const sceneId of new Set([...Object.keys(l), ...Object.keys(r)])) {
    const lv = own(l, sceneId);
    const rv = own(r, sceneId);
    const res = merge3(base !== null, own(b, sceneId), lv, rv);
    if (res.clash) {
      if (lv === undefined) clashes.push('A scene’s beat was cleared on this device but changed on the other, so it was kept.');
      else if (rv === undefined) clashes.push('A scene’s beat was cleared on the other device but changed on this one, so it was kept.');
      else clashes.push('A scene’s beat was changed on both devices. This device’s choice is kept.');
    }
    if (res.value !== undefined) out[sceneId] = res.value;
  }
  return out;
}

// ---- labels ----

interface LabelMerge {
  /** The merged list, or undefined when neither side has the key (the book still shows the starters). */
  list: Label[] | undefined;
  revived: Revived;
  /** A label's name as merged, for sentences; undefined for an id no side knows. */
  nameOf(id: string): string | undefined;
}

const folderIndex = (tree: BinderNode[] | null | undefined): Map<string, Folder> => {
  const out = new Map<string, Folder>();
  const walk = (nodes: BinderNode[]) => {
    for (const n of nodes) {
      if (n.type !== 'folder') continue;
      if (!out.has(n.id)) out.set(n.id, n);
      walk(n.children);
    }
  };
  walk(tree ?? []);
  return out;
};

/** Label ids `side` put on a folder, or whose note on a folder it changed, since `base`. */
function labelsUsed(base: Manifest | null, side: Manifest): Set<string> {
  const before = folderIndex(base?.binder);
  const out = new Set<string>();
  for (const [id, folder] of folderIndex(side.binder)) {
    const b = before.get(id);
    for (const label of folder.labels ?? []) if (!b?.labels?.includes(label)) out.add(label);
    for (const [label, note] of Object.entries(folder.labelNotes ?? {})) if (b?.labelNotes?.[label] !== note) out.add(label);
  }
  return out;
}

/**
 * The label list merges per id, title and colour each with the three-way rule, so a rename here and
 * a new colour there both land. A side with no `labels` key has the base's list: either the book
 * never changed a label (the starters), or an older version of the app dropped the key while
 * merging (it never removes a label, so this counts as no change). With no base such a side has the
 * other side's list, so starters deleted there are not brought back. A label deleted on one side and
 * renamed, recoloured, put on a chapter or given a note on the other is kept (`revived`).
 */
function mergeLabels(base: Manifest | null, local: Manifest, remote: Manifest, marksUnknown: MarksUnknown, clashes: string[]): LabelMerge {
  const baseList: readonly unknown[] = base ? (base.labels ?? STARTER_LABELS) : [];
  // With no base, a side without the key has no say: a list on the other side (even an empty one) is the truth.
  const listOf = (m: Manifest, other: Manifest): readonly unknown[] =>
    m.labels ?? base?.labels ?? (base === null ? other.labels : undefined) ?? STARTER_LABELS;
  const byId = (list: readonly unknown[]) =>
    new Map(
      list.flatMap((v) => {
        const l = v as Label | null;
        return l && typeof l === 'object' && typeof l.id === 'string' ? [[l.id, l] as const] : [];
      }),
    );
  const [b, l, r] = [byId(baseList), byId(listOf(local, remote)), byId(listOf(remote, local))];
  const hasBase = base !== null;
  // Marks on a side that does not know them (stale copies kept by an older version) use no label.
  const usedOn = (side: 'local' | 'remote', m: Manifest) => (marksUnknown[side] ? new Set<string>() : labelsUsed(base, m));
  const used = { local: usedOn('local', local), remote: usedOn('remote', remote) };
  const revived: Revived = new Map();
  const kept = new Map<string, Label>();
  for (const id of new Set([...l.keys(), ...r.keys()])) {
    const [bl, ll, rl] = [b.get(id), l.get(id), r.get(id)];
    const name = (bl ?? rl ?? ll)!.title;
    if (ll && rl) {
      const title = merge3(hasBase, bl?.title, ll.title, rl.title);
      const colour = merge3(hasBase, bl?.colour, ll.colour, rl.colour);
      if (title.clash) clashes.push(`The label “${name}” was renamed on both devices. It keeps this device’s name, “${ll.title}”.`);
      if (colour.clash) clashes.push(`The label “${title.value ?? ll.title}” was given a different colour on each device. It keeps this device’s colour.`);
      kept.set(id, { ...ll, title: title.value ?? ll.title, colour: colour.value ?? ll.colour });
      continue;
    }
    const [side, other, item] = ll ? (['local', 'remote', ll] as const) : (['remote', 'local', rl!] as const);
    if (!bl) {
      kept.set(id, item); // added on one side
      continue;
    }
    const changed = item.title !== bl.title || item.colour !== bl.colour || used[side].has(id);
    if (!changed) continue; // deleted on the other side, left alone here
    revived.set(id, other);
    kept.set(id, item);
    clashes.push(
      other === 'local'
        ? `The label “${name}” was deleted on this device but changed or used on the other, so it was kept.`
        : `The label “${name}” was deleted on the other device but changed or used on this one, so it was kept.`,
    );
  }
  const ids = (list: readonly unknown[]) => [...byId(list).keys()].filter((id) => kept.has(id));
  const order = mergeOrder(ids(listOf(local, remote)), ids(listOf(remote, local)), new Set(b.keys()));
  const list = local.labels !== undefined || remote.labels !== undefined ? order.map((id) => kept.get(id)!) : undefined;
  return { list, revived, nameOf: (id) => (kept.get(id) ?? b.get(id) ?? l.get(id) ?? r.get(id))?.title };
}

/** A folder's marks, compared to tell whether a side changed them. */
const marksOf = (f: Folder | undefined) => JSON.stringify([f?.labels ?? [], f?.done === true, f?.labelNotes ?? {}]);

/**
 * A folder's labels, complete mark and label notes, merged three-way against the base copy of the
 * folder. Labels merge one by one (with no base, both sides' are joined). A note changed on both
 * keeps both versions. A label revived by the list merge comes back where its deleting side took
 * it off. The complete mark only clashes without a base: this device's is kept.
 */
function mergeFolderMarks(
  b: Folder | undefined,
  hasBase: boolean,
  l: Folder,
  r: Folder,
  labels: LabelMerge,
  name: string,
  clashes: string[],
): Pick<Folder, 'labels' | 'done' | 'labelNotes'> {
  const as = (has: boolean) => (has ? true : undefined);
  const [bl, ll, rl] = [b?.labels ?? [], l.labels ?? [], r.labels ?? []];
  const restored = (side: 'local' | 'remote', id: string, has: boolean, inBase: boolean) =>
    has || (labels.revived.get(id) === side && inBase);
  const merged = [...ll, ...rl.filter((id) => !ll.includes(id))].filter((id) => {
    const inB = bl.includes(id);
    return merge3(hasBase, as(inB), as(restored('local', id, ll.includes(id), inB)), as(restored('remote', id, rl.includes(id), inB))).value === true;
  });

  const done = merge3(hasBase, b?.done === true, l.done === true, r.done === true);
  if (done.clash) {
    // Only with no base (two booleans cannot both differ from one). The labels are joined, not kept from one side.
    clashes.push(`${name} was marked complete on one device and not on the other. It stays ${done.value ? 'complete' : 'not complete'}, as on this device.`);
  }

  const [bn, ln, rn] = [b?.labelNotes ?? {}, l.labelNotes ?? {}, r.labelNotes ?? {}];
  const notes: Record<string, string> = {};
  for (const id of new Set([...Object.keys(ln), ...Object.keys(rn)])) {
    const before = own(bn, id);
    let mine = own(ln, id);
    let theirs = own(rn, id);
    if (labels.revived.get(id) === 'local' && mine === undefined) mine = before;
    if (labels.revived.get(id) === 'remote' && theirs === undefined) theirs = before;
    const res = merge3(hasBase, before, mine, theirs);
    let value = res.value;
    const label = labels.nameOf(id);
    const what = label === undefined ? `The note for a label on ${name}` : `The note for the label “${label}” on ${name}`;
    if (res.clash && (mine === undefined || theirs === undefined)) {
      clashes.push(`${what} was removed on one device but changed on the other, so it was kept.`);
    } else if (res.clash) {
      const longer = mine!.includes(theirs!) ? mine! : theirs!.includes(mine!) ? theirs! : null;
      value = longer ?? `${mine} / ${theirs}`;
      clashes.push(`${what} was changed on both devices. ${longer === null ? 'It now holds both versions.' : 'The longer version is kept.'}`);
    }
    if (value !== undefined) notes[id] = value;
  }
  return {
    ...(merged.length ? { labels: merged } : {}),
    ...(done.value ? { done: true } : {}),
    ...(Object.keys(notes).length ? { labelNotes: notes } : {}),
  };
}

function own(record: Record<string, string>, key: string): string | undefined {
  return Object.prototype.hasOwnProperty.call(record, key) ? record[key] : undefined;
}

// ---- binder ----

interface Entry {
  node: BinderNode;
  parent: string | null;
  /** Ids of the node and its siblings, in order. */
  siblings: string[];
}

function index(tree: BinderNode[]): Map<string, Entry> {
  const map = new Map<string, Entry>();
  const walk = (nodes: BinderNode[], parent: string | null) => {
    const siblings = nodes.map((n) => n.id);
    for (const node of nodes) {
      if (!map.has(node.id)) map.set(node.id, { node, parent, siblings });
      if (node.type === 'folder') walk(node.children, node.id);
    }
  };
  walk(tree, null);
  return map;
}

/** The shape of a binder: ids and nesting only, without names. */
function layout(tree: BinderNode[]): unknown[] {
  return tree.map((n) => (n.type === 'folder' ? [n.id, layout(n.children)] : n.id));
}

function preOrder(tree: BinderNode[]): BinderNode[] {
  return tree.flatMap((n) => (n.type === 'folder' ? [n, ...preOrder(n.children)] : [n]));
}

function mergeBinder(
  baseTree: BinderNode[] | null,
  localTree: BinderNode[],
  remoteTree: BinderNode[],
  clashes: string[],
  labels: LabelMerge,
  marksUnknown: MarksUnknown,
  inTrash: (sceneId: string) => boolean,
): BinderNode[] {
  const B = index(baseTree ?? []);
  const L = index(localTree);
  const R = index(remoteTree);
  const hasBase = baseTree !== null;
  // A position is a parent plus which landmark siblings come before the node. Landmarks are nodes
  // under the same parent in every tree compared, so additions, removals and moves elsewhere do
  // not count as moving this node; changing its order against any landmark does.
  const sameParent = (maps: Map<string, Entry>[]) =>
    new Set([...B.keys()].filter((id) => maps.every((m) => m.has(id) && m.get(id)!.parent === B.get(id)!.parent)));
  const landmarks = new Map([
    [L, sameParent([L])],
    [R, sameParent([R])],
  ]);
  const stable = sameParent([L, R]);

  const position = (map: Map<string, Entry>, id: string, marks: Set<string>): string => {
    const e = map.get(id)!;
    const before = e.siblings.slice(0, e.siblings.indexOf(id)).filter((s) => marks.has(s));
    return JSON.stringify([e.parent, before.sort()]);
  };
  const moved = (side: Map<string, Entry>, id: string) =>
    B.has(id) && position(side, id, landmarks.get(side)!) !== position(B, id, landmarks.get(side)!);
  const samePlace = (id: string) => position(L, id, stable) === position(R, id, stable);
  const renamed = (side: Map<string, Entry>, id: string) => {
    const s = side.get(id)?.node;
    const b = B.get(id)?.node;
    return (
      !!s &&
      !!b &&
      s.type === 'folder' &&
      (b.type !== 'folder' || s.title !== b.title || s.level !== b.level || (!marksUnknown[sideOf(side)] && marksOf(s) !== marksOf(b)))
    );
  };
  const sideOf = (side: Map<string, Entry>) => (side === L ? 'local' : 'remote');
  const touched = (side: Map<string, Entry>, id: string) => moved(side, id) || renamed(side, id);

  const keep = (id: string): boolean => {
    const inL = L.has(id);
    const inR = R.has(id);
    if (inL && inR) return true;
    if (!inL && !inR) return false;
    if (!hasBase || !B.has(id)) return true;
    return inL ? touched(L, id) : touched(R, id);
  };

  // Prefer how things were before either change: that is what both devices last showed.
  const entry = (id: string) => (B.get(id) ?? L.get(id) ?? R.get(id))!;
  /** ` in “Folder”` for a scene's folder, or nothing at the top level. */
  const where = (sceneId: string): string => {
    const { parent } = entry(sceneId);
    const folder = parent === null ? null : entry(parent).node;
    return folder?.type === 'folder' ? ` in “${folder.title}”` : '';
  };
  /** How the writer knows the node: a folder by its title, a scene by its folder. */
  const describe = (id: string): string => {
    const { node } = entry(id);
    return node.type === 'folder' ? `“${node.title}”` : `A scene${where(id)}`;
  };
  /** Scenes moved on both devices, counted per folder phrase, so several become one plural sentence. */
  const scenesMovedOnBoth = new Map<string, number>();

  // 1. Start from local: drop what remote removed and local left alone. A dropped
  //    folder's surviving contents take the folder's place.
  const fromLocal = (nodes: BinderNode[]): BinderNode[] =>
    nodes.flatMap((n): BinderNode[] => {
      if (keep(n.id)) {
        if (hasBase && B.has(n.id) && !R.has(n.id))
          clashes.push(
            n.type === 'scene' && inTrash(n.id)
              ? `${describe(n.id)} was moved on this device but moved to the trash on the other device. It is now in the book’s trash.`
              : `${describe(n.id)} was removed on the other device but changed on this one, so it was kept.`,
          );
        if (n.type !== 'folder') return [n];
        return [{ ...folderAttributes(n.id), children: fromLocal(n.children) }];
      }
      if (n.type !== 'folder') return [];
      const kids = fromLocal(n.children);
      // A scene that went to the trash on the other device is not kept here; it has its own sentence.
      const stays = kids.filter((k) => !(k.type === 'scene' && inTrash(k.id)));
      if (stays.some((k) => !R.has(k.id) || L.get(k.id)!.parent !== B.get(k.id)?.parent))
        clashes.push(`${describe(n.id)} was removed on the other device. What was put in it on this device has been kept in its place.`);
      return kids;
    });

  const folderAttributes = (id: string): Extract<BinderNode, { type: 'folder' }> => {
    const l = L.get(id)!.node as Extract<BinderNode, { type: 'folder' }>;
    const r = R.get(id)?.node;
    if (r?.type !== 'folder') return l;
    const b = B.get(id)?.node;
    const bf = b?.type === 'folder' ? b : undefined;
    const nodeHasBase = hasBase && bf !== undefined;
    const title = merge3(nodeHasBase, bf?.title, l.title, r.title);
    const level = merge3(nodeHasBase, bf?.level, l.level, r.level);
    if (title.clash) clashes.push(`${describe(id)} was renamed on both devices. It keeps this device’s name, “${l.title}”.`);
    else if (level.clash) clashes.push(`${describe(id)} was changed on both devices. It stays as this device has it.`);
    const out: Folder = { ...l, title: title.value ?? l.title };
    if (level.value === undefined) delete out.level;
    else out.level = level.value;
    // Keys keep local's order (a key new here goes last), so an unchanged folder keeps its bytes.
    // A side that does not know the marks has the base's (with no base copy, the other side's).
    const known = (side: Folder, other: Folder): Folder => {
      const from = bf ?? other;
      return { ...side, labels: from.labels, done: from.done, labelNotes: from.labelNotes };
    };
    const [lm, rm] = [marksUnknown.local ? known(l, r) : l, marksUnknown.remote ? known(r, l) : r];
    const marks = mergeFolderMarks(bf, nodeHasBase, lm, rm, labels, describe(id), clashes);
    for (const key of ['labels', 'done', 'labelNotes'] as const) {
      if (marks[key] === undefined) delete out[key];
      else (out as Record<string, unknown>)[key] = marks[key];
    }
    return out;
  };

  let tree = fromLocal(localTree);

  // 2. Walk remote in reading order: bring in what only remote has, apply moves made only on remote.
  const isFolderInTree = (id: string) => findNode(tree, id)?.node.type === 'folder';
  const children = (parent: string | null): BinderNode[] => {
    if (parent === null) return tree;
    const n = findNode(tree, parent)!.node;
    return n.type === 'folder' ? n.children : [];
  };

  /**
   * The parent remote gives `id`, in the merged tree. If that folder is gone here, climb to the
   * nearest one that is not; `via` is then the topmost missing folder, whose place `id` takes.
   */
  const spot = (id: string): { parent: string | null; via: string | null } => {
    let parent = R.get(id)!.parent;
    let via: string | null = null;
    while (parent !== null && !isFolderInTree(parent)) {
      via = parent;
      parent = R.get(parent)!.parent;
    }
    return { parent, via };
  };
  const indexFor = (id: string, parent: string | null, child: string): number => {
    const list = children(parent);
    const remoteSiblings = R.get(child)!.siblings;
    let pos = 0;
    for (let i = remoteSiblings.indexOf(child) - 1; i >= 0; i--) {
      const at = list.findIndex((n) => n.id === remoteSiblings[i]);
      if (at >= 0) {
        pos = at + 1;
        break;
      }
    }
    // Local order first: step past siblings that are not beside this one on the remote side.
    while (pos < list.length && list[pos]!.id !== id && R.get(list[pos]!.id)?.parent !== R.get(child)!.parent) pos++;
    return pos;
  };

  for (const remoteNode of preOrder(remoteTree)) {
    const id = remoteNode.id;
    if (!keep(id)) continue;
    const existing = findNode(tree, id);

    if (!existing) {
      const { parent, via } = spot(id);
      const trashedHere = hasBase && B.has(id) && remoteNode.type === 'scene' && inTrash(id);
      if (via !== null && !trashedHere)
        clashes.push(`${describe(via)} was removed on this device. What was put in it on the other device has been kept in its place.`);
      else if (hasBase && B.has(id))
        clashes.push(
          trashedHere
            ? `${describe(id)} was moved on the other device but moved to the trash on this device. It is now in the book’s trash.`
            : `${describe(id)} was removed on this device but changed on the other, so it was kept.`,
        );
      const fresh: BinderNode = remoteNode.type === 'folder' ? { ...remoteNode, children: [] } : remoteNode;
      tree = insertNode(tree, parent, indexFor(id, parent, via ?? id), fresh);
      continue;
    }

    if (!L.has(id) || !hasBase || !B.has(id) || !moved(R, id)) continue;
    if (moved(L, id)) {
      if (!samePlace(id))
        if (existing.node.type === 'scene') scenesMovedOnBoth.set(where(id), (scenesMovedOnBoth.get(where(id)) ?? 0) + 1);
        else clashes.push(`${describe(id)} was moved on both devices. It stays where this device put it.`);
      continue;
    }
    const { parent, via } = spot(id);
    if (parent !== null && existing.node.type === 'folder' && (parent === id || findNode(existing.node.children, parent))) {
      clashes.push(`${describe(id)} could not go where the other device moved it, because of a change on this device. It stays where this device put it.`);
      continue;
    }
    if (via !== null)
      clashes.push(`${describe(via)} was removed on this device. What was put in it on the other device has been kept in its place.`);
    const { tree: without, removed } = removeNode(tree, id);
    tree = without;
    tree = insertNode(tree, parent, indexFor(id, parent, via ?? id), removed!);
  }

  for (const [folder, count] of scenesMovedOnBoth)
    clashes.push(
      count === 1
        ? `A scene${folder} was moved on both devices. It stays where this device put it.`
        : `Some scenes${folder} were moved on both devices. They stay where this device put them.`,
    );
  if (!hasBase && JSON.stringify(layout(localTree)) !== JSON.stringify(layout(remoteTree)))
    clashes.push("This device’s layout of the book was kept.");

  return tree;
}
