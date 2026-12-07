import type { ProviderId } from '../store/projectStore';
import { isPicturePath } from '../project/paths';
import {
  checkAppFileName,
  checkPicturePath,
  checkPictureWrite,
  checkTextPath,
  ConflictError,
  FileMissingError,
  MAX_PICTURE_BYTES,
  PictureTooLargeError,
  OfflineError,
  RemoteGoneError,
  type AppDataStore,
  type ProjectRef,
  type RemoteFile,
  type StorageProvider,
} from './types';

/** A text file has its text; a picture file its bytes (and an empty `text`, never read). */
interface MemoryFile {
  text: string;
  bytes?: Uint8Array;
  revision: string;
  modified: string;
}

interface MemoryProject {
  title: string;
  files: Map<string, MemoryFile>;
}

/** Shared between instances so that two providers can act as two devices. */
export type MemoryBacking = Map<string, MemoryProject>;

/** App files per backing, so instances over one backing share them as they share books. */
const appFiles = new WeakMap<MemoryBacking, Map<string, MemoryFile>>();

export class MemoryProvider implements StorageProvider {
  private connected = false;
  private offline = false;
  private nextError: Error | null = null;
  private afterError: Error | null = null;

  readonly appData?: AppDataStore;

  /** `appData: false` stands in for storage without app files (the folder provider). */
  constructor(
    private readonly backing: MemoryBacking,
    readonly id: ProviderId = 'local',
    options: { appData?: boolean } = {},
  ) {
    if (options.appData !== false) {
      this.appData = {
        readAppFile: (name) => this.readAppFile(name),
        writeAppFile: (name, text, ifRevision) => this.writeAppFile(name, text, ifRevision),
      };
    }
  }

  private appFiles(): Map<string, MemoryFile> {
    let files = appFiles.get(this.backing);
    if (!files) appFiles.set(this.backing, (files = new Map()));
    return files;
  }

  private async readAppFile(name: string): Promise<{ text: string; revision: string } | null> {
    checkAppFileName(name);
    this.gate();
    const file = this.appFiles().get(name);
    return file ? { text: file.text, revision: file.revision } : null;
  }

  private async writeAppFile(name: string, text: string, ifRevision: string | null): Promise<{ revision: string }> {
    checkAppFileName(name);
    this.gate();
    const current = this.appFiles().get(name);
    if (ifRevision === null ? current : current?.revision !== ifRevision) {
      throw new ConflictError(`Revision mismatch for ${name}`);
    }
    const revision = crypto.randomUUID();
    this.appFiles().set(name, { text, revision, modified: new Date().toISOString() });
    this.finish();
    return { revision };
  }

  /** Test hook: the next call (of any kind) rejects with `error`. */
  failNext(error: Error): void {
    this.nextError = error;
  }

  /** Test hook: the next mutating call applies its change, then rejects with `error` (lost response). */
  failAfterNext(error: Error): void {
    this.afterError = error;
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

  private finish(): void {
    if (!this.afterError) return;
    const error = this.afterError;
    this.afterError = null;
    throw error;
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
    const id = `mem-${crypto.randomUUID()}`;
    this.backing.set(id, { title, files: new Map() });
    this.finish();
    return { id, title };
  }

  /** Every file but one with bytes at a path that is not a picture's (a stray file put there by hand is not listed, as on real storage). */
  async list(project: ProjectRef): Promise<RemoteFile[]> {
    this.gate();
    return [...this.project(project).files].filter(([path, f]) => !f.bytes || isPicturePath(path)).map(([path, f]) => ({
      path,
      revision: f.revision,
      modified: f.modified,
    }));
  }

  async read(project: ProjectRef, path: string): Promise<{ text: string; revision: string }> {
    checkTextPath(path);
    this.gate();
    const file = this.project(project).files.get(path);
    if (!file) throw new FileMissingError(`No such file: ${path}`);
    return { text: file.text, revision: file.revision };
  }

  async write(
    project: ProjectRef,
    path: string,
    text: string,
    ifRevision: string | null,
  ): Promise<{ revision: string }> {
    checkTextPath(path);
    return this.put(project, path, { text }, ifRevision);
  }

  async readBytes(project: ProjectRef, path: string): Promise<{ bytes: Uint8Array; revision: string }> {
    checkPicturePath(path);
    this.gate();
    const file = this.project(project).files.get(path);
    if (!file?.bytes) throw new FileMissingError(`No such file: ${path}`);
    if (file.bytes.byteLength > MAX_PICTURE_BYTES) throw new PictureTooLargeError(path, file.bytes.byteLength);
    return { bytes: file.bytes.slice(), revision: file.revision };
  }

  async writeBytes(
    project: ProjectRef,
    path: string,
    bytes: Uint8Array,
    contentType: string,
    ifRevision: string | null,
  ): Promise<{ revision: string }> {
    checkPictureWrite(path, bytes, contentType);
    return this.put(project, path, { text: '', bytes: bytes.slice() }, ifRevision);
  }

  private put(project: ProjectRef, path: string, content: Pick<MemoryFile, 'text' | 'bytes'>, ifRevision: string | null): { revision: string } {
    this.gate();
    const files = this.project(project).files;
    const current = files.get(path);
    if (ifRevision === null ? current : current?.revision !== ifRevision) {
      throw new ConflictError(`Revision mismatch for ${path}`);
    }
    const revision = crypto.randomUUID();
    files.set(path, { ...content, revision, modified: new Date().toISOString() });
    this.finish();
    return { revision };
  }

  async remove(project: ProjectRef, path: string, ifRevision: string): Promise<void> {
    this.gate();
    const files = this.project(project).files;
    const current = files.get(path);
    if (!current) return;
    if (current.revision !== ifRevision) throw new ConflictError(`Revision mismatch for ${path}`);
    files.delete(path);
    this.finish();
  }
}
