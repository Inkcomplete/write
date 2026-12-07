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
/** The storage refused its app-data folder to this sign-in (on Google Drive, drive.appdata was not allowed). */
export class AppDataUnavailableError extends Error {}

/**
 * Small files of the app's own, outside every book: settings.json and vault.json.
 * On Google Drive they live in the hidden app-data folder; on OneDrive at the root of the app folder.
 * Unlike `read`, a missing file is `null`, not FileMissingError. Writes are conditional as in
 * StorageProvider.write: `ifRevision: null` creates and throws ConflictError if the file exists;
 * a revision that no longer matches throws ConflictError. AppDataUnavailableError when refused.
 */
export interface AppDataStore {
  readAppFile(name: string): Promise<{ text: string; revision: string } | null>;
  writeAppFile(name: string, text: string, ifRevision: string | null): Promise<{ revision: string }>;
}

/** The app files a provider accepts. */
export const APP_FILE_NAMES = ['settings.json', 'vault.json'] as const;

export function checkAppFileName(name: string): void {
  if (!(APP_FILE_NAMES as readonly string[]).includes(name)) throw new Error(`Invalid app file: ${JSON.stringify(name)}`);
}

export interface StorageProvider {
  id: ProviderId;
  connect(): Promise<void>;
  isConnected(): boolean;
  listProjects(): Promise<ProjectRef[]>;
  /**
   * `hint.bookId`: the book's id, for storage that names the folder from it (S3: a retry after a
   * lost answer then finds the same folder). Other providers ignore it.
   */
  createProject(title: string, hint?: { bookId?: string }): Promise<ProjectRef>;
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
  /** Present only for storage with a place outside the books (Google Drive, OneDrive, S3). */
  appData?: AppDataStore;
  /**
   * Cloud storage: whether a sign-in token is held, so a request now cannot ask for a sign-in.
   * Absent for storage that never signs in.
   */
  hasToken?(): boolean;
}
