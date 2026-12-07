import { isAppId, newId } from './ids';
import { LABEL_COLOURS } from './types';
import type { Label, LabelColour, Manifest, Picture, ProjectKind } from './types';

export class UnsupportedVersionError extends Error {
  constructor(public readonly version: number) {
    super(`Unsupported project format version ${version}`);
    this.name = 'UnsupportedVersionError';
  }
}

export class InvalidProjectError extends Error {
  constructor(message = 'Not a valid Inkcomplete project') {
    super(message);
    this.name = 'InvalidProjectError';
  }
}

/**
 * The labels every book starts with. Their ids are fixed, so two devices that each show them for a
 * book written before labels existed agree on them (preflight F34).
 */
export const STARTER_LABELS: readonly Label[] = [
  { id: 'needs-review', title: 'Needs review', colour: 'amber' },
  { id: 'rework', title: 'Rework', colour: 'red' },
  { id: 'sent-for-proofreading', title: 'Sent for proofreading', colour: 'blue' },
];

/**
 * The format a book of this kind is written in. A screenplay is 2 (preflight F1): an older version
 * of the app refuses anything above 1 with its "saved by a newer version" messages, instead of
 * opening a book whose scene files (.fountain) it cannot see. A novel stays 1, byte for byte.
 */
export function formatVersionOf(kind: ProjectKind): 1 | 2 {
  return kind === 'screenplay' ? 2 : 1;
}

export function createManifest(title: string, kind: ProjectKind): Manifest {
  return {
    formatVersion: formatVersionOf(kind),
    id: newId(),
    title,
    kind,
    binder: [],
    plotLines: [],
    cells: {},
    beatTemplate: null,
    labels: STARTER_LABELS.map((l) => ({ ...l })),
  };
}

export function parseManifest(text: string): Manifest {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new InvalidProjectError('project.json is not valid JSON');
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) throw new InvalidProjectError();
  const m = data as Record<string, unknown>;
  if (typeof m.formatVersion !== 'number') throw new InvalidProjectError();
  // Format 2 is a screenplay's; anything else above 1 is a newer version's.
  if (m.formatVersion > 1 && !(m.formatVersion === 2 && m.kind === 'screenplay')) throw new UnsupportedVersionError(m.formatVersion);
  if (
    (m.formatVersion !== 1 && m.formatVersion !== 2) ||
    typeof m.id !== 'string' ||
    typeof m.title !== 'string' ||
    (m.kind !== 'novel' && m.kind !== 'screenplay') ||
    !Array.isArray(m.binder) ||
    !Array.isArray(m.plotLines) ||
    typeof m.cells !== 'object' || m.cells === null || Array.isArray(m.cells) ||
    !(m.beatTemplate === null || typeof m.beatTemplate === 'string') ||
    (m.beats !== undefined && !isStringMap(m.beats)) ||
    (m.labels !== undefined && !Array.isArray(m.labels))
  ) {
    throw new InvalidProjectError();
  }
  return m as unknown as Manifest;
}

function isStringMap(v: unknown): v is Record<string, string> {
  return typeof v === 'object' && v !== null && !Array.isArray(v) && Object.values(v).every((x) => typeof x === 'string');
}

/**
 * A screenplay's author, or undefined. A value that is not text (a hand-edited project.json) is
 * ignored rather than refusing the whole book, and stays in the file as it is (Task 6 review M4).
 */
export function authorOf(m: Pick<Manifest, 'author'>): string | undefined {
  return typeof m.author === 'string' ? m.author : undefined;
}

/**
 * The book's pictures as shown (preflight F17). A value that is not a list, an entry without an app
 * id or with an extension other than jpg or png, and a second entry with the same id are ignored and
 * left in the file; a missing description is empty and a missing size 0.
 */
export function picturesOf(m: Pick<Manifest, 'pictures'>): Picture[] {
  if (!Array.isArray(m.pictures)) return [];
  const seen = new Set<string>();
  return (m.pictures as unknown[]).flatMap((v) => {
    const p = v as Record<string, unknown> | null;
    if (!p || typeof p !== 'object' || typeof p.id !== 'string' || !isAppId(p.id) || (p.ext !== 'jpg' && p.ext !== 'png') || seen.has(p.id)) return [];
    seen.add(p.id);
    const size = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? x : 0);
    return [{
      id: p.id,
      ext: p.ext,
      description: typeof p.description === 'string' ? p.description : '',
      width: size(p.width),
      height: size(p.height),
      bytes: size(p.bytes),
    }];
  });
}

/** The cover's picture id, or undefined (none, or a value that is not an app id). */
export function coverOf(m: Pick<Manifest, 'cover'>): string | undefined {
  return typeof m.cover === 'string' && isAppId(m.cover) ? m.cover : undefined;
}

/** Scene id → beat id. Absent in books that never had a beat set (the key is written only when used). */
export function beatsOf(m: Manifest): Record<string, string> {
  return m.beats ?? {};
}

/** A label colour as shown: one this version does not know (a newer version's) shows as grey. */
export function labelColour(colour: unknown): LabelColour {
  return LABEL_COLOURS.includes(colour as LabelColour) ? (colour as LabelColour) : 'grey';
}

/**
 * The book's labels as shown. A book with no `labels` key (written before labels existed, and no
 * label changed since) has the starters; the key is written on the first change. An entry without
 * a text id and title is left in the file and not shown.
 */
export function labelsOf(m: Manifest): Label[] {
  if (m.labels === undefined) return STARTER_LABELS.map((l) => ({ ...l }));
  return (m.labels as unknown[]).flatMap((v) => {
    const l = v as Partial<Label> | null;
    return l && typeof l === 'object' && typeof l.id === 'string' && typeof l.title === 'string'
      ? [{ id: l.id, title: l.title, colour: labelColour(l.colour) }]
      : [];
  });
}

/** The key of the plot grid cell where plot line `plotLineId` meets scene `sceneId` in `Manifest.cells`. */
export function cellKey(sceneId: string, plotLineId: string): string {
  return `${sceneId}:${plotLineId}`;
}

/** The scene and plot line of a cell key, or null for a key of another shape. */
export function splitCellKey(key: string): { sceneId: string; plotLineId: string } | null {
  const parts = key.split(':');
  return parts.length === 2 ? { sceneId: parts[0]!, plotLineId: parts[1]! } : null;
}

/** The longest note the store accepts in one plot grid cell (characters, as a textarea counts them). */
export const MAX_CELL_LENGTH = 2000;

export function serializeManifest(m: Manifest): string {
  return JSON.stringify(m, null, 2) + '\n';
}
