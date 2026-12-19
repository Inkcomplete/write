// The one module that builds and reads the paths of a book's files (plan constraint 5). A scene is
// manuscript/<id>.md in a novel and manuscript/<id>.fountain in a screenplay; a story bible entry is
// bible/<id>.md in every book; the trash keeps a file's extension (trash/<id>.md or .fountain).
// `scenePath` is used only to create a scene: every other operation on an existing scene goes by
// the file that exists (preflight F12), so a scene keeps the extension it was made with.
// A note event (step 5b) is notes/<id>.md: never a scene, entry or trash file (parsePath and
// splitBookPath return null for it), built and read only by notePath, isNotePath and noteIdOf.
// A picture (step 7, preflight F7) is images/<id>.<jpg|png>, and in the trash trash/<id>.<jpg|png>:
// never a text file (parsePath, splitBookPath and isNotePath say no to it), built and read only by
// picturePath, pictureTrashPath, isPicturePath and pictureExtOf.
// A word record (step 10, preflight F10) is stats/<device id>.json: counts, never the writer's text.
// Its grammar is STATS_PATH_RE of src/goals/stats.ts, read here only by isStatsPath; parsePath,
// splitBookPath, isNotePath and isPicturePath say no to it.
// A share record (step 11, preflight F12) is shares/<id>.md, the id 12 characters a-z or 0-9: the
// record of one shared copy (its link, never the writer's text), never deleted by the app. It is
// built and read only by sharePath, shareIdOf and isSharePath; parsePath, splitBookPath, isNotePath,
// isPicturePath and isStatsPath say no to it, and nothing else under shares/ is the app's.
// The world (Rule the World, plan D1) is three kinds of file under world/, each id 12 characters
// a-z or 0-9: world/<id>.md is a card's title and text, world/<id>.place.json its placing, and
// world/<id>.board.json a board. The path alone says which, so nothing has to be read to route a
// file. They are built and read only by cardTextPath, cardPlacingPath, boardFilePath, cardIdOf,
// placingIdOf, boardIdOf, isCardTextPath, isWorldRecordPath and inWorldFolder; parsePath,
// splitBookPath, isNotePath, isPicturePath, isStatsPath and isSharePath say no to them, and nothing
// else under world/ is the app's.
// The storyline board (Plotris) is three kinds of record under plot/, each id 12 characters a-z or
// 0-9: plot/<id>.column.json a column, plot/<id>.storyline.json a storyline and
// plot/<id>.happening.json a happening (src/plot/records.ts). They are built and read only by
// columnPath, storylinePath, happeningPath, plotRecordOf, isPlotRecordPath and inPlotFolder; every
// other reader here says no to them, and nothing else under plot/ is the app's.
import type { ProjectKind } from './types';
import { STATS_PATH_RE } from '../goals/stats';

export type SceneExt = 'md' | 'fountain';
export type BookArea = 'manuscript' | 'bible' | 'trash';
export interface BookPath {
  area: BookArea;
  id: string;
  ext: SceneExt;
}

/** The folders of a book, besides project.json at its top. */
export const BOOK_FOLDERS: readonly BookArea[] = ['manuscript', 'bible', 'trash'];

/** The trash folder: trash/<id>.<ext> for text, trash/<id>.<jpg|png> for pictures. */
export const TRASH_FOLDER: BookArea = 'trash';
/** The folder of the story bible's entries. */
export const BIBLE_FOLDER: BookArea = 'bible';

/** The folder of note event files (step 5b): notes/<id>.md, written once, never changed by the app. */
export const NOTE_FOLDER = 'notes';

/** The folder of picture files (step 7): images/<id>.<jpg|png>, written once, never changed by the app. */
export const PICTURE_FOLDER = 'images';

/** The two stored picture formats (preflight F9): JPEG and PNG, nothing else. */
export type PictureExt = 'jpg' | 'png';

/** The folder of the word records (step 10): stats/<device id>.json, one per device, each written by its device alone. */
export const STATS_FOLDER = 'stats';

/** The folder of the share records (step 11): shares/<id>.md, one per shared copy, never deleted by the app. */
export const SHARE_FOLDER = 'shares';

/** The folder of the world (Rule the World): cards' text, cards' placings and boards. */
export const WORLD_FOLDER = 'world';

/** The folder of the storyline board (Plotris): its columns, storylines and happenings. */
export const PLOT_FOLDER = 'plot';

/** The folders a storage provider lists and syncs: the book folders, notes, pictures, the word records, the share records, the world and the storyline board. */
export const SYNCED_FOLDERS: readonly string[] = [...BOOK_FOLDERS, NOTE_FOLDER, PICTURE_FOLDER, STATS_FOLDER, SHARE_FOLDER, WORLD_FOLDER, PLOT_FOLDER];

