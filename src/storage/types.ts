import type { ProviderId } from '../store/projectStore';

/** `id` is provider-specific (a Drive folder id, a Graph item id, a directory name). */
export interface ProjectRef {
  id: string;
  title: string;
}

/** `revision` is opaque: compare it for equality only. */
export interface RemoteFile {
  path: string;
  revision: string;
  modified: string;
}

/** `ifRevision` did not match the current revision. */
export class ConflictError extends Error {}
/** Sign-in or permission needed. */
export class AuthRequiredError extends Error {}
/** Network unreachable. */
export class OfflineError extends Error {}
/** The project folder no longer exists. */
export class RemoteGoneError extends Error {}
/** `read` of a path that does not exist. */
export class FileMissingError extends Error {}

export interface StorageProvider {
  id: ProviderId;
  connect(): Promise<void>;
  isConnected(): boolean;
  listProjects(): Promise<ProjectRef[]>;
  createProject(title: string): Promise<ProjectRef>;
  list(project: ProjectRef): Promise<RemoteFile[]>;
  /** Throws FileMissingError for a missing path. Every method throws RemoteGoneError for a missing project. */
  read(project: ProjectRef, path: string): Promise<{ text: string; revision: string }>;
  /**
   * `ifRevision: null` creates and throws ConflictError if the path already exists;
   * a revision on a missing path also throws ConflictError and creates nothing.
   */
  write(
    project: ProjectRef,
    path: string,
    text: string,
    ifRevision: string | null,
  ): Promise<{ revision: string }>;
  /** Removing a missing path succeeds; a stale `ifRevision` throws ConflictError. */
  remove(project: ProjectRef, path: string, ifRevision: string): Promise<void>;
}
