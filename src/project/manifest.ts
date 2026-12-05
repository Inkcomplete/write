import { newId } from './ids';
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
    !(m.beatTemplate === null || typeof m.beatTemplate === 'string')
  ) {
    throw new InvalidProjectError();
  }
  return m as unknown as Manifest;
}

export function serializeManifest(m: Manifest): string {
  return JSON.stringify(m, null, 2) + '\n';
}
