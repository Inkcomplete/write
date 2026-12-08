import Dexie from 'dexie';
import type { EntityTable } from 'dexie';
import type { ProjectKind, SceneStatus } from '../project/types';

export interface ProjectRow {
  id: string;
  title: string;
  kind: ProjectKind;
  updated: string;
}

export interface FileRow {
  projectId: string;
  path: string;
  text: string;
  localRev: number;
  /** The provider's revision of the copy last pushed or pulled; null if never synced. */
  remoteRev: string | null;
  dirty: boolean;
  /** Last synced text, kept for project.json only (the base of a three-way manifest merge). */
  baseText: string | null;
  /** The text of a push in flight (sent, response not yet recorded); null when none. */
  pushing: string | null;
  /**
   * When this device last wrote or pulled the file's text (ms, strictly increasing within a
   * session). Not indexed, so no database version (step 8, carry-forward (a)): it tells a trash
   * copy that arrived after the live file was last written from one that was here before.
   * Absent in rows written before step 8.
   */
  at?: number;
}

export interface SceneIndexRow {
  projectId: string;
  id: string;
  title: string;
  synopsis: string;
  status: SceneStatus;
  pov: string;
  words: number;
  /** Absent in rows written by an older version (read again from the file then). */
  labels?: string[];
  done?: boolean;
  /** Absent in rows written before note pages (read again from the file then). */
  page?: 'text' | 'note';
  /** The scene file's extension. Absent in rows written before screenplays, which are all 'md'. */
  ext?: 'md' | 'fountain';
}

export type ProviderId = 'gdrive' | 'onedrive' | 'local' | 's3';

/** A synced file that no longer exists locally at its path; the remote copy is still to be deleted. */
export interface TombstoneRow {
  projectId: string;
  path: string;
  remoteRev: string;
}

/** The remote side of a conflict; the local side is the live file row. */
export interface ConflictRow {
  projectId: string;
  path: string;
  remoteText: string;
  remoteRev: string;
  detectedAt: string;
}

export interface BindingRow {
  projectId: string;
  provider: ProviderId;
  /** The provider's ProjectRef, opaque here. */
  ref: unknown;
}

export class InkDb extends Dexie {
  projects!: EntityTable<ProjectRow, 'id'>;
  files!: Dexie.Table<FileRow, [string, string]>;
  sceneIndex!: Dexie.Table<SceneIndexRow, [string, string]>;
  tombstones!: Dexie.Table<TombstoneRow, [string, string]>;
  conflicts!: Dexie.Table<ConflictRow, [string, string]>;
  bindings!: EntityTable<BindingRow, 'projectId'>;

  constructor(name: string) {
    super(name);
    this.version(1).stores({
      projects: 'id, updated',
      files: '[projectId+path], projectId',
      sceneIndex: '[projectId+id], projectId',
    });
    this.version(2)
      .stores({
        tombstones: '[projectId+path], projectId',
        conflicts: '[projectId+path], projectId',
        bindings: 'projectId',
      })
      .upgrade((tx) =>
        tx
          .table('files')
          .toCollection()
          .modify((row: Partial<FileRow>) => {
            row.baseText = null;
          }),
      );
    this.version(3).upgrade((tx) =>
      tx
        .table('files')
        .toCollection()
        .modify((row: Partial<FileRow>) => {
          row.pushing = null;
        }),
    );
  }
}