const PATH_RE = /^(manuscript|bible|trash)\/([^/]+)\.(md|fountain)$/;
const NOTE_RE = /^notes\/([^/.~#][^/]*)\.md$/;
const EXT_RE = /\.(md|fountain)$/;
/** The one grammar of a share record's path (step 11, F12); the group is the share's id. */
const SHARE_RE = /^shares\/([a-z0-9]{12})\.md$/;
/** The grammars of the world's three kinds of file (plan D1); the group is the card's or board's id. */
const CARD_TEXT_RE = /^world\/([a-z0-9]{12})\.md$/;
const CARD_PLACING_RE = /^world\/([a-z0-9]{12})\.place\.json$/;
const BOARD_FILE_RE = /^world\/([a-z0-9]{12})\.board\.json$/;
/** The one grammar of the storyline board's records; the groups are the id and the kind. */
const PLOT_RECORD_RE = /^plot\/([a-z0-9]{12})\.(column|storyline|happening)\.json$/;
/** The binding grammar (constraints.md, F7): `<id>` is exactly 12 characters a-z or 0-9; `<ext>` is jpg or png. */
const PICTURE_RE = /^(images|trash)\/[a-z0-9]{12}\.(jpg|png)$/;
/** A picture's path in images/ as a regular expression source, capturing its id and extension (for the picture line, src/project/pictures.ts). */
export const IMAGES_PATH_PATTERN = `${PICTURE_FOLDER}/([a-z0-9]{12})\\.(jpg|png)`;

/** The extension of the scenes a new file of this kind of book gets. */
export function sceneExt(kind: ProjectKind): SceneExt {
  return kind === 'screenplay' ? 'fountain' : 'md';
}

/** Where a new scene (or note page) of a book of this kind is created. */
export function scenePath(kind: ProjectKind, id: string): string {
  return manuscriptPath(id, sceneExt(kind));
}

/** A scene's (or note page's) path with a given extension: for a file that already has one, such as a scene coming back from the trash. */
export function manuscriptPath(id: string, ext: SceneExt): string {
  return `manuscript/${id}.${ext}`;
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

/** Where a note event file lives. */
export function notePath(id: string): string {
  return `${NOTE_FOLDER}/${id}.md`;
}

/** The id of a note event file (notes/<id>.md, not a hidden, backup or lock file, not in a sub-folder), or null. */
export function noteIdOf(path: string): string | null {
  return NOTE_RE.exec(path)?.[1] ?? null;
}

/** Whether the path is a note event file's. */
export function isNotePath(path: string): boolean {
  return noteIdOf(path) !== null;
}

/**
 * Whether the path is in the notes folder, a note event file or not (notes/x.fountain is listed and
 * synced too). Nothing there is ever a scene, entry or trash file: a conflict or a Drive duplicate
 * of such a path keeps the other text as a loose note (preflight F4, F5).
 */
export function inNoteFolder(path: string): boolean {
  return path.startsWith(`${NOTE_FOLDER}/`);
}

/** The text file inside a Markdown export's zip (a book with pictures, G8): `book.md` beside images/. */
export const MARKDOWN_ZIP_TEXT = 'book.md';

/** Where a picture lives. */
export function picturePath(id: string, ext: PictureExt): string {
  return `${PICTURE_FOLDER}/${id}.${ext}`;
}

/** Where a picture goes in the trash: same id, same extension. */
export function pictureTrashPath(id: string, ext: PictureExt): string {
  return `trash/${id}.${ext}`;
}

/** The extension of a picture file (images/ or trash/, a 12-character a-z0-9 id, not in a sub-folder), or null; any other name there (IMG_2041.jpg, a hidden or backup file) is not a picture. */
export function pictureExtOf(path: string): PictureExt | null {
  return (PICTURE_RE.exec(path)?.[2] as PictureExt | undefined) ?? null;
}

/** Whether the path is a picture file's, in images/ or in the trash. */
export function isPicturePath(path: string): boolean {
  return pictureExtOf(path) !== null;
}

/** Whether the path is a device's word record: stats/<id>.json with a 12-character a-z0-9 id, not in a sub-folder. Nothing else under stats/ is the app's. */
export function isStatsPath(path: string): boolean {
  return STATS_PATH_RE.test(path);
}

/** Where a share record lives. */
export function sharePath(id: string): string {
  return `${SHARE_FOLDER}/${id}.md`;
}

/** The id of a share record (shares/<id>.md with a 12-character a-z0-9 id, not in a sub-folder), or null for any other path. */
export function shareIdOf(path: string): string | null {
  return SHARE_RE.exec(path)?.[1] ?? null;
}

/** Whether the path is a share record's. Nothing else under shares/ is the app's. */
export function isSharePath(path: string): boolean {
  return shareIdOf(path) !== null;
}

/** Whether the path is in the shares folder, a share record or not: nothing there is ever a scene, an entry, a note or a trash file. */
export function inShareFolder(path: string): boolean {
  return path.startsWith(`${SHARE_FOLDER}/`);
}

/** Where a card's title and text live. */
export function cardTextPath(id: string): string {
  return `${WORLD_FOLDER}/${id}.md`;
}

/** Where a card's placing lives: its board, place, width, state, trash and lines. */
export function cardPlacingPath(id: string): string {
  return `${WORLD_FOLDER}/${id}.place.json`;
}

/** Where a board lives: its name, order, trash and areas. */
export function boardFilePath(id: string): string {
  return `${WORLD_FOLDER}/${id}.board.json`;
}

/** The id of a card's text file (world/<id>.md, a 12-character a-z0-9 id, not in a sub-folder), or null. */
export function cardIdOf(path: string): string | null {
  return CARD_TEXT_RE.exec(path)?.[1] ?? null;
}

/** The id of the card whose placing file this is (world/<id>.place.json), or null. */
export function placingIdOf(path: string): string | null {
  return CARD_PLACING_RE.exec(path)?.[1] ?? null;
}

/** The id of a board file (world/<id>.board.json), or null. */
export function boardIdOf(path: string): string | null {
  return BOARD_FILE_RE.exec(path)?.[1] ?? null;
}

/** Whether the path is a card's text file. */
export function isCardTextPath(path: string): boolean {
  return cardIdOf(path) !== null;
}

/** Whether the path is a world record: a card's placing file or a board file. */
export function isWorldRecordPath(path: string): boolean {
  return placingIdOf(path) !== null || boardIdOf(path) !== null;
}

/** Whether the path is in the world folder, a world file or not: nothing there is ever a scene, an entry, a note or a trash file. */
export function inWorldFolder(path: string): boolean {
  return path.startsWith(`${WORLD_FOLDER}/`);
}

/** The three kinds of record of the storyline board. */
export type PlotRecordKind = 'column' | 'storyline' | 'happening';

/** Where a column of the storyline board lives. */
export function columnPath(id: string): string {
  return `${PLOT_FOLDER}/${id}.column.json`;
}

/** Where a storyline (a row of the board) lives. */
export function storylinePath(id: string): string {
  return `${PLOT_FOLDER}/${id}.storyline.json`;
}

/** Where a happening (a card of the board) lives. */
export function happeningPath(id: string): string {
  return `${PLOT_FOLDER}/${id}.happening.json`;
}

/** The kind and id of a record of the storyline board (a 12-character a-z0-9 id, not in a sub-folder), or null for any other path. */
export function plotRecordOf(path: string): { kind: PlotRecordKind; id: string } | null {
  const m = PLOT_RECORD_RE.exec(path);
  return m ? { kind: m[2] as PlotRecordKind, id: m[1]! } : null;
}

/** Whether the path is a record of the storyline board. Nothing else under plot/ is the app's. */
export function isPlotRecordPath(path: string): boolean {
  return plotRecordOf(path) !== null;
}

/** Whether the path is in the plot folder, a record or not: nothing there is ever a scene, an entry, a note or a trash file. */
export function inPlotFolder(path: string): boolean {
  return path.startsWith(`${PLOT_FOLDER}/`);
}

/**
 * What a storage provider takes a path for, given the folders it lists: `project.json` or a book
 * file name in one of `folders` (but never in images/ or stats/) is text; a picture path is a
 * picture only when `folders` holds images/ (an older build's list has none: it sees no picture,
 * not even in the trash); a word record is text only when `folders` holds stats/ (a build before
 * step 10 sees none); a share record is text only when `folders` holds shares/ (a build before
 * step 11 sees none), and nothing else under shares/ is anything; a world file (a card's text,
 * a placing or a board) is text only when `folders` holds world/ (a build before Rule the World
 * sees none), and nothing else under world/ is anything; a record of the storyline board is text
 * only when `folders` holds plot/ (a build before the storyline board sees none), and nothing else
 * under plot/ is anything; anything else is null, and the provider neither lists nor touches it.
 */
export function syncedFileKind(path: string, folders: readonly string[] = SYNCED_FOLDERS): 'text' | 'picture' | null {
  if (path === 'project.json') return 'text';
  if (isPicturePath(path)) return folders.includes(PICTURE_FOLDER) ? 'picture' : null;
  const segments = path.split('/');
  if (segments[0] === STATS_FOLDER) return isStatsPath(path) && folders.includes(STATS_FOLDER) ? 'text' : null;
  if (segments[0] === SHARE_FOLDER) return isSharePath(path) && folders.includes(SHARE_FOLDER) ? 'text' : null;
  if (segments[0] === WORLD_FOLDER) return (isCardTextPath(path) || isWorldRecordPath(path)) && folders.includes(WORLD_FOLDER) ? 'text' : null;
  if (segments[0] === PLOT_FOLDER) return isPlotRecordPath(path) && folders.includes(PLOT_FOLDER) ? 'text' : null;
  if (segments.length !== 2 || segments[0] === PICTURE_FOLDER || !folders.includes(segments[0]!)) return null;
  return isBookFileName(segments[1]!) ? 'text' : null;
}

/** A file name the app owns in a synced folder; anything else there (.DS_Store, swap and lock files, text notes) is left alone. */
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
