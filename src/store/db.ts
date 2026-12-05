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
  remoteRev: number | null;
  dirty: boolean;
}

export interface SceneIndexRow {
  projectId: string;
  id: string;
  title: string;
  synopsis: string;
  status: SceneStatus;
  pov: string;
  words: number;
}

export class InkDb extends Dexie {
  projects!: EntityTable<ProjectRow, 'id'>;
  files!: Dexie.Table<FileRow, [string, string]>;
  sceneIndex!: Dexie.Table<SceneIndexRow, [string, string]>;

  constructor(name: string) {
    super(name);
    this.version(1).stores({
      projects: 'id, updated',
      files: '[projectId+path], projectId',
      sceneIndex: '[projectId+id], projectId',
    });
  }
}
