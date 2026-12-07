import type { ProviderId } from '../store/projectStore';
import { SYNCED_FOLDERS, syncedFileKind } from '../project/paths';
import {
  AuthRequiredError,
  checkPictureWrite,
  checkPicturePath,
  checkTextPath,
  ConflictError,
  FileMissingError,
  MAX_PICTURE_BYTES,
  PictureTooLargeError,
  RemoteGoneError,
  type ProjectRef,
  type RemoteFile,
  type StorageProvider,
} from './types';

// The slice of the File System Access API this provider uses. Real handles from
// showDirectoryPicker() satisfy it; the fake in testing/fakeDirectory.ts does too.
export interface FileLike {
  size: number;
  lastModified: number;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export interface WritableLike {
  /** A string is written as UTF-8; bytes as they are. */
  write(data: string | Uint8Array<ArrayBuffer>): Promise<void>;
  close(): Promise<void>;
  abort(): Promise<void>;
}

export interface FileHandleLike {
  kind: 'file';
  name: string;
  getFile(): Promise<FileLike>;
  createWritable(): Promise<WritableLike>;
}

export interface DirectoryHandleLike {
  kind: 'directory';
  name: string;
  getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<DirectoryHandleLike>;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<FileHandleLike>;
  removeEntry(name: string, options?: { recursive?: boolean }): Promise<void>;
  values(): AsyncIterable<FileHandleLike | DirectoryHandleLike>;
  queryPermission(descriptor?: { mode: 'readwrite' }): Promise<'granted' | 'prompt' | 'denied'>;
  requestPermission(descriptor?: { mode: 'readwrite' }): Promise<'granted' | 'prompt' | 'denied'>;
}

/**
 * Where the chosen folder's handle is kept between visits. The app implements it
 * over `store.setBinding(projectId, 'local', ref)` (a handle is structured-cloneable,
 * so IndexedDB stores it); this module opens no database of its own.
 */
export interface HandleStore {
  load(): Promise<DirectoryHandleLike | null>;
  save(handle: DirectoryHandleLike): Promise<void>;
}

export interface LocalProviderOptions {
  /** Opens the folder picker. Defaults to `window.showDirectoryPicker`. */
  pick?: () => Promise<DirectoryHandleLike>;
  handles?: HandleStore;
  /** The folders listed, and whether pictures are (default SYNCED_FOLDERS). Tests give an earlier list to stand in for an older build. */
  folders?: readonly string[];
}

/** Only Chromium browsers have the File System Access API. */
export function isFolderStorageSupported(): boolean {
  return typeof window !== 'undefined' && 'showDirectoryPicker' in window;
}

const MODE = { mode: 'readwrite' } as const;
const RESERVED_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

function errorName(error: unknown): string {
  return typeof error === 'object' && error !== null && 'name' in error
    ? String((error as { name: unknown }).name)
    : '';
}

/** Missing, or a file where a folder was expected (or the reverse). */
function isAbsent(error: unknown): boolean {
  const name = errorName(error);
  return name === 'NotFoundError' || name === 'TypeMismatchError';
}

/**
 * The revision is `<lastModified>-<size>`. The API gives nothing stronger. Accepted
 * risk: an outside edit that leaves the size unchanged and lands within the file
 * system's timestamp granularity is not noticed. That granularity is the disk's, not
 * the browser's: fine on most disks, but up to 2 seconds on FAT-formatted drives
 * (many USB sticks and SD cards), and some synced or network folders are coarse too.
 */
function revisionOf(file: FileLike): string {
  return `${file.lastModified}-${file.size}`;
}

/** Decode without stripping a leading byte order mark, so text round-trips exactly. */
async function textOf(file: FileLike): Promise<string> {
  return new TextDecoder('utf-8', { ignoreBOM: true }).decode(await file.arrayBuffer());
}

/** The file behind a handle, or null if it was deleted (outside the app) since the handle was got. */
async function fileOrNull(handle: FileHandleLike): Promise<FileLike | null> {
  try {
    return await handle.getFile();
  } catch (error) {
    if (isAbsent(error)) return null;
    throw error;
  }
}

function validSegment(segment: string): boolean {
  return segment !== '' && segment !== '.' && segment !== '..' && !/[\\/]/.test(segment);
}

/** Forward-slash relative paths only; nothing that could leave the book's folder. */
function parsePath(path: string): string[] {
  const segments = path.split('/');
  if (!segments.every(validSegment) || /^[A-Za-z]:/.test(path)) {
    throw new Error(`Invalid path: ${JSON.stringify(path)}`);
  }
  return segments;
}

function checkProjectId(id: string): void {
  if (!validSegment(id)) throw new Error(`Invalid project id: ${JSON.stringify(id)}`);
}


function safeFolderName(title: string): string {
  let name = title
    // eslint-disable-next-line no-control-regex
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '')
    .replace(/^[.\s]+|[.\s]+$/g, '');
  // Cut on code points (never half an emoji), then trim again: the cut may end on a dot or space.
  name = [...name].slice(0, 100).join('').replace(/[.\s]+$/, '');
  if (name === '') name = 'Untitled';
  return RESERVED_NAMES.test(name) ? `${name}_` : name;
}

