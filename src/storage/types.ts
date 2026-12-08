import type { ProviderId } from '../store/projectStore';
import { isPicturePath, pictureExtOf, type PictureExt } from '../project/paths';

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

/** The most bytes a stored picture may have (preflight F5); a provider refuses more before any request. */
export const MAX_PICTURE_BYTES = 4_000_000;

/**
 * A picture file holds more than MAX_PICTURE_BYTES (put there outside the app): `readBytes`
 * refuses it before reading the body (or as soon as the body passes the limit) and leaves the
 * file where it is. Not offline, not a conflict, not missing: the engine records it for that
 * picture and goes on. `size` is the file's size, or at least the bytes seen before stopping.
 */
export class PictureTooLargeError extends Error {
  constructor(
    readonly path: string,
    readonly size: number,
  ) {
    super(`${path} has ${size} bytes; a picture can have at most 4,000,000.`);
    this.name = 'PictureTooLargeError';
  }
}

/** The content type of each stored picture format (preflight F9). */
export const PICTURE_CONTENT_TYPES: Readonly<Record<PictureExt, string>> = { jpg: 'image/jpeg', png: 'image/png' };

/**
 * How long a request carrying `bytes` may take (preflight F4): the usual 30 s plus 1 s per 20 kB
 * begun, so a picture on a slow line is not taken for no answer. `baseMs` replaces the 30 s.
 */
export function byteTimeoutMs(bytes: number, baseMs = 30_000): number {
  return baseMs + Math.ceil(bytes / 20_000) * 1000;
}

/** Text methods take no picture path, so no picture's bytes pass through a text decode (preflight F7). */
export function checkTextPath(path: string): void {
  if (isPicturePath(path)) throw new Error(`Not a text file: ${JSON.stringify(path)}`);
}

/** Byte methods take only a picture path (preflight F7). */
export function checkPicturePath(path: string): void {
  if (!isPicturePath(path)) throw new Error(`Not a picture file: ${JSON.stringify(path)}`);
}

/**
 * What `writeBytes` refuses before any request: a path that is not a picture's, no bytes at all
 * (no picture is empty, so a 0-byte file is only ever a create cut off), more than
 * MAX_PICTURE_BYTES, a content type that is not the path's.
 */
export function checkPictureWrite(path: string, bytes: Uint8Array, contentType: string): void {
  checkPicturePath(path);
  if (bytes.byteLength === 0) throw new Error(`A picture cannot be empty: ${JSON.stringify(path)}`);
  if (bytes.byteLength > MAX_PICTURE_BYTES) throw new Error(`A picture can have at most 4,000,000 bytes; this one has ${bytes.byteLength}.`);
  const expected = PICTURE_CONTENT_TYPES[pictureExtOf(path)!];
  if (contentType !== expected) throw new Error(`${path} is stored as ${expected}, not ${JSON.stringify(contentType)}`);
}

/**
 * Text files and picture files are apart: `read` and `write` take every synced path but a picture's
 * (they refuse one with a plain Error); `readBytes` and `writeBytes` take only a picture's
 * (`images/<id>.<jpg|png>` or `trash/<id>.<jpg|png>`). `list` and `remove` take both.
 */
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
  /** A picture's bytes, exactly as stored. Throws FileMissingError for a missing path. */
  readBytes(project: ProjectRef, path: string): Promise<{ bytes: Uint8Array; revision: string }>;
  /**
   * Stores a picture's bytes unchanged, with the same `ifRevision` rules as `write` (never an
   * unconditional overwrite). `contentType` is the path's (PICTURE_CONTENT_TYPES); a wrong one,
   * or more than MAX_PICTURE_BYTES, is refused with a plain Error before any request.
   */
  writeBytes(
    project: ProjectRef,
    path: string,
    bytes: Uint8Array,
    contentType: string,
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
  /**
   * Cloud storage: "Sign out in this tab". Forgets the sign-in held by this tab (in memory and in
   * the tab's sessionStorage) and asks for none without the writer's click. Revokes nothing and
   * makes no request. Absent for storage that never signs in.
   */
  signOutHere?(): void;
  /** Cloud storage: calls `listener` whenever the sign-in held here starts or ends; returns the unsubscribe. */
  watchSignIn?(listener: () => void): () => void;
}
