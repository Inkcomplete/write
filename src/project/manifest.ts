import { newId } from './ids';
import { sceneIds } from './binder';
import type { Manifest, ProjectKind } from './types';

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

export function createManifest(title: string, kind: ProjectKind): Manifest {
  return { formatVersion: 1, id: newId(), title, kind, binder: [], plotLines: [], cells: {}, beatTemplate: null };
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
  if (m.formatVersion > 1) throw new UnsupportedVersionError(m.formatVersion);
  if (
    m.formatVersion !== 1 ||
    typeof m.id !== 'string' ||
    typeof m.title !== 'string' ||
    (m.kind !== 'novel' && m.kind !== 'screenplay') ||
    !Array.isArray(m.binder) ||
    !Array.isArray(m.plotLines) ||
    typeof m.cells !== 'object' || m.cells === null || Array.isArray(m.cells) ||
    !(m.beatTemplate === null || typeof m.beatTemplate === 'string') ||
    (m.beats !== undefined && !isStringMap(m.beats))
  ) {
    throw new InvalidProjectError();
  }
  return m as unknown as Manifest;
}

function isStringMap(v: unknown): v is Record<string, string> {
  return typeof v === 'object' && v !== null && !Array.isArray(v) && Object.values(v).every((x) => typeof x === 'string');
}

/** Scene id → beat id. Absent in books that never had a beat set (the key is written only when used). */
export function beatsOf(m: Manifest): Record<string, string> {
  return m.beats ?? {};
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

/**
 * Drops the cells and beats of scenes that are gone for good: not in the binder and not
 * `exists` (a manuscript or trash file somewhere). Those of a trashed scene stay. A cell key of
 * another shape is kept. Returns `m` itself when nothing is dropped.
 */
export function dropGoneScenes(m: Manifest, exists: (sceneId: string) => boolean): Manifest {
  const inBinder = new Set(sceneIds(m.binder));
  const gone = (sceneId: string) => !inBinder.has(sceneId) && !exists(sceneId);
  const cells = Object.entries(m.cells).filter(([key]) => {
    const scene = splitCellKey(key)?.sceneId;
    return scene === undefined || !gone(scene);
  });
  const beats = Object.entries(beatsOf(m)).filter(([sceneId]) => !gone(sceneId));
  const cellsDropped = cells.length !== Object.keys(m.cells).length;
  const beatsDropped = beats.length !== Object.keys(beatsOf(m)).length;
  if (!cellsDropped && !beatsDropped) return m;
  const out: Manifest = { ...m, cells: Object.fromEntries(cells) };
  if (beatsDropped) out.beats = Object.fromEntries(beats);
  return out;
}

/** Scene ids with a cell or a beat in `m` that are not in its binder. */
export function scenesOffBinder(m: Manifest): string[] {
  const inBinder = new Set(sceneIds(m.binder));
  const ids = new Set([
    ...Object.keys(m.cells).map((key) => splitCellKey(key)?.sceneId).filter((id): id is string => id !== undefined),
    ...Object.keys(beatsOf(m)),
  ]);
  return [...ids].filter((id) => !inBinder.has(id));
}

export function serializeManifest(m: Manifest): string {
  return JSON.stringify(m, null, 2) + '\n';
}