export class LocalProvider implements StorageProvider {
  readonly id: ProviderId = 'local';
  private root: DirectoryHandleLike | null = null;

  constructor(private readonly options: LocalProviderOptions = {}) {}

  async connect(): Promise<void> {
    await this.guard(async () => {
      let handle = await this.options.handles?.load();
      if (!handle) {
        handle = await this.pickFolder();
        await this.options.handles?.save(handle);
      }
      if ((await handle.queryPermission(MODE)) !== 'granted') {
        // Only connect() asks: a permission prompt needs the writer's click.
        if ((await handle.requestPermission(MODE)) !== 'granted') {
          throw new AuthRequiredError('Permission to use the folder was not given');
        }
      }
      this.root = handle;
    });
  }

  isConnected(): boolean {
    return this.root !== null;
  }

  async listProjects(): Promise<ProjectRef[]> {
    return this.guard(async () => {
      const root = await this.rootHandle();
      const projects: ProjectRef[] = [];
      for await (const entry of root.values()) {
        if (entry.kind === 'directory' && !entry.name.startsWith('.')) {
          projects.push({ id: entry.name, title: entry.name });
        }
      }
      return projects;
    });
  }

  /** The folder name is the title made file-system safe, so the returned `title` is that name. */
  async createProject(title: string): Promise<ProjectRef> {
    return this.guard(async () => {
      const root = await this.rootHandle();
      const taken = new Set<string>();
      for await (const entry of root.values()) taken.add(entry.name.toLowerCase());
      const base = safeFolderName(title);
      let name = base;
      for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base} (${n})`;
      await root.getDirectoryHandle(name, { create: true });
      return { id: name, title: name };
    });
  }

  async list(project: ProjectRef): Promise<RemoteFile[]> {
    const folders = this.options.folders ?? SYNCED_FOLDERS;
    return this.guard(async () => {
      const book = await this.book(project);
      const files: RemoteFile[] = [];
      const add = async (path: string, handle: FileHandleLike) => {
        const file = await fileOrNull(handle);
        if (!file) return; // deleted outside the app since the folder was read
        files.push({
          path,
          revision: revisionOf(file),
          modified: new Date(file.lastModified).toISOString(),
        });
      };
      for await (const entry of book.values()) {
        if (entry.kind === 'file' && entry.name === 'project.json') {
          await add(entry.name, entry);
        } else if (entry.kind === 'directory' && folders.includes(entry.name)) {
          for await (const child of entry.values()) {
            // Files the app owns (.md and .fountain; .jpg and .png in images/ and trash/). Anything else in the folder (.DS_Store, swap files, a notes.txt) is left alone.
            if (child.kind === 'file' && syncedFileKind(`${entry.name}/${child.name}`, folders) !== null) {
              await add(`${entry.name}/${child.name}`, child);
            }
          }
        }
      }
      return files;
    });
  }

  async read(project: ProjectRef, path: string): Promise<{ text: string; revision: string }> {
    checkTextPath(path);
    return this.guard(async () => {
      const segments = parsePath(path);
      const book = await this.book(project);
      const handle = await this.findFile(book, segments);
      if (!handle) throw new FileMissingError(`No such file: ${path}`);
      const file = await this.fileOrMissing(handle, path);
      return { text: await textOf(file), revision: revisionOf(file) };
    });
  }

  /**
   * The API has no conditional write, so this is read-then-compare: check the
   * revision, stream into createWritable() (which writes a temporary file and swaps
   * it in on close, never keepExistingData, so a failure leaves the old content),
   * re-check the revision immediately before close(), and finally report the
   * revision actually on disk. The window left is the instant between that last
   * check and the swap inside close(); an outside save landing exactly there is lost.
   */
  async write(
    project: ProjectRef,
    path: string,
    text: string,
    ifRevision: string | null,
  ): Promise<{ revision: string }> {
    checkTextPath(path);
    return this.put(project, path, text, ifRevision);
  }

  async readBytes(project: ProjectRef, path: string): Promise<{ bytes: Uint8Array; revision: string }> {
    this.checkPicture(path);
    return this.guard(async () => {
      const book = await this.book(project);
      const handle = await this.findFile(book, parsePath(path));
      if (!handle) throw new FileMissingError(`No such file: ${path}`);
      const file = await this.fileOrMissing(handle, path);
      // Checked before the body is read: a large file put there by hand is never read whole.
      if (file.size > MAX_PICTURE_BYTES) throw new PictureTooLargeError(path, file.size);
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (bytes.byteLength > MAX_PICTURE_BYTES) throw new PictureTooLargeError(path, bytes.byteLength);
      return { bytes, revision: revisionOf(file) };
    });
  }

  /** As `write`, with the bytes written as they are. The folder keeps no content type: the extension says it. */
  async writeBytes(
    project: ProjectRef,
    path: string,
    bytes: Uint8Array,
    contentType: string,
    ifRevision: string | null,
  ): Promise<{ revision: string }> {
    checkPictureWrite(path, bytes, contentType);
    this.checkPicture(path);
    return this.put(project, path, bytes.slice(), ifRevision);
  }

  /** A picture path, and one this provider's folder list carries (an older build's does not). */
  private checkPicture(path: string): void {
    checkPicturePath(path);
    if (syncedFileKind(path, this.options.folders ?? SYNCED_FOLDERS) !== 'picture') {
      throw new Error(`Invalid path: ${JSON.stringify(path)}`);
    }
  }

  private async put(
    project: ProjectRef,
    path: string,
    data: string | Uint8Array<ArrayBuffer>,
    ifRevision: string | null,
  ): Promise<{ revision: string }> {
    return this.guard(async () => {
      const segments = parsePath(path);
      const book = await this.book(project);
      const existing = await this.findFile(book, segments);
      const found = existing && (await fileOrNull(existing));
      // A leftover empty file (a create cut off before its text was written) holds nothing: a create takes it over.
      const current = found && !(ifRevision === null && found.size === 0) ? revisionOf(found) : null;
      if (ifRevision === null ? current !== null : current !== ifRevision) {
        throw new ConflictError(`Revision mismatch for ${path}`);
      }

      const name = segments[segments.length - 1] as string;
      let dir = book;
      for (const segment of segments.slice(0, -1)) {
        dir = await dir.getDirectoryHandle(segment, { create: true });
      }
      // Creating makes an empty file at once, so a create is compared against that empty file.
      // A file deleted outside the app from here on is a conflict: the next pass looks again.
      const handle = await dir.getFileHandle(name, { create: true }).catch((error: unknown) => {
        throw isAbsent(error) ? new ConflictError(`${path} changed during the write`) : error;
      });
      const baseline = revisionOf(await this.fileOrConflict(handle, path));
      if (current === null && !baseline.endsWith('-0')) {
        throw new ConflictError(`Revision mismatch for ${path}`);
      }
      const expected = current ?? baseline;

      let writable: WritableLike | null = null;
      try {
        writable = await handle.createWritable();
        await writable.write(data);
        if (revisionOf(await this.fileOrConflict(handle, path)) !== expected) {
          throw new ConflictError(`Revision mismatch for ${path}`);
        }
        await writable.close();
        writable = null;
        const written = await fileOrNull(handle);
        // Written, then deleted outside the app at once: a revision nothing matches, so the next pass pushes again.
        return { revision: written ? revisionOf(written) : `gone-${crypto.randomUUID()}` };
      } catch (error) {
        await writable?.abort().catch(() => undefined);
        // Do not leave behind the empty file this call made, unless someone else took it over.
        if (current === null && !(error instanceof ConflictError)) {
          await dir.removeEntry(name).catch(() => undefined);
        }
        throw error;
      }
    });
  }

  /** Same read-then-compare as write; the window is between the re-check and removeEntry. */
  async remove(project: ProjectRef, path: string, ifRevision: string): Promise<void> {
    return this.guard(async () => {
      const segments = parsePath(path);
      const book = await this.book(project);
      const handle = await this.findFile(book, segments);
      if (!handle) return;
      const file = await fileOrNull(handle);
      if (!file) return;
      if (revisionOf(file) !== ifRevision) throw new ConflictError(`Revision mismatch for ${path}`);
      const dir = await this.findDirectory(book, segments.slice(0, -1));
      if (!dir) return;
      const again = await fileOrNull(handle);
      if (!again) return; // deleted outside the app meanwhile: done
      if (revisionOf(again) !== ifRevision) {
        throw new ConflictError(`Revision mismatch for ${path}`);
      }
      await dir.removeEntry(segments[segments.length - 1] as string).catch((error: unknown) => {
        if (!isAbsent(error)) throw error;
      });
    });
  }

  private async pickFolder(): Promise<DirectoryHandleLike> {
    if (this.options.pick) return this.options.pick();
    if (!isFolderStorageSupported()) throw new Error('Folder storage is not supported here');
    const picker = (
      window as unknown as {
        showDirectoryPicker(options: { mode: 'readwrite' }): Promise<DirectoryHandleLike>;
      }
    ).showDirectoryPicker;
    return picker.call(window, MODE);
  }

  /** The chosen folder, if permission to it is still granted. Never prompts. */
  private async rootHandle(): Promise<DirectoryHandleLike> {
    if (!this.root) {
      const stored = await this.options.handles?.load();
      if (!stored) throw new AuthRequiredError('No folder has been chosen');
      this.root = stored;
    }
    if ((await this.root.queryPermission(MODE)) !== 'granted') {
      throw new AuthRequiredError('Permission to use the folder has lapsed');
    }
    return this.root;
  }

  private async book(project: ProjectRef): Promise<DirectoryHandleLike> {
    checkProjectId(project.id);
    const root = await this.rootHandle();
    try {
      return await root.getDirectoryHandle(project.id);
    } catch (error) {
      if (isAbsent(error)) throw new RemoteGoneError(`Book folder ${project.id} no longer exists`);
      throw error;
    }
  }

  private async findDirectory(
    book: DirectoryHandleLike,
    segments: string[],
  ): Promise<DirectoryHandleLike | null> {
    let dir = book;
    for (const segment of segments) {
      try {
        dir = await dir.getDirectoryHandle(segment);
      } catch (error) {
        if (isAbsent(error)) return null;
        throw error;
      }
    }
    return dir;
  }

  private async findFile(
    book: DirectoryHandleLike,
    segments: string[],
  ): Promise<FileHandleLike | null> {
    const dir = await this.findDirectory(book, segments.slice(0, -1));
    if (!dir) return null;
    try {
      return await dir.getFileHandle(segments[segments.length - 1] as string);
    } catch (error) {
      if (isAbsent(error)) return null;
      throw error;
    }
  }

  private async fileOrConflict(handle: FileHandleLike, path: string): Promise<FileLike> {
    const file = await fileOrNull(handle);
    if (!file) throw new ConflictError(`${path} was deleted during the write`);
    return file;
  }

  private async fileOrMissing(handle: FileHandleLike, path: string): Promise<FileLike> {
    try {
      return await handle.getFile();
    } catch (error) {
      if (isAbsent(error)) throw new FileMissingError(`No such file: ${path}`);
      throw error;
    }
  }

  /** Maps the browser's own errors onto the provider's error classes. */
  private async guard<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (error) {
      switch (errorName(error)) {
        case 'NotAllowedError':
        case 'SecurityError':
          throw new AuthRequiredError(error instanceof Error ? error.message : 'Permission needed');
        case 'NotFoundError':
          throw new RemoteGoneError(error instanceof Error ? error.message : 'Folder is gone');
        default:
          throw error;
      }
    }
  }
}
