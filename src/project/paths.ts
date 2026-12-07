// The one module that builds and reads the paths of a book's files (plan constraint 5). A scene is
// manuscript/<id>.md in a novel and manuscript/<id>.fountain in a screenplay; a story bible entry is
// bible/<id>.md in every book; the trash keeps a file's extension (trash/<id>.md or .fountain).
// `scenePath` is used only to create a scene: every other operation on an existing scene goes by
// the file that exists (preflight F12), so a scene keeps the extension it was made with.
import type { ProjectKind } from './types';

export type SceneExt = 'md' | 'fountain';
export type BookArea = 'manuscript' | 'bible' | 'trash';
export interface BookPath {
  area: BookArea;
  id: string;
  ext: SceneExt;
}

/** The folders of a book, besides project.json at its top. */
export const BOOK_FOLDERS: readonly BookArea[] = ['manuscript', 'bible', 'trash'];

const PATH_RE = /^(manuscript|bible|trash)\/([^/]+)\.(md|fountain)$/;
const EXT_RE = /\.(md|fountain)$/;

/** The extension of the scenes a new file of this kind of book gets. */
export function sceneExt(kind: ProjectKind): SceneExt {
  return kind === 'screenplay' ? 'fountain' : 'md';
}

/** Where a new scene (or note page) of a book of this kind is created. */
export function scenePath(kind: ProjectKind, id: string): string {
  return `manuscript/${id}.${sceneExt(kind)}`;
}

/** A trash copy's path. */
export function trashPath(id: string, ext: SceneExt): string {
  return `trash/${id}.${ext}`;
}

/** Where a story bible entry lives. */
export function biblePath(id: string): string {
  return `bible/${id}.md`;
}

/** Where a scene, story bible entry or trash file goes in the trash: same id, same extension. Throws for any other path. */
export function trashPathFor(path: string): string {
  const p = splitBookPath(path);
  if (!p) throw new Error(`Not a book file: ${JSON.stringify(path)}`);
  return `trash/${p.id}.${p.ext}`;
}

/**
 * Folder, id and extension of any file in a book folder with a book extension, or null. Lenient:
 * it also reads a Fountain file in bible/, which the app never writes (a zip import keeps it as it is).
 */
export function splitBookPath(path: string): BookPath | null {
  const m = PATH_RE.exec(path);
  return m ? { area: m[1] as BookArea, id: m[2]!, ext: m[3] as SceneExt } : null;
}

/** Folder, id and extension of a scene, story bible entry or trash file, or null for any other path. */
export function parsePath(path: string): BookPath | null {
  const p = splitBookPath(path);
  return p && !(p.area === 'bible' && p.ext !== 'md') ? p : null;
}

/** The two paths a scene's file can have, Markdown first. */
export function scenePaths(id: string): string[] {
  return [`manuscript/${id}.md`, `manuscript/${id}.fountain`];
}

/** The two paths a trash copy can have, Markdown first. */
export function trashPaths(id: string): string[] {
  return [`trash/${id}.md`, `trash/${id}.fountain`];
}

/** The same folder and extension with another id (a copy of the file). Throws for a path that is not a book file. */
export function pathWithId(path: string, id: string): string {
  const p = splitBookPath(path);
  if (!p) throw new Error(`Not a book file: ${JSON.stringify(path)}`);
  return `${p.area}/${id}.${p.ext}`;
}

/** A file name the app owns in a book folder; anything else there (.DS_Store, swap and lock files, notes) is left alone. */
export function isBookFileName(name: string): boolean {
  return EXT_RE.test(name) && !/^[.~#]/.test(name);
}

/** Whether the path ends in a book file extension (.md or .fountain), in any folder. */
export function hasBookExtension(path: string): boolean {
  return EXT_RE.test(path);
}

/** The book file extension a file name or path ends in, or null. */
export function bookExt(nameOrPath: string): SceneExt | null {
  return (EXT_RE.exec(nameOrPath)?.[1] as SceneExt | undefined) ?? null;
}

export const isManuscriptPath = (path: string): boolean => path.startsWith('manuscript/');
export const isBiblePath = (path: string): boolean => path.startsWith('bible/');
export const isTrashPath = (path: string): boolean => path.startsWith('trash/');
