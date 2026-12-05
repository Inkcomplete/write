import type { ProviderId } from '../store/projectStore';
import {
  ConflictError,
  OfflineError,
  RemoteGoneError,
  type ProjectRef,
  type RemoteFile,
  type StorageProvider,
} from './types';

interface MemoryFile {
  text: string;
  revision: string;
  modified: string;
}

interface MemoryProject {
  title: string;
  files: Map<string, MemoryFile>;
}

/** Shared between instances so that two providers can act as two devices. */
export type MemoryBacking = Map<string, MemoryProject>;

export class MemoryProvider implements StorageProvider {
  private connected = false;
  private offline = false;
  private nextError: Error | null = null;
  private nextProjectNumber = 1;

  constructor(
    private readonly backing: MemoryBacking,
    readonly id: ProviderId = 'local',
  ) {}

  /** Test hook: the next call (of any kind) rejects with `error`. */
  failNext(error: Error): void {
    this.nextError = error;
  }

  /** Test hook: while true, every call rejects with OfflineError. */
  setOffline(offline: boolean): void {
    this.offline = offline;
  }

  private gate(): void {
    if (this.offline) throw new OfflineError('Offline');
    if (this.nextError) {
      const error = this.nextError;
      this.nextError = null;
      throw error;
    }
  }

  private project(ref: ProjectRef): MemoryProject {
    const project = this.backing.get(ref.id);
    if (!project) throw new RemoteGoneError(`Project ${ref.id} no longer exists`);
    return project;
  }

  async connect(): Promise<void> {
    this.gate();
    this.connected = true;
  }

  isConnected(): boolean {
    return this.connected;
  }

  async listProjects(): Promise<ProjectRef[]> {
    this.gate();
    return [...this.backing].map(([id, p]) => ({ id, title: p.title }));
  }

  async createProject(title: string): Promise<ProjectRef> {
    this.gate();
    let id: string;
    do id = `mem-${this.nextProjectNumber++}-${crypto.randomUUID().slice(0, 8)}`;
    while (this.backing.has(id));
    this.backing.set(id, { title, files: new Map() });
    return { id, title };
  }

  async list(project: ProjectRef): Promise<RemoteFile[]> {
    this.gate();
    return [...this.project(project).files].map(([path, f]) => ({
      path,
      revision: f.revision,
      modified: f.modified,
    }));
  }

  async read(project: ProjectRef, path: string): Promise<{ text: string; revision: string }> {
    this.gate();
    const file = this.project(project).files.get(path);
    if (!file) throw new Error(`No such file: ${path}`);
    return { text: file.text, revision: file.revision };
  }

  async write(
    project: ProjectRef,
    path: string,
    text: string,
    ifRevision: string | null,
  ): Promise<{ revision: string }> {
    this.gate();
    const files = this.project(project).files;
    const current = files.get(path);
    if (ifRevision === null ? current : current?.revision !== ifRevision) {
      throw new ConflictError(`Revision mismatch for ${path}`);
    }
    const revision = crypto.randomUUID();
    files.set(path, { text, revision, modified: new Date().toISOString() });
    return { revision };
  }

  async remove(project: ProjectRef, path: string, ifRevision: string): Promise<void> {
    this.gate();
    const files = this.project(project).files;
    const current = files.get(path);
    if (!current) return;
    if (current.revision !== ifRevision) throw new ConflictError(`Revision mismatch for ${path}`);
    files.delete(path);
  }
}
