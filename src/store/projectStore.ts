import Dexie from 'dexie';
import type { Table, Transaction } from 'dexie';
import { InkDb } from './db';
import type { FileRow, ProviderId, SceneIndexRow } from './db';
import { pictureDigest, PicturesDb, type PictureRow } from './picturesDb';
import { History, isBlankBody, isQuotaError, type SaveBudget } from '../history/history';
import { HistoryDb, type KeepReason, type TrashedRow, type Version } from '../history/historyDb';
import { raiseHistoryNotice } from '../history/notice';
import { ASSISTANT_GAP_MS, MANIFEST_GAP_MS, shouldKeepWhileWriting } from '../history/policy';
import { MAX_PICTURE_BYTES, PictureTooLargeError } from '../storage/types';
import { pictureExtOfBytes, pictureSizeOfBytes, pictureText, repointPictures, usesPicture, type PictureFile } from '../project/pictures';
import {
  beatsOf,
  cellKey,
  createManifest,
  labelsOf,
  MAX_CELL_LENGTH,
  STARTER_LABELS,
  parseManifest,
  serializeManifest,
  splitCellKey,
  authorOf,
  coverOf,
  picturesOf,
} from '../project/manifest';
import { bookLanguage, cleanDetail, detailsRecord, type DetailKey } from '../project/details';
import { GOAL_KEYS, goalsRecord, isGoalValue, type GoalsChange } from '../goals/goals';
import { isDay, localDay, type Day } from '../goals/days';
import { deviceOfStatsPath, emptyStats, parseStats, recordDelta, serializeStats, statsPath, type StatsFile } from '../goals/stats';
import { clearBook, WordictDb } from '../goals/wordictDb';
import type { BeatTemplate } from '../project/beats';
import { findNode, insertNode, removeNode, sceneIds, updateFolder } from '../project/binder';
import { isBibleText, parseBibleFile, serializeBibleFile } from '../project/bibleFile';
import { parseSceneFile, scenePage, serializeSceneFile } from '../project/sceneFile';
import { countWords } from '../project/wordCount';
import { scriptSceneTitle } from '../project/sceneTitle';
import {
  biblePath,
  inNoteFolder,
  isBiblePath,
  isManuscriptPath,
  isTrashPath,
  NOTE_FOLDER,
  noteIdOf,
  notePath,
  parsePath,
  pathWithId,
  sceneExt,
  scenePath,
  scenePaths,
  splitBookPath,
  trashPath,
  trashPathFor,
  trashPaths,
  BIBLE_FOLDER,
  TRASH_FOLDER,
  manuscriptPath,
  PICTURE_FOLDER,
  picturePath,
  pictureTrashPath,
  isPicturePath,
  isStatsPath,
  pictureExtOf,
  STATS_FOLDER,
  isSharePath,
  SHARE_FOLDER,
  shareIdOf,
  sharePath,
  cardIdOf,
  cardPlacingPath,
  cardTextPath,
  boardFilePath,
  boardIdOf,
  isCardTextPath,
  isWorldRecordPath,
  WORLD_FOLDER,
  isPlotRecordPath,
  PLOT_FOLDER,
  type PictureExt,
  type SceneExt,
} from '../project/paths';
import { isAppId, newId } from '../project/ids';
import { parseCardFile, serializeCardFile } from '../world/cardFile';
import { CARD_MAX_H, CARD_W, FREE_GAP, freeSpot, gridFrom } from '../world/layout';
import { buildWorld, cardsOn, isLive, type World } from '../world/model';
import { newBoardFile, newPlacing, parseWorldRecord, serializeWorldRecord } from '../world/records';
import { EPOCH, setReg } from '../world/registers';
import type { AreaRec, BoardFile, CardMeta, CardState, CardWidth, LineRec, Placing, Rect } from '../world/types';
import { readPlotRecords, type PlotRecords } from '../plot/model';
import * as plotOps from '../plot/ops';
import { PlotError, type PlotChange } from '../plot/ops';
import { carryOverFiles } from '../plot/carryOver';
import { serializePlotRecord } from '../plot/records';
import { pathOfPlotRecord } from '../plot/paths';
import type { StorylineColour } from '../plot/types';
import { wordsSum, filesOfNote, foldNotes, isForGood } from '../notes/fold';
import { parseNoteFile, serializeNoteFile } from '../notes/noteFile';
import type { NoteEvent } from '../notes/types';
import { latestTimeOf, parseShareFile, serializeShareRecord } from '../share/shareRecord';
import type { ShareRecord } from '../share/types';
import { mergeShareRecord } from '../sync/mergeShare';
import { BIBLE_TYPES, LABEL_COLOURS } from '../project/types';
import type {
  BibleMeta,
  BibleType,
  BinderNode,
  FolderLevel,
  Label,
  LabelColour,
  Manifest,
  PlotLine,
  PageKind,
  Picture,
  ProjectKind,
  SceneMeta,
  SceneStatus,
} from '../project/types';

export interface ProjectSummary {
  id: string;
  title: string;
  kind: ProjectKind;
  updated: string;
}

export interface SceneIndexEntry {
  id: string;
  title: string;
  synopsis: string;
  status: SceneStatus;
  pov: string;
  words: number;
  /** Label ids from the scene file (always filled in by `sceneIndex`). */
  labels?: string[];
  /** The writer's complete mark (always filled in by `sceneIndex`). */
  done?: boolean;
  /** 'note' for a note page (always filled in by `sceneIndex`). */
  page?: PageKind;
  /** The scene file's extension: 'fountain' in a screenplay (always filled in by `sceneIndex`). */
  ext?: SceneExt;
}

export type { ProviderId } from './db';

export interface SyncFile {
  path: string;
  text: string;
  localRev: number;
  remoteRev: string | null;
  dirty: boolean;
  baseText: string | null;
  /** The text of a push whose response was never recorded, if any. */
  pushing: string | null;
  /** When this device last wrote or pulled the text (FileRow.at); absent for a row from before step 8. */
  at?: number;
}

/** A picture file as a sync pass sees it: its digest stands for its content; the bytes are read apart. */
export interface PictureSyncFile {
  path: string;
  digest: string;
  size: number;
  localRev: number;
  remoteRev: string | null;
  dirty: boolean;
}

/** A picture deleted here whose remote file is still to be removed; `digest` is the picture's, when its bytes were here. */
export interface PictureSyncTombstone {
  path: string;
  remoteRev: string;
  digest?: string;
  /** Deleted for good, restored or emptied here (F4): the remote file goes with no trash copy to wait for. */
  forGood?: boolean;
}

/**
 * The remote revision of a tombstone left for a listed picture whose bytes never reached this
 * device (trashed here before its file arrived): no revision is known, so the pass reads the file.
 */
export const UNSEEN_PICTURE_REV = '';

export interface Conflict {
  path: string;
  localText: string;
  remoteText: string;
  remoteRev: string;
  detectedAt: string;
}

export class StorageUnavailableError extends Error {
  constructor(message = 'Browser storage is unavailable') {
    super(message);
    this.name = 'StorageUnavailableError';
  }
}

/** A book cannot be renamed to nothing. The message is the sentence shown to the writer. */
export class EmptyTitleError extends Error {
  constructor() {
    super('Give the book a title first.');
    this.name = 'EmptyTitleError';
  }
}

export class NotFoundError extends Error {
  constructor(message = 'Not found') {
    super(message);
    this.name = 'NotFoundError';
  }
}

/**
 * saveShare could not store a record's link, or that link's access, as the record's own: the
 * stored record holds another that the merge takes for the newer one. Nothing was written. The caller reads the list
 * again and tells the writer; its message names no link and nothing of the record.
 */
export class ShareNotSavedError extends Error {
  constructor() {
    super('The share record changed meanwhile and was not saved');
    this.name = 'ShareNotSavedError';
  }
}

/** A plot grid change names a plot line that is not in the book (removed by another tab or a sync). */
export class PlotLineNotFoundError extends NotFoundError {
  constructor(message = 'Plot line not found') {
    super(message);
    this.name = 'PlotLineNotFoundError';
  }
}

/** A plot grid change names a scene that is not in the binder (trashed, here or by a sync). */
export class SceneNotFoundError extends NotFoundError {
  constructor(message = 'Scene not found') {
    super(message);
    this.name = 'SceneNotFoundError';
  }
}

/** A plot grid note is longer than `MAX_CELL_LENGTH` (and longer than the note it replaces). */
export class CellTooLongError extends Error {
  constructor(message = `A plot grid note can be at most ${MAX_CELL_LENGTH} characters`) {
    super(message);
    this.name = 'CellTooLongError';
  }
}

/** A note event's file already exists: note files are written once and never changed (plan constraint 1). */
export class NoteExistsError extends Error {
  constructor(message = 'A note file with this id already exists') {
    super(message);
    this.name = 'NoteExistsError';
  }
}

const MANIFEST_PATH = 'project.json';

/** The most bytes of pictures a book may hold, in images/ and in the trash together (preflight F24), so that its zip opens again. */
export const MAX_BOOK_PICTURE_BYTES = 150_000_000;

/** Adding a picture would take the book's pictures past MAX_BOOK_PICTURE_BYTES. */
export class BookPicturesFullError extends Error {
  /** `trashHoldsPictures`: emptying the trash would make room, and the sentence says so (F21). */
  constructor(trashHoldsPictures = false) {
    super(`This book’s pictures have reached 150 MB, the trash included. ${trashHoldsPictures ? 'Empty the trash to make room.' : 'No more can be added for now.'}`);
    this.name = 'BookPicturesFullError';
  }
}

/** Replace picture…: History could not keep a text the replace would change, so nothing was changed. */
export class HistoryNotKeptError extends Error {
  constructor(path: string) {
    super(`The text of ${path} could not be kept in History`);
    this.name = 'HistoryNotKeptError';
  }
}

/** A picture to add: its bytes as they are to be stored (JPEG or PNG, already scaled), with its size in pixels. */
export interface NewPicture {
  bytes: Uint8Array;
  ext: PictureExt;
  width: number;
  height: number;
}

/** A use of a picture: the file whose text holds its line, and that file's title. */
export interface PictureUse {
  path: string;
  title: string;
}
/** The id of a scene file (manuscript/<id>.md or .fountain), else null. */
const sceneIdOf = (path: string): string | null => {
  const p = parsePath(path);
  return p?.area === 'manuscript' ? p.id : null;
};
/** What a file holds: decided by its folder, or for trash/ (which holds both) by its front matter. */
const kindOf = (path: string | null, text: string): 'scene' | 'bible' =>
  path && isBiblePath(path) ? 'bible' : path && isManuscriptPath(path) ? 'scene' : isBibleText(text) ? 'bible' : 'scene';

/** The title a file's version is listed under: the scene's or entry's own, the book's for project.json. */
function titleOfFile(path: string, text: string): string {
  try {
    if (path === MANIFEST_PATH) return parseManifest(text).title;
    if (isCardTextPath(path)) return parseCardFile(text).meta.title;
    if (kindOf(path, text) === 'bible') return parseBibleFile(text).meta.title;
    const { meta, body } = parseSceneFile(text);
    return parsePath(path)?.ext === 'fountain' && scenePage(meta) !== 'note' ? scriptSceneTitle(body, meta.title) : meta.title;
  } catch {
    return '';
  }
}

/** Whether trash file text `kept` already holds `text`: the same words, and for an entry its fields too. */
function sameTrashText(kept: string, text: string): boolean {
  if (!isBibleText(text)) return parseSceneFile(kept).body === parseSceneFile(text).body;
  if (!isBibleText(kept)) return false;
  const a = parseBibleFile(kept);
  const b = parseBibleFile(text);
  // Only the endings the app writes count as a side: “Mara (young)” is another title.
  const title = a.meta.title === b.meta.title || /^(.*) \((?:this device|other device|duplicate in Google Drive)\)$/.exec(a.meta.title)?.[1] === b.meta.title;
  return title && a.body === b.body && a.meta.type === b.meta.type && JSON.stringify(a.meta.aliases) === JSON.stringify(b.meta.aliases);
}
const now = () => new Date().toISOString();

/** Whether a raw entry of the picture list is picture `id`'s. */
const isEntryOf = (v: unknown, id: string): boolean => typeof v === 'object' && v !== null && (v as { id?: unknown }).id === id;

/** The id in a picture file's path. */
const unlistedId = (path: string): string => path.slice(path.indexOf('/') + 1, path.lastIndexOf('.'));

/** The entry a picture file gets when the list does not name it: no description, sizes unknown but its bytes. */
function unlisted(row: PictureRow): Picture {
  return { id: unlistedId(row.path), ext: pictureExtOf(row.path)!, description: '', width: 0, height: 0, bytes: row.size };
}

type FolderNode = Extract<BinderNode, { type: 'folder' }>;

/** The folder with `key` set, or taken out when `value` is undefined (an empty mark is not written). */
/**
 * A scene's, sketchpad's, entry's or card's file with its picture lines of `from` pointed at `to`
 * (Replace picture…), under its card or front matter as it is, `updated` set; null when its body
 * shows no such line. The body changes only in those lines' paths.
 */
function repointedFile(row: FileRow, from: PictureFile, to: PictureFile, updated: string): string | null {
  const card = cardIdOf(row.path);
  if (card !== null) {
    const { meta, body } = parseCardFile(row.text);
    const next = repointPictures(body, from, to);
    return next.count ? serializeCardFile({ ...meta, id: card, updated }, next.text) : null;
  }
  const p = parsePath(row.path);
  if (!p) return null;
  if (p.area === 'bible') {
    const { meta, body } = parseBibleFile(row.text);
    const next = repointPictures(body, from, to);
    return next.count ? serializeBibleFile({ ...meta, id: p.id, updated }, next.text) : null;
  }
  const { meta, body } = parseSceneFile(row.text);
  const next = repointPictures(body, from, to);
  return next.count ? serializeSceneFile({ ...meta, id: meta.id || p.id, updated }, next.text) : null;
}

function withField<K extends 'labels' | 'done' | 'labelNotes'>(f: FolderNode, key: K, value: FolderNode[K] | undefined): FolderNode {
  const next = { ...f };
  if (value === undefined) delete next[key];
  else next[key] = value;
  return next;
}

/** The folder without label `id` and its note. */
function withoutLabel(f: FolderNode, id: string): FolderNode {
  let next = f;
  if (f.labels?.includes(id)) {
    const labels = f.labels.filter((l) => l !== id);
    next = withField(next, 'labels', labels.length ? labels : undefined);
  }
  if (f.labelNotes && Object.hasOwn(f.labelNotes, id)) {
    const { [id]: _gone, ...notes } = f.labelNotes;
    next = withField(next, 'labelNotes', Object.keys(notes).length ? notes : undefined);
  }
  return next;
}

/** Words counted on one day, to add to this device's record (addCounted). */
export interface CountedDay {
  day: Day;
  /** Words put in, edit by edit (≥ 0). */
  added: number;
  /** Words taken out, edit by edit (≥ 0). */
  removed: number;
}

/** What addCounted did: wrote the record (as it now stands), found nothing to add, found the record unreadable, or found no book. */
export type AddCountedResult = { status: 'written'; file: StatsFile } | { status: 'nothing' } | { status: 'blocked' } | { status: 'gone' };

/**
 * How a write of the writer's text keeps the stored text first (step 8, constraint 1). With no
 * `keep`, the writing rule: a version when the body changes and none of the item was kept in the
 * last ten minutes (F2). `assistant` (Claude's change): whatever the ten minutes say, but at most
 * one such version of the item a minute (F11). `restore` and `replace`: always.
 */
export interface WriteOptions {
  keep?: Extract<KeepReason, 'assistant' | 'restore' | 'replace'>;
}

/**
 * How often a write looks again when the row moved on between keeping and writing (F1). After
 * that it writes all the same: history never stands between the writer and the save.
 */
const KEEP_TRIES = 4;

/** What a file in the trash is (F18): a text file's kind is read from its text; `picture` is a picture file. */
export type TrashKind = 'scene' | 'note-page' | 'entry' | 'picture' | 'copy' | 'card' | 'board';

/** One row of the trash list. */
export interface TrashItem {
  /** trash/<id>.<ext> */
  path: string;
  id: string;
  kind: TrashKind;
  /** A picture's is its description as this device remembers it, or empty when it does not know it (F19: shown as `Picture`). */
  title: string;
  /** When it was moved to the trash here or arrived in it by sync (ISO); null when this device has no record (F17: shown as `—`, sorted last). */
  trashedAt: string | null;
  /** 0 for a picture. */
  words: number;
  /** UTF-8 bytes of the file; a picture's bytes; a board's, the sum of its cards' text files. */
  bytes: number;
  /** A board's: how many cards went to the trash with it. */
  cards?: number;
}

/** Where a file restored from the trash went, for the sentence after it (section F). */
export interface TrashRestore {
  kind: 'scene' | 'bible' | 'picture' | 'card' | 'board';
  /** The id it has in the book now: a new one when `asNew`. */
  id: string;
  /** The path of the file in the book now. */
  restoredTo: string;
  /** A picture's is its description, empty when this device does not know it. */
  title: string;
  /**
   * `place`: back where it was (after its former neighbour, or first where it was first);
   * `end-of-folder`: the end of its former folder; `end-of-book`; `bible`: the story bible;
   * `pictures`: the book's pictures;
   * `already-there`: the book already held this text, or this picture, under this id, so only the trash copy went (F37).
   */
  where: 'place' | 'end-of-folder' | 'end-of-book' | 'bible' | 'pictures' | 'already-there' | 'board' | 'other-board' | 'new-board';
  /** The folder it is in now, and its title; null at the top of the book and for an entry. */
  folderId: string | null;
  folderTitle: string | null;
  /** True when the book already held other text, or another picture, under its id, so it came back as a new scene, entry or picture (F37, F4). */
  asNew: boolean;
  /**
   * A card's or a board's (Rule the World): the board it is on now, and its name. `board`: its own
   * board (a board: itself); `other-board`: its board is gone, so the first board, in free space;
   * `new-board`: there was no board, so a new one named `Restored cards`.
   */
  boardId?: string;
  boardTitle?: string;
  /** A card's, with `other-board` or `new-board`: its own board is in the trash (not gone for good). */
  ownBoardInTrash?: boolean;
}

/** What undoes a merge of boards: the cards' places before it and the area it made (empty when it made none). */
/** One card's change for placeCards; `was`: what it must be now for the change to apply. */
export interface CardChange {
  id: string;
  boardId?: string;
  x?: number;
  y?: number;
  width?: CardWidth;
  state?: CardState;
  sideworld?: string | null;
  onBoard?: string;
  was?: { boardId?: string; x?: number; y?: number; width?: CardWidth; state?: CardState };
}

export interface MergeUndo {
  fromId: string;
  intoId: string;
  areaId: string;
  /** Each card's place on `from` before the merge. */
  cards: { id: string; x: number; y: number }[];
  /** Each card's place on `into` after it: undoing moves back only a card still there. */
  to?: { id: string; x: number; y: number }[];
}

/** The world as stored: buildWorld's, the records that could be read (by card and by board id) and the cards' texts. */
interface WorldState {
  world: World;
  placings: Map<string, Placing>;
  boards: Map<string, BoardFile>;
  texts: Map<string, string>;
}

/** A new board with no name is named so; a card whose board is gone goes to a new board so named when there is no other. */
const UNTITLED_BOARD = 'Untitled board';
const RESTORED_BOARD = 'Restored cards';
/** A title or name is one line of at most this many characters; a line's label of at most LABEL_MAX (as src/world/records.ts reads them). */
const NAME_MAX = 200;
const LABEL_MAX = 40;
/** A Sideworld entry's id as a placing may hold it (src/world/records.ts). */
const ENTRY_REF = /^[^/\s]{1,200}$/;
/** Coordinates are whole numbers within this distance of 0 (src/world/records.ts). */
const COORD_LIMIT = 100_000;

/** `s` as one line (line breaks become spaces) of at most `max` characters. */
const oneLine = (s: string, max: number): string => [...s.replace(/\r\n|[\r\n\u2028\u2029]/g, ' ')].slice(0, max).join('');
/** A board's, area's or new card's name: one line, trimmed, at most NAME_MAX characters. */
const worldName = (s: string): string => oneLine(s.trim(), NAME_MAX).trim();
const coord = (n: number): number => (Number.isFinite(n) ? Math.min(COORD_LIMIT, Math.max(-COORD_LIMIT, Math.round(n))) : 0);
const worldRect = (r: Rect): Rect => ({ x: coord(r.x), y: coord(r.y), w: Math.max(0, coord(r.w)), h: Math.max(0, coord(r.h)) });
/**
 * A line set to `label` and `gone` now, by the rule of setReg: unchanged, the same line; changed,
 * stamped now or 1 ms after its own time. A line not there is a removed one at EPOCH.
 */
function withLine(prev: LineRec | undefined, label: string, gone: boolean): LineRec {
  const r = setReg({ v: { label: prev?.label ?? '', gone: prev?.gone ?? true }, at: prev?.at ?? EPOCH }, { label, gone });
  return { label: r.v.label, gone: r.v.gone, at: r.at, ...(prev?.extra ? { extra: prev.extra } : {}) };
}

/** An item removed from the trash on another device, whose text this device kept as a version (F6). */
export interface RemovedItem {
  itemId: string;
  /** The version that holds its text: pass it to `restoreRemoved`, or to `history.readVersion` for `View`. */
  versionId: string;
  title: string;
  kind: Exclude<TrashKind, 'picture'>;
  /** When this device removed its copy (ISO). */
  removedAt: string;
  words: number;
  bytes: number;
}

/** A path is not a file in the trash: nothing outside trash/ is ever deleted for good or restored from it (constraint 4). */
export class NotInTrashError extends Error {
  constructor(path: string) {
    super(`Not a file in the trash: ${JSON.stringify(path)}`);
    this.name = 'NotInTrashError';
  }
}

/** The title endings the app gives the extra copies it keeps in the trash (F18). */
const COPY_TITLE = / \((?:this device|other device|earlier copy|duplicate in Google Drive)\)$/;

/** A scene's, note page's or entry's file in the trash: trash/<id>.md or .fountain, never a picture. */
const textTrashOf = (path: string) => {
  const p = parsePath(path);
  return p?.area === 'trash' ? p : null;
};

/** A picture's file in the trash: trash/<id>.jpg or .png, by the path grammar of `paths.ts`. */
const isPictureTrash = (path: string): boolean => isTrashPath(path) && isPicturePath(path);

/** What a text file in the trash holds: a story bible entry (a Markdown file with an entry's card) or a scene. */
const trashHolds = (path: string, text: string): 'scene' | 'bible' => (parsePath(path)?.ext === 'md' && isBibleText(text) ? 'bible' : 'scene');

function trashKindOf(path: string, text: string): Exclude<TrashKind, 'picture'> {
  if (trashHolds(path, text) === 'bible') return COPY_TITLE.test(parseBibleFile(text).meta.title) ? 'copy' : 'entry';
  const { meta } = parseSceneFile(text);
  return COPY_TITLE.test(meta.title) ? 'copy' : scenePage(meta) === 'note' ? 'note-page' : 'scene';
}

const utf8Length = (text: string) => new TextEncoder().encode(text).length;

/** The outermost transaction this code runs in, or null. */
function rootTransaction(): Transaction | null {
  let t = Dexie.currentTransaction as Transaction | null | undefined;
  while (t?.parent) t = t.parent;
  return t ?? null;
}

/** The words of a scene, note page or entry file: what "keep before you replace" is about. */
const bodyOf = (text: string): string => parseSceneFile(text).body;

/** A file's row as a sync pass sees it. */
const syncFileOf = ({ path, text, localRev, remoteRev, dirty, baseText, pushing, at }: FileRow): SyncFile => ({
  path,
  text,
  localRev,
  remoteRev,
  dirty,
  // A row written by an older version may lack these fields.
  baseText: baseText ?? null,
  pushing: pushing ?? null,
  ...(at === undefined ? {} : { at }),
});

export class ProjectStore {
  readonly db: InkDb;
  /** The picture database (preflight F1): opened on first use, so a fault there never stops the text. */
  readonly pictureDb: PicturesDb;
  /** Earlier versions of the book's texts, on this device only (step 8, preflight F1): its own database, opened on first use. */
  readonly history: History;
  /**
   * Wordict's device-only database (step 10, preflight F3): the device id, promises and time by
   * place. Its own database, opened on first use, never synced or zipped.
   */
  readonly wordict: WordictDb;
  /** How long deleting a book waits for the Wordict database to clear its rows (tests shorten it). */
  wordictClearMs = 3000;
  /**
   * Records for the device-only `trashed` table (F3, F17), per transaction of the main database
   * that put the file in trash/: written once that transaction has committed, never inside it
   * (they are another database's).
   */
  private readonly trashedPending = new WeakMap<object, Map<string, TrashedRow>>();
  private lastStamp = 0;

  constructor(dbName = 'inkcomplete') {
    this.db = new InkDb(dbName);
    this.pictureDb = new PicturesDb(`${dbName}-pictures`);
    this.history = new History(new HistoryDb(`${dbName}-history`));
    this.wordict = new WordictDb(`${dbName}-wordict`);
  }

  /** Runs a transaction; Dexie wraps errors thrown inside it, so unwrap our own errors. */
  private async tx<T>(mode: 'r' | 'rw', tables: Table[], fn: () => Promise<T>): Promise<T> {
    const outermost = rootTransaction() === null;
    const seen: { root: Transaction | null } = { root: null };
    try {
      // An async function, as Dexie needs to see one to keep the transaction open across awaits.
      const result = await this.db.transaction(mode, tables, async () => {
        seen.root = rootTransaction();
        return fn();
      });
      if (outermost && seen.root) await this.writeTrashed(seen.root);
      return result;
    } catch (e) {
      const inner = (e as { inner?: unknown }).inner;
      throw inner instanceof NotFoundError ||
        inner instanceof NotInTrashError ||
        inner instanceof CellTooLongError ||
        inner instanceof NoteExistsError ||
        inner instanceof BookPicturesFullError ||
        inner instanceof PlotError
        ? inner
        : e;
    }
  }

  /** A time for a file row's `at`: now, and always after the last one given. */
  private stamp(): number {
    this.lastStamp = Math.max(Date.now(), this.lastStamp + 1);
    return this.lastStamp;
  }

  /**
   * Notes, inside a transaction, where and when a file went to the trash. `arrival` is a file that
   * simply appeared in trash/ (pulled, or an extra copy): it never replaces what a trashing in the
   * same transaction said.
   */
  private noteTrashed(row: TrashedRow, arrival = false): void {
    const root = rootTransaction();
    if (!root) return;
    let rows = this.trashedPending.get(root);
    if (!rows) this.trashedPending.set(root, (rows = new Map()));
    const key = `${row.projectId}/${row.path}`;
    if (!arrival || !rows.has(key)) rows.set(key, row);
  }

  /** Writes the `trashed` records a committed transaction left. Never throws: the trash does not depend on them. */
  private async writeTrashed(root: object): Promise<void> {
    const rows = this.trashedPending.get(root);
    if (!rows?.size) return;
    this.trashedPending.delete(root);
    try {
      await this.history.db.trashed.bulkPut([...rows.values()]);
    } catch (e) {
      console.error(e);
    }
  }

  /** Drops the `trashed` records of files that left the trash. Never throws. */
  private async forgetTrashed(projectId: string, paths: string[]): Promise<void> {
    if (!paths.length) return;
    try {
      await this.history.db.trashed.bulkDelete(paths.map((path) => [projectId, path] as [string, string]));
    } catch (e) {
      console.error(e);
    }
  }

  async open(): Promise<void> {
    try {
      await this.db.open();
    } catch (cause) {
      throw new StorageUnavailableError(cause instanceof Error ? cause.message : undefined);
    }
  }

  async listProjects(): Promise<ProjectSummary[]> {
    const rows = await this.db.projects.toArray();
    return rows.sort((a, b) => (a.updated < b.updated ? 1 : a.updated > b.updated ? -1 : 0));
  }

  async createProject(title: string, kind: ProjectKind): Promise<Manifest> {
    const m = createManifest(title, kind);
    await this.tx('rw', [this.db.projects, this.db.files], async () => {
      await this.putManifest(m.id, m);
    });
    return m;
  }

  async deleteProject(projectId: string): Promise<void> {
    const { db } = this;
    await this.tx('rw', [db.projects, db.files, db.sceneIndex, db.tombstones, db.conflicts, db.bindings], async () => {
      await db.files.where('projectId').equals(projectId).delete();
      await db.sceneIndex.where('projectId').equals(projectId).delete();
      await db.tombstones.where('projectId').equals(projectId).delete();
      await db.conflicts.where('projectId').equals(projectId).delete();
      await db.bindings.delete(projectId);
      await db.projects.delete(projectId);
    });
    // Then its pictures: a book is never left half deleted with its text gone and its pictures listed.
    // Should the picture database be out of reach, the book is deleted all the same and the delete
    // does not report a failure (3a M7): the rows left are invisible, and a later download of the
    // book under this id clears them first (openRemoteProject).
    try {
      await this.clearPictures(projectId);
    } catch (e) {
      console.error(e);
    }
    // Then its history, the same way: the book is deleted whether or not that database can be reached.
    try {
      await this.history.deleteBook(projectId);
    } catch (e) {
      console.error(e);
    }
    // Then what Wordict kept about it on this device (promises, excuses, time): best effort, and
    // waited for only so long. A Wordict database that never answers does not keep this call (and
    // the failure clean-ups that use it) from returning: the book is already gone, and the clearing
    // goes on by itself if the database answers later.
    const cleared = clearBook(this.wordict, projectId).then(
      () => true,
      (e) => (console.error(e), true),
    );
    let timer: ReturnType<typeof setTimeout> | undefined;
    const waited = new Promise<false>((resolve) => (timer = setTimeout(() => resolve(false), this.wordictClearMs)));
    if (!(await Promise.race([cleared, waited]))) console.error('The Wordict database did not answer while a book was deleted; its rows for the book are cleared when it does.');
    clearTimeout(timer);
  }

  async loadManifest(projectId: string): Promise<Manifest> {
    const row = await this.db.files.get([projectId, MANIFEST_PATH]);
    if (!row) throw new NotFoundError(`Project ${projectId} not found`);
    return parseManifest(row.text);
  }

  /** Upserts the project row as well as project.json. */
  async saveManifest(projectId: string, m: Manifest): Promise<void> {
    await this.tx('rw', [this.db.projects, this.db.files], async () => {
      await this.putManifest(projectId, m);
    });
  }

  /**
   * Read-modify-write of the binder in one transaction, so a change made from
   * a stale copy cannot erase nodes added since. A change that returns the
   * same tree (for example because its node is gone) writes nothing.
   */
  async updateBinder(projectId: string, change: (binder: BinderNode[]) => BinderNode[]): Promise<void> {
    await this.tx('rw', [this.db.projects, this.db.files], async () => {
      const m = await this.loadManifest(projectId);
      const binder = change(m.binder);
      if (binder !== m.binder) await this.putManifest(projectId, { ...m, binder });
    });
  }

  // ---- Plot grid: plot lines, cells and beats in project.json, each change one read-modify-write. ----

  /**
   * Read-modify-write of the whole manifest in one transaction. `change` is pure; returning the
   * same object writes nothing. Notes of scenes not in the binder are kept as they are.
   * Resolves whether it wrote.
   */
  private async updateManifest(projectId: string, change: (m: Manifest) => Manifest): Promise<boolean> {
    return this.tx('rw', [this.db.projects, this.db.files], async () => {
      const m = await this.loadManifest(projectId);
      const next = change(m);
      if (next === m) return false;
      await this.putManifest(projectId, next);
      return true;
    });
  }

  /** Appends a plot line. The title is trimmed; an empty one becomes “Plot line N”, with N not taken yet. */
  async addPlotLine(projectId: string, title = ''): Promise<PlotLine> {
    const line: PlotLine = { id: newId(), title: title.trim() };
    await this.updateManifest(projectId, (m) => {
      if (!line.title) {
        const taken = new Set(m.plotLines.map((p) => p.title));
        let n = m.plotLines.length + 1;
        while (taken.has(`Plot line ${n}`)) n++;
        line.title = `Plot line ${n}`;
      }
      return { ...m, plotLines: [...m.plotLines, line] };
    });
    return line;
  }

  /** Renames a plot line (trimmed). An empty title, or a line that is gone, changes nothing. Resolves whether it wrote. */
  async renamePlotLine(projectId: string, id: string, title: string): Promise<boolean> {
    const name = title.trim();
    return this.updateManifest(projectId, (m) =>
      name && m.plotLines.some((p) => p.id === id && p.title !== name)
        ? { ...m, plotLines: m.plotLines.map((p) => (p.id === id ? { ...p, title: name } : p)) }
        : m,
    );
  }

  /** Moves a plot line to `toIndex` (clamped to the list); a line that is gone changes nothing. Resolves whether it wrote. */
  async movePlotLine(projectId: string, id: string, toIndex: number): Promise<boolean> {
    return this.updateManifest(projectId, (m) => {
      const from = m.plotLines.findIndex((p) => p.id === id);
      const to = Math.max(0, Math.min(m.plotLines.length - 1, Math.trunc(toIndex)));
      if (from < 0 || from === to) return m;
      const plotLines = m.plotLines.filter((p) => p.id !== id);
      plotLines.splice(to, 0, m.plotLines[from]!);
      return { ...m, plotLines };
    });
  }

  /** Removes a plot line and all of its cells. Resolves whether it wrote. */
  async removePlotLine(projectId: string, id: string): Promise<boolean> {
    return this.updateManifest(projectId, (m) => {
      if (!m.plotLines.some((p) => p.id === id)) return m;
      const cells = Object.fromEntries(Object.entries(m.cells).filter(([key]) => splitCellKey(key)?.plotLineId !== id));
      return { ...m, plotLines: m.plotLines.filter((p) => p.id !== id), cells };
    });
  }

  /**
   * Sets the note where plot line `plotLineId` meets scene `sceneId`, trimmed; an empty text removes
   * it. Writing nothing, it throws PlotLineNotFoundError or SceneNotFoundError (both NotFoundError)
   * if the plot line or the scene is not in the book (a trashed scene is not in the binder; its
   * cells stay in the file untouched), and CellTooLongError for a note over MAX_CELL_LENGTH that is
   * also longer than the note there now (a merged note may be shortened step by step).
   * Resolves whether it wrote.
   */
  async setCell(projectId: string, sceneId: string, plotLineId: string, text: string): Promise<boolean> {
    const value = text.trim();
    return this.updateManifest(projectId, (m) => {
      if (!m.plotLines.some((p) => p.id === plotLineId)) throw new PlotLineNotFoundError(`Plot line ${plotLineId} not found`);
      if (!sceneIds(m.binder).includes(sceneId)) throw new SceneNotFoundError(`Scene ${sceneId} not found`);
      const key = cellKey(sceneId, plotLineId);
      const current = Object.hasOwn(m.cells, key) ? m.cells[key]! : '';
      if (current === value) return m;
      if (value.length > MAX_CELL_LENGTH && value.length > current.length) throw new CellTooLongError();
      const cells = { ...m.cells };
      if (value) cells[key] = value;
      else delete cells[key];
      return { ...m, cells };
    });
  }

  /** Chooses the beat template (null for none). The beats set so far are kept (plan D2). Resolves whether it wrote. */
  async setBeatTemplate(projectId: string, id: BeatTemplate['id'] | null): Promise<boolean> {
    return this.updateManifest(projectId, (m) => (m.beatTemplate === id ? m : { ...m, beatTemplate: id }));
  }

  /**
   * Sets a screenplay's author (trimmed; empty removes the key). A novel never has one. Resolves
   * whether it wrote.
   */
  async setAuthor(projectId: string, author: string): Promise<boolean> {
    const next = author.trim();
    return this.updateManifest(projectId, (m) => {
      if (m.kind !== 'screenplay' || (authorOf(m) ?? '') === next) return m;
      const { author: _old, ...rest } = m;
      return next === '' ? rest : { ...rest, author: next };
    });
  }

  /**
   * Sets one of a novel's details (step 9, preflight F14): an ordinary edit of project.json. The
   * value is stored as cleanDetail gives it; an empty one removes the key, and removes `details`
   * when that leaves nothing in it (a book that never filled a detail in is never written). A
   * language that is not a well-formed language code is not saved (F15), and one that is, is saved in
   * its usual case (en-GB); an ISBN is saved as typed (F36). Other
   * keys of `details` are kept. A screenplay has no details. Resolves whether it wrote.
   */
  async setDetail(projectId: string, key: DetailKey, value: string): Promise<boolean> {
    let next = cleanDetail(key, value);
    if (key === 'language' && next !== '') {
      // Only a well-formed code, kept in its usual case (en-GB) however it was typed.
      const tag = bookLanguage(next);
      if (tag === null) return false;
      next = tag;
    }
    return this.updateManifest(projectId, (m) => {
      if (m.kind !== 'novel') return m;
      const old = detailsRecord(m) ?? {};
      const had = Object.hasOwn(old, key);
      if (next === '' ? !had : old[key] === next) return m;
      const { [key]: _old, ...others } = old;
      if (next !== '') return { ...m, details: { ...old, [key]: next } };
      if (Object.keys(others).length) return { ...m, details: others };
      const { details: _details, ...rest } = m;
      return rest;
    });
  }

  /**
   * Changes the book's goals (step 10, preflight F13): an ordinary edit of project.json, for a novel
   * and a screenplay alike. A key `change` leaves out is not touched, so a goal set on another
   * device and pulled meanwhile stays; null removes a key, and removing the last one removes
   * `goals` (a book that never set a goal is never written). `dailySince` becomes `today` whenever
   * the daily goal changes and goes when it goes; given alone, with a daily goal standing, it is the
   * day the word debt was cleared. Other keys of `goals` are kept. A value this version would not
   * read back (isGoalValue) throws RangeError and writes nothing. Resolves whether it wrote.
   */
  async setGoals(projectId: string, change: GoalsChange, today: Day = localDay(new Date())): Promise<boolean> {
    if (!isDay(today)) throw new RangeError(`Not a day: ${JSON.stringify(today)}`);
    for (const key of GOAL_KEYS) {
      const value = change[key];
      if (value !== undefined && value !== null && !isGoalValue(key, value)) throw new RangeError(`Not a ${key} a book can keep: ${JSON.stringify(value)}`);
    }
    return this.updateManifest(projectId, (m) => {
      const old = goalsRecord(m) ?? {};
      const next: Record<string, unknown> = { ...old };
      for (const key of ['target', 'deadline', 'daily'] as const) {
        const value = change[key];
        if (value === null) delete next[key];
        else if (value !== undefined) next[key] = value;
      }
      if (!Object.hasOwn(next, 'daily')) delete next.dailySince;
      else if (next.daily !== old.daily) next.dailySince = today;
      else if (change.dailySince !== undefined) next.dailySince = change.dailySince;
      if (JSON.stringify(next) === JSON.stringify(old)) return m;
      if (Object.keys(next).length) return { ...m, goals: next };
      const { goals: _goals, ...rest } = m;
      return rest;
    });
  }

  /**
   * Renames a novel (step 9, preflight F2): the trimmed title goes into project.json and the book's
   * row, so every list and heading follows. An empty title throws EmptyTitleError. A screenplay is
   * not renamed. Resolves whether it wrote.
   */
  async setTitle(projectId: string, title: string): Promise<boolean> {
    const next = title.trim();
    if (next === '') throw new EmptyTitleError();
    return this.updateManifest(projectId, (m) => (m.kind !== 'novel' || m.title === next ? m : { ...m, title: next }));
  }

  /** Sets a scene's beat (null clears it). Throws SceneNotFoundError if the scene is not in the binder. Resolves whether it wrote. */
  async setBeat(projectId: string, sceneId: string, beatId: string | null): Promise<boolean> {
    return this.updateManifest(projectId, (m) => {
      if (!sceneIds(m.binder).includes(sceneId)) throw new SceneNotFoundError(`Scene ${sceneId} not found`);
      const beats = { ...beatsOf(m) };
      if ((Object.hasOwn(beats, sceneId) ? beats[sceneId] : null) === beatId) return m;
      if (beatId === null) delete beats[sceneId];
      else beats[sceneId] = beatId;
      return { ...m, beats };
    });
  }

  // ---- Labels and complete marks. The label list and folder marks live in project.json, a scene's
  // marks in its own file; each change is one read-modify-write that says whether it wrote. ----

  /** The book's label list as stored, the starters when the book has none yet (written on the first change). */
  private static labelList(m: Manifest): Label[] {
    return m.labels ?? STARTER_LABELS.map((l) => ({ ...l }));
  }

  /**
   * Adds a label at the end of the list. The title is trimmed; an empty one becomes “New label”.
   * Without a colour it takes the first colour no label has yet, else grey.
   */
  async addLabel(projectId: string, title = '', colour?: LabelColour): Promise<Label> {
    const label: Label = { id: newId(), title: title.trim() || 'New label', colour: colour ?? 'grey' };
    await this.updateManifest(projectId, (m) => {
      const list = ProjectStore.labelList(m);
      if (!colour) {
        const used = new Set(labelsOf(m).map((l) => l.colour));
        label.colour = LABEL_COLOURS.find((c) => !used.has(c)) ?? 'grey';
      }
      return { ...m, labels: [...list, label] };
    });
    return label;
  }

  /** Renames a label (trimmed). An empty title, or a label that is gone, changes nothing. */
  async renameLabel(projectId: string, id: string, title: string): Promise<boolean> {
    const name = title.trim();
    return this.updateManifest(projectId, (m) => {
      const list = ProjectStore.labelList(m);
      if (!name || !list.some((l) => l.id === id && l.title !== name)) return m;
      return { ...m, labels: list.map((l) => (l.id === id ? { ...l, title: name } : l)) };
    });
  }

  /** Gives a label another colour; a label that is gone changes nothing. */
  async setLabelColour(projectId: string, id: string, colour: LabelColour): Promise<boolean> {
    return this.updateManifest(projectId, (m) => {
      const list = ProjectStore.labelList(m);
      if (!list.some((l) => l.id === id && l.colour !== colour)) return m;
      return { ...m, labels: list.map((l) => (l.id === id ? { ...l, colour } : l)) };
    });
  }

  /**
   * Deletes a label and, in the same write, takes it and its notes off every folder. Scene files
   * keep the id (it is no longer shown): rewriting them would race the open editor and sync, and
   * the id comes back into view if a sync keeps the label.
   */
  async removeLabel(projectId: string, id: string): Promise<boolean> {
    return this.updateManifest(projectId, (m) => {
      const list = ProjectStore.labelList(m);
      if (!list.some((l) => l.id === id)) return m;
      const strip = (nodes: BinderNode[]): BinderNode[] =>
        nodes.map((n) => (n.type === 'folder' ? withoutLabel({ ...n, children: strip(n.children) }, id) : n));
      return { ...m, labels: list.filter((l) => l.id !== id), binder: strip(m.binder) };
    });
  }

  /**
   * Puts label `labelId` on a chapter or scene (`on`), or takes it off. A folder is marked in
   * project.json, a scene in its own file (text and card untouched). Throws NotFoundError if the
   * folder is not in the binder or the scene file is gone, writing nothing.
   */
  async setLabel(projectId: string, nodeId: string, labelId: string, on: boolean): Promise<boolean> {
    const apply = (labels: string[] | undefined): string[] | undefined => {
      const has = labels?.includes(labelId) ?? false;
      if (has === on) return labels;
      const next = on ? [...(labels ?? []), labelId] : labels!.filter((l) => l !== labelId);
      return next;
    };
    return this.markNode(
      projectId,
      nodeId,
      (f) => {
        const labels = apply(f.labels);
        return labels === f.labels ? f : withField(f, 'labels', labels!.length ? labels : undefined);
      },
      (meta) => {
        const labels = apply(meta.labels);
        return labels === meta.labels ? null : { labels: labels!.length ? labels : undefined };
      },
    );
  }

  /** Marks a chapter or scene complete or not complete (the writer's own mark, separate from status). As setLabel otherwise. */
  async setDone(projectId: string, nodeId: string, done: boolean): Promise<boolean> {
    return this.markNode(
      projectId,
      nodeId,
      (f) => ((f.done === true) === done ? f : withField(f, 'done', done || undefined)),
      (meta) => ((meta.done === true) === done ? null : { done: done || undefined }),
    );
  }

  /**
   * Turns a scene into a note page ('note') or a note page into a scene ('text'). The text and card
   * are written back as they are. NotFoundError if the file is gone; false when it already is that kind.
   */
  async setPageKind(projectId: string, sceneId: string, page: PageKind): Promise<boolean> {
    return this.updateScene(projectId, sceneId, (meta) =>
      (meta.page === 'note') === (page === 'note') ? null : { page: page === 'note' ? 'note' : undefined },
    );
  }

  /**
   * Gives a scene or note page a new title (the binder row's Rename), the same field the scene
   * card's title edits; text and the rest of the card are written back as they are. NotFoundError
   * if the file is gone; false when it already has that title.
   */
  async setSceneTitle(projectId: string, sceneId: string, title: string): Promise<boolean> {
    return this.updateScene(projectId, sceneId, (meta) => (meta.title === title ? null : { title }));
  }

  /** Sets the note for label `labelId` on folder `folderId` (trimmed; empty removes it). NotFoundError if the folder is gone. */
  async setFolderLabelNote(projectId: string, folderId: string, labelId: string, text: string): Promise<boolean> {
    const value = text.trim();
    return this.updateManifest(projectId, (m) => {
      if (findNode(m.binder, folderId)?.node.type !== 'folder') throw new NotFoundError(`Folder ${folderId} not found`);
      const binder = updateFolder(m.binder, folderId, (f) => {
        const notes = { ...f.labelNotes };
        if ((notes[labelId] ?? '') === value) return f;
        if (value) notes[labelId] = value;
        else delete notes[labelId];
        return withField(f, 'labelNotes', Object.keys(notes).length ? notes : undefined);
      });
      return binder === m.binder ? m : ProjectStore.withFolderMarks(m, binder);
    });
  }

  /**
   * The manifest with a binder whose folder marks changed. The label list is written with the first
   * one (the starters, in an older book): sync takes a project.json without the list, next to one
   * with it, for one rebuilt by an older version of the app, which drops folder marks (mergeManifest).
   */
  private static withFolderMarks(m: Manifest, binder: BinderNode[]): Manifest {
    return { ...m, binder, labels: ProjectStore.labelList(m) };
  }

  /** A mark on a folder (in project.json) or on a scene (in its file). */
  private async markNode(
    projectId: string,
    nodeId: string,
    folder: (f: Extract<BinderNode, { type: 'folder' }>) => Extract<BinderNode, { type: 'folder' }>,
    scene: (meta: SceneMeta) => Partial<SceneMeta> | null,
  ): Promise<boolean> {
    if (await this.sceneRow(projectId, nodeId)) return this.updateScene(projectId, nodeId, scene);
    return this.updateManifest(projectId, (m) => {
      if (findNode(m.binder, nodeId)?.node.type !== 'folder') throw new NotFoundError(`Node ${nodeId} not found`);
      const binder = updateFolder(m.binder, nodeId, folder);
      return binder === m.binder ? m : ProjectStore.withFolderMarks(m, binder);
    });
  }

  /**
   * Read-modify-write of a scene's card in one transaction; `change` returns the fields to change,
   * or null for none (nothing written). The text is written back as it is. NotFoundError if the file is gone.
   */
  private async updateScene(projectId: string, sceneId: string, change: (meta: SceneMeta) => Partial<SceneMeta> | null): Promise<boolean> {
    return this.tx('rw', [this.db.projects, this.db.files, this.db.sceneIndex], async () => {
      const row = await this.sceneRow(projectId, sceneId);
      if (!row) throw new NotFoundError(`Scene ${sceneId} not found`);
      const { meta, body } = parseSceneFile(row.text);
      const fields = change(meta);
      if (!fields) return false;
      const next: SceneMeta = { ...meta, ...fields, updated: now() };
      for (const key of ['labels', 'done', 'page'] as const) if (next[key] === undefined) delete next[key];
      await this.putFile(projectId, row.path, serializeSceneFile(next, body));
      await this.db.projects.update(projectId, { updated: next.updated });
      return true;
    });
  }

  /** The kind of book (from its project.json; a novel if it cannot be read). Reads the files table only. */
  private async bookKind(projectId: string): Promise<ProjectKind> {
    const row = await this.db.files.get([projectId, MANIFEST_PATH]);
    try {
      return row ? parseManifest(row.text).kind : 'novel';
    } catch {
      return 'novel';
    }
  }

  /**
   * The file of scene `sceneId`, whichever extension it has (preflight F12). A book holding both
   * <id>.md and <id>.fountain is corrupt (F22): the file of the book's kind is the scene, and the
   * other is never touched. Reads the files table only, so it can run in any transaction over it.
   */
  private async sceneRow(projectId: string, sceneId: string): Promise<FileRow | undefined> {
    const rows = (await Promise.all(scenePaths(sceneId).map((p) => this.db.files.get([projectId, p])))).filter(
      (r): r is FileRow => r !== undefined,
    );
    if (rows.length < 2) return rows[0];
    const own = scenePath(await this.bookKind(projectId), sceneId);
    return rows.find((r) => r.path === own) ?? rows[0];
  }

  /**
   * Whether `path` is the scene's own file, or becomes it once written: any path but a scene
   * file; a scene file with the book's extension; or one of the other extension when the scene
   * has no file of the book's own (F22). A twin beside the scene's own file is not: it is carried,
   * never shown as the scene nor written from it.
   */
  async isSceneFile(projectId: string, path: string): Promise<boolean> {
    const p = parsePath(path);
    if (p?.area !== 'manuscript') return true;
    const own = scenePath(await this.bookKind(projectId), p.id);
    return path === own || !(await this.db.files.get([projectId, own]));
  }

  /** The paths of every file of a book, without reading their text. */
  async filePaths(projectId: string): Promise<string[]> {
    return (await this.db.files.where('projectId').equals(projectId).primaryKeys()).map((key) => key[1]);
  }

  async listFiles(projectId: string): Promise<{ path: string; text: string }[]> {
    const rows = await this.db.files.where('projectId').equals(projectId).toArray();
    return rows.map(({ path, text }) => ({ path, text }));
  }

  /** Every file under notes/ of the book, readable as a note event or not (preflight F29: a key range, no path literal). */
  async listNoteFiles(projectId: string): Promise<{ path: string; text: string }[]> {
    const rows = await this.db.files
      .where('[projectId+path]')
      .between([projectId, `${NOTE_FOLDER}/`], [projectId, `${NOTE_FOLDER}/\uffff`])
      .toArray();
    return rows.map(({ path, text }) => ({ path, text }));
  }

  /**
   * The book's word records (step 10, preflight F10): every stats/<device id>.json this device
   * holds, its own and those pulled from the writer's storage, by path. A record that cannot be
   * read, or that names another device than its path does, is left out of `files` and named in
   * `unreadable`; it is never changed. Reads only; a book with no record has none and gains no file.
   */
  async readStats(projectId: string): Promise<{ files: StatsFile[]; unreadable: string[] }> {
    const rows = await this.db.files
      .where('[projectId+path]')
      .between([projectId, `${STATS_FOLDER}/`], [projectId, `${STATS_FOLDER}/\uffff`])
      .toArray();
    const files: StatsFile[] = [];
    const unreadable: string[] = [];
    for (const { path, text } of rows) {
      if (!isStatsPath(path)) continue;
      try {
        const file = parseStats(text);
        if (file.device !== deviceOfStatsPath(path)) throw new Error(`${path} names another device`);
        files.push(file);
      } catch {
        unreadable.push(path);
      }
    }
    return { files, unreadable };
  }

  /**
   * Adds words counted on this device (step 10, preflight F4) to its own record, stats/<device>.json,
   * in a small transaction of its own, never inside a scene's save: each count is applied with
   * recordDelta, the file written like any local change (dirty, to be pushed) and never kept in
   * History. The record is made at the first counted word. `blocked`: this device's record exists
   * and cannot be read (or names another device, or is a newer format), so it is left byte for
   * byte and nothing is counted. `gone`: the book is not here. Another device's record is never
   * touched.
   */
  async addCounted(projectId: string, device: string, counts: readonly CountedDay[]): Promise<AddCountedResult> {
    const path = statsPath(device);
    if (deviceOfStatsPath(path) !== device) throw new Error(`Not a device id: ${device}`);
    if (!counts.some((c) => c.added !== 0 || c.removed !== 0)) return { status: 'nothing' };
    const { db } = this;
    return this.tx('rw', [db.files, db.sceneIndex], async (): Promise<AddCountedResult> => {
      if (!(await db.files.get([projectId, MANIFEST_PATH]))) return { status: 'gone' };
      const row = await db.files.get([projectId, path]);
      let file: StatsFile;
      try {
        file = row ? parseStats(row.text) : emptyStats(device);
      } catch {
        return { status: 'blocked' };
      }
      if (file.device !== device) return { status: 'blocked' };
      for (const { day, added, removed } of counts) file = recordDelta(recordDelta(file, day, added), day, -removed);
      await this.putFile(projectId, path, serializeStats(file));
      return { status: 'written', file };
    });
  }

  /**
   * The book's shared copies (step 11, preflight F3, F8): every shares/<id>.md this device holds
   * that reads as a record at its own path, newest first; a record removed from the list
   * (`removedAt`) is left out, and stays in the book. Each has been through parseShareFile, the
   * records' only reader, so no link or id is in it that the app could not have written. A file
   * that cannot be read is left out and never changed. Reads only, never throws for a bad record;
   * a book that has shared nothing has none and gains no file.
   */
  async listShares(projectId: string): Promise<ShareRecord[]> {
    const rows = await this.db.files
      .where('[projectId+path]')
      .between([projectId, `${SHARE_FOLDER}/`], [projectId, `${SHARE_FOLDER}/\uffff`])
      .toArray();
    const records = rows.flatMap(({ path, text }) => parseShareFile(path, text) ?? []).filter((r) => r.removedAt === null);
    const at = (r: ShareRecord) => Date.parse(r.sharedAt);
    return records.sort((a, b) => at(b) - at(a) || (a.id < b.id ? -1 : 1));
  }

  /**
   * Saves a share record (preflight F4): shares/<id>.md, written like any local change (dirty, to
   * be pushed), in one transaction that reads the stored record again and merges with it
   * (mergeShareRecord, this call's record as "this device"), so a change made meanwhile in another
   * tab or pulled by a sync pass is not lost. Resolves the record as stored. A record is not the
   * writer's text: nothing of it is kept in History, and it is never deleted ("Remove from this
   * list" saves it with `removedAt`). A stored file that is not a readable record is written
   * over. Nothing is written when the merged record is what is stored already.
   *
   * The merge decides by times, and the stored record may come from a device whose clock runs
   * ahead of this one's. A stop or a new public link must never be dropped for that without a
   * word (T1 review I3), so before the merge:
   * - with `newLink` (the caller has just made a new link or a new copy, and the record holds
   *   it): a `linkCreatedAt` not later than every time the stored record holds is moved to one
   *   millisecond after the latest of them, and `accessChangedAt` and `updatedAt` are moved with
   *   it when they are earlier, so the new link, its access and its choices are the stored ones;
   * - a `stoppedAt`, `copyDeletedAt` or `removedAt` the record sets for the link the stored
   *   record holds, at a time not later than that link's, is moved to one millisecond after it.
   * And after it: a record with a link whose link is not the merged one is refused with
   * ShareNotSavedError (without `newLink`, the caller's record is older than the stored one, or
   * its clock is behind: it reads the list again). So is a record that holds the stored link
   * and whose access is not the merged one (T1 re-review N1): an access change stamped behind the stored
   * `accessChangedAt` is never merged away in silence. Screens avoid both by stamping every
   * change with `timeAfter(recordAsRead)`.
   *
   * Throws, writing nothing: ShareNotSavedError as above; for an id the app could not have made;
   * for a record that would not read back as itself, before or after the merge (a link or an id
   * the reader refuses, an impossible time, a file too long); and NotFoundError when the book is
   * not here. No scene, note or project.json is touched.
   */
  async saveShare(projectId: string, record: ShareRecord, options: { newLink?: boolean } = {}): Promise<ShareRecord> {
    const { db } = this;
    const path = sharePath(record.id);
    const readsBack = (r: ShareRecord): boolean => {
      const text = serializeShareRecord(r);
      const back = parseShareFile(path, text);
      return back !== null && serializeShareRecord(back) === text;
    };
    const at = (time: string | null): number => (time === null ? NaN : Date.parse(time));
    if (shareIdOf(path) !== record.id || !readsBack(record)) throw new Error('Not a share record that can be written');
    return this.tx('rw', [db.files, db.sceneIndex], async () => {
      if (!(await db.files.get([projectId, MANIFEST_PATH]))) throw new NotFoundError(`Project ${projectId} not found`);
      const row = await db.files.get([projectId, path]);
      const stored = row ? parseShareFile(path, row.text) : null;
      let mine = record;
      if (stored && mine.linkCreatedAt !== null) {
        if (options.newLink && at(mine.linkCreatedAt) <= latestTimeOf(stored)) {
          const lifted = new Date(latestTimeOf(stored) + 1).toISOString();
          const later = (time: string | null): string | null => (time !== null && at(time) < at(lifted) ? lifted : time);
          mine = { ...mine, linkCreatedAt: lifted, accessChangedAt: later(mine.accessChangedAt), updatedAt: later(mine.updatedAt)! };
        }
        if (at(mine.linkCreatedAt) === at(stored.linkCreatedAt)) {
          const link = at(mine.linkCreatedAt);
          const afterLink = new Date(link + 1).toISOString();
          for (const key of ['stoppedAt', 'copyDeletedAt', 'removedAt'] as const) {
            if (mine[key] !== null && at(mine[key]) <= link) mine = { ...mine, [key]: afterLink };
          }
        }
      }
      const next = stored ? mergeShareRecord(mine, stored) : mine;
      if (stored && mine.linkCreatedAt !== null && (at(next.linkCreatedAt) !== at(mine.linkCreatedAt) || next.remoteId !== mine.remoteId || next.link !== mine.link)) {
        throw new ShareNotSavedError();
      }
      // The same for the access of the stored link (T1 re-review N1): the caller says who may do
      // what with the copy as Google now has it; a stored access with a later time (a fast clock
      // elsewhere) would win the merge, and the list would say "view" of a copy that takes comments.
      if (stored && mine.linkCreatedAt !== null && at(mine.linkCreatedAt) === at(stored.linkCreatedAt) && next.access !== mine.access) {
        throw new ShareNotSavedError();
      }
      if (!readsBack(next)) throw new Error('Not a share record that can be written');
      const text = serializeShareRecord(next);
      // The stored record already says all of it: its file is left as it is, byte for byte.
      if (stored && serializeShareRecord(stored) === text) return stored;
      await this.putFile(projectId, path, text);
      return next;
    });
  }

  /** The words of the story bible's entries as they stand (the lore ratio, step 10); the trash left out. */
  async bibleWordCount(projectId: string): Promise<number> {
    const rows = await this.db.files
      .where('[projectId+path]')
      .between([projectId, `${BIBLE_FOLDER}/`], [projectId, `${BIBLE_FOLDER}/\uffff`])
      .toArray();
    return rows.reduce((sum, r) => sum + (parsePath(r.path)?.area === 'bible' ? countWords(parseBibleFile(r.text).body) : 0), 0);
  }

  /**
   * Writes a new note event file, notes/<id>.md, and nothing else (plan constraint 2). Throws
   * NoteExistsError, changing nothing, when that file exists; NotFoundError when the book does not.
   * An event that would not read back as itself (a bad id, an impossible time) is refused before
   * anything is written (Task 2 M1).
   */
  async addNoteEvent(projectId: string, event: NoteEvent): Promise<void> {
    const { db } = this;
    const path = notePath(event.id);
    if (noteIdOf(path) !== event.id || !parseNoteFile(path, serializeNoteFile(event))) throw new Error(`Not a note event that can be written: ${event.id}`);
    await this.tx('rw', [db.files, db.sceneIndex], async () => {
      if (!(await db.files.get([projectId, MANIFEST_PATH]))) throw new NotFoundError(`Project ${projectId} not found`);
      if (await db.files.get([projectId, path])) throw new NoteExistsError();
      await this.putFile(projectId, path, serializeNoteFile(event));
    });
  }

  /**
   * Deletes a note in the trash for good (step 11, preflight section E): the one act that removes
   * note files, and one that cannot be undone. In one transaction: the note must be in the trash as
   * the files here fold (NotInTrashError otherwise, nothing changed); a marker is written, a
   * `trash` event of the note with `forGood: true` and `gone`, the ids of every event file of the
   * note this device holds (to be pushed: it is what removes those files from the storage and
   * from the writer's other devices, and stops any of them pushing the note back); then exactly
   * the files it names are removed here, each leaving a tombstone when it was ever pushed. No
   * scene, no other note, no file that is not a readable event of this note is touched, and the
   * marker itself is never deleted. Notes have no History: nothing is kept.
   *
   * `noteId` is the note as the fold shows it. Words of a note already deleted for good that
   * arrived later (a reply the deleting device had not seen, shown as a loose note) are deleted
   * the same way, by one more marker of that note. A reply whose note has only not arrived yet is
   * refused: its note may still come.
   */
  async deleteNoteForGood(projectId: string, noteId: string): Promise<void> {
    await this.removeNotesForGood(projectId, [noteId]);
  }

  /**
   * Deletes notes in the trash for good, as deleteNoteForGood, in one transaction. Resolves how
   * many notes went. With `only` (the notes the writer was asked about): those of them that are
   * in the trash now, and no other; one that is not in the trash any more, or not here, is left
   * alone and not counted. Without it: every note in the trash.
   */
  async deleteTrashedNotesForGood(projectId: string, only?: readonly string[]): Promise<{ removed: number }> {
    return { removed: await this.removeNotesForGood(projectId, null, only) };
  }

  /** `noteIds`, or every note in the trash that can be deleted for good. Resolves how many notes went. */
  private async removeNotesForGood(projectId: string, noteIds: string[] | null, only?: readonly string[]): Promise<number> {
    const { db } = this;
    return this.tx('rw', [db.files, db.sceneIndex, db.tombstones], async () => {
      if (!(await db.files.get([projectId, MANIFEST_PATH]))) throw new NotFoundError(`Project ${projectId} not found`);
      const events = (await this.listNoteFiles(projectId)).flatMap((f) => parseNoteFile(f.path, f.text) ?? []);
      const notes = foldNotes(events);
      const asked = only ? new Set(only) : null;
      const chosen = noteIds ?? notes.filter((n) => n.trashed && filesOfNote(events, n.id) && (!asked || asked.has(n.id))).map((n) => n.id);
      // Everything is checked before anything is written.
      const plans = chosen.map((noteId) => {
        const note = notes.find((n) => n.id === noteId);
        const files = note?.trashed ? filesOfNote(events, noteId) : null;
        if (!files) throw new NotInTrashError(notePath(noteId));
        return files;
      });
      const latest = events.reduce((t, e) => Math.max(t, Date.parse(e.at) || 0), 0);
      const at = new Date(Math.max(Date.now(), latest + 1)).toISOString();
      for (const { note, ids } of plans) {
        // A marker is never named: it is what keeps the note deleted.
        const gone = ids.filter((id) => !events.some((e) => e.id === id && isForGood(e)));
        // With each id, a sum of the words its file held here: another device tells other words at that path by it.
        const sums = gone.map((id) => wordsSum(events.find((e) => e.id === id)?.text ?? ''));
        await this.addNoteEvent(projectId, { id: newId(), kind: 'trash', note, source: 'writer', at, text: '', extra: { forGood: true, gone, sums } });
        for (const id of gone) {
          const row = await db.files.get([projectId, notePath(id)]);
          if (!row) continue;
          // The tombstone first: it is what carries this device's own deletion to the storage.
          if (row.remoteRev != null) await db.tombstones.put({ projectId, path: row.path, remoteRev: row.remoteRev });
          await db.files.delete([projectId, row.path]);
        }
      }
      return plans.length;
    });
  }

  /**
   * For the sync engine (section E): removes this device's copy of a note file that a marker of a
   * note deleted for good names, or that is a leftover of such a note, only while it is the row
   * the engine saw (`expectedLocalRev`). `remoteRev` is the revision the storage still holds, to
   * be removed there by a tombstone; null when the storage has none (a tombstone left earlier is
   * dropped). True when the file is gone from this device. Only ever a file under notes/.
   */
  async applyNoteGone(projectId: string, path: string, expectedLocalRev: number, remoteRev: string | null): Promise<boolean> {
    const { db } = this;
    if (noteIdOf(path) === null) throw new Error(`Not a note file: ${JSON.stringify(path)}`);
    return this.tx('rw', [db.files, db.tombstones], async () => {
      const row = await db.files.get([projectId, path]);
      if (row && row.localRev !== expectedLocalRev) return false;
      if (remoteRev !== null) await db.tombstones.put({ projectId, path, remoteRev });
      else await db.tombstones.delete([projectId, path]);
      if (row) await db.files.delete([projectId, path]);
      return true;
    });
  }

  async writeRawFile(projectId: string, path: string, text: string): Promise<void> {
    await this.tx('rw', [this.db.files, this.db.sceneIndex], async () => {
      await this.putFile(projectId, path, text);
      // A zip's trash file was not moved to the trash now: no record, so its date shows as unknown (F17).
      const root = rootTransaction();
      if (root) this.trashedPending.get(root)?.delete(`${projectId}/${path}`);
    });
  }

  /** A new scene at the end of `parentId`; `body` is its text from the start (an import: nothing is replaced, so nothing is kept). */
  async createScene(projectId: string, parentId: string | null, title: string, page: PageKind = 'text', body = ''): Promise<SceneMeta> {
    const meta: SceneMeta = {
      id: newId(),
      title,
      synopsis: '',
      status: 'to-write',
      pov: '',
      place: '',
      wordTarget: null,
      updated: now(),
      facts: [],
      factsEdited: [],
      ...(page === 'note' ? { page } : {}),
    };
    await this.tx('rw', [this.db.projects, this.db.files, this.db.sceneIndex], async () => {
      const m = await this.loadManifest(projectId);
      await this.putFile(projectId, scenePath(m.kind, meta.id), serializeSceneFile(meta, body));
      await this.putManifest(projectId, this.appendNode(m, parentId, { id: meta.id, type: 'scene' }));
    });
    return meta;
  }

  async createFolder(projectId: string, parentId: string | null, title: string, level?: FolderLevel): Promise<string> {
    const id = newId();
    const node: BinderNode = level ? { id, type: 'folder', title, level, children: [] } : { id, type: 'folder', title, children: [] };
    await this.tx('rw', [this.db.projects, this.db.files], async () => {
      const m = await this.loadManifest(projectId);
      await this.putManifest(projectId, this.appendNode(m, parentId, node));
    });
    return id;
  }

  /**
   * Where scene `sceneId`'s file stands with sync: the remote revision its local copy is based on,
   * and the remote revision of an open conflict about it. Changes whenever a pass pulls, pushes or
   * finds a conflict for the scene.
   */
  async sceneSyncState(projectId: string, sceneId: string): Promise<string> {
    const row = await this.sceneRow(projectId, sceneId);
    const conflicts = await Promise.all((row ? [row.path] : scenePaths(sceneId)).map((p) => this.db.conflicts.get([projectId, p])));
    const conflict = conflicts.find((c) => c !== undefined);
    return `${row?.remoteRev ?? ''}\u0000${conflict?.remoteRev ?? ''}`;
  }

  /** The scene's card and text, and its file's extension ('fountain' in a screenplay: never Markdown, preflight F6). */
  async readScene(projectId: string, sceneId: string): Promise<{ meta: SceneMeta; body: string; ext: SceneExt }> {
    const row = await this.sceneRow(projectId, sceneId);
    if (!row) throw new NotFoundError(`Scene ${sceneId} not found`);
    const parsed = parseSceneFile(row.text);
    if (!parsed.meta.id) parsed.meta.id = sceneId;
    return { ...parsed, ext: parsePath(row.path)!.ext };
  }

  /**
   * Writes the scene's card and text. Refuses (NotFoundError) to resurrect a trashed scene or to
   * write into a deleted project. When the text changes, the stored text is kept as a version
   * first, by the rule `options.keep` names (WriteOptions).
   */
  async writeScene(projectId: string, meta: SceneMeta, body: string, options: WriteOptions = {}): Promise<void> {
    const stamped = { ...meta, updated: now() };
    const text = serializeSceneFile(stamped, body);
    await this.writeKept(projectId, () => this.sceneRow(projectId, meta.id), () => ({ text, body, updated: stamped.updated }), options.keep, `Scene ${meta.id} not found`);
  }

  /**
   * The one way the writer's text is written over a stored text (step 8, constraint 1, F1): the
   * stored text is kept first when the rule asks for it, and the write then goes ahead only if the
   * row is still the one that was looked at; otherwise it looks, keeps and tries again.
   * `find` reads the files table only; `next` gives the file to write over the row found.
   * NotFoundError (`missing`) when the file or the book is gone. When the browser refuses the
   * write for lack of space, the book's history gives up half once and the write is tried once more
   * (F23: current text wins over old versions).
   */
  private async writeKept(
    projectId: string,
    find: () => Promise<FileRow | undefined>,
    next: (row: FileRow) => { text: string; body: string; updated: string },
    keep: WriteOptions['keep'],
    missing: string,
  ): Promise<void> {
    const { db } = this;
    // One save gives up half of the history at most once, however many of its steps are refused (T2 review M4).
    const save: SaveBudget = { halved: false };
    const write = async (): Promise<void> => {
      for (let tries = 1; ; tries++) {
        const seen = await find();
        if (seen) await this.keepBeforeWrite(projectId, seen, next(seen).body, keep, save);
        const written = await this.tx('rw', [db.projects, db.files, db.sceneIndex], async () => {
          if (!(await db.projects.get(projectId))) throw new NotFoundError(`Project ${projectId} not found`);
          const row = await find();
          if (!row) throw new NotFoundError(missing);
          if (tries < KEEP_TRIES && (row.path !== seen?.path || row.localRev !== seen.localRev)) return false;
          const file = next(row);
          await this.putFile(projectId, row.path, file.text);
          await db.projects.update(projectId, { updated: file.updated });
          return true;
        });
        if (written) return;
      }
    };
    try {
      await write();
    } catch (e) {
      if (!isQuotaError(e)) throw e;
      console.error(e);
      let removed = 0;
      try {
        removed = (await this.history.thin(projectId, new Date(), { refused: !save.halved })).removed;
        save.halved = true;
      } catch (thinning) {
        console.error(thinning);
      }
      if (removed > 0) raiseHistoryNotice('thinned');
      await write();
    }
  }

  /** Keeps `row`'s text before the writer's write replaces its body with `nextBody`, when the rule asks for it. Never throws. */
  private async keepBeforeWrite(projectId: string, row: FileRow, nextBody: string, reason: WriteOptions['keep'], save?: SaveBudget): Promise<void> {
    if (bodyOf(row.text) === nextBody) return; // a card change: nothing is replaced
    const itemId = parsePath(row.path)?.id ?? cardIdOf(row.path);
    if (!itemId) return;
    const at = new Date();
    try {
      if (reason === undefined) {
        const last = await this.history.lastKept(projectId, itemId, at);
        if (last && !shouldKeepWhileWriting(last.keptAt, at)) return;
      } else if (reason === 'assistant') {
        const last = await this.history.lastKept(projectId, itemId, at);
        if (last?.version.reason === 'assistant' && !shouldKeepWhileWriting(last.keptAt, at, ASSISTANT_GAP_MS)) return;
      }
    } catch (e) {
      console.error(e); // the history database is out of reach: `keep` says so, and the write goes ahead
    }
    await this.keepText(projectId, row, reason ?? 'writing', at, save);
  }

  /**
   * Keeps a file's text as a version and gives the version that holds it; null when nothing was
   * kept (a file with no history, a blank text, or a history that cannot be written). Never throws.
   */
  private async keepText(projectId: string, row: { path: string; text: string }, reason: KeepReason, at: Date = new Date(), save?: SaveBudget): Promise<Version | null> {
    try {
      return await this.history.keep(projectId, row.path, row.text, reason, titleOfFile(row.path, row.text), at, save);
    } catch (e) {
      console.error(e);
      return null;
    }
  }

  /**
   * Keeps project.json as a version before a pull, a merge or an import changes it, at most once
   * an hour (F24). Never throws.
   */
  async keepManifest(projectId: string, reason: Extract<KeepReason, 'pull' | 'import'>): Promise<void> {
    try {
      const row = await this.db.files.get([projectId, MANIFEST_PATH]);
      if (!row) return;
      const at = new Date();
      const last = await this.history.lastKept(projectId, MANIFEST_PATH, at);
      if (last && !shouldKeepWhileWriting(last.keptAt, at, MANIFEST_GAP_MS)) return;
      await this.keepText(projectId, row, reason, at);
    } catch (e) {
      console.error(e);
    }
  }

  /**
   * Brings back the text of an earlier version of a scene, note page, entry or card that is in the book
   * (F14): the version's text under the card as it is now (title, synopsis, labels, status stay).
   * The current text is kept as a version first (`restore`), whatever the ten minutes say.
   * Resolves which file it was and whether its text changed; null, changing nothing, when the
   * version is gone, is another book's or project.json's, or its item is not in the book (it is in
   * the trash, or gone). The caller flushes unsaved edits first and reloads the editor (F16).
   */
  async restoreVersion(projectId: string, versionId: string): Promise<{ kind: 'scene' | 'bible' | 'card'; id: string; changed: boolean } | null> {
    const got = await this.history.readVersion(versionId);
    if (!got || got.version.projectId !== projectId) return null;
    const id = got.version.itemId;
    const body = bodyOf(got.text);
    if (isCardTextPath(got.version.path)) return this.restoreCardVersion(projectId, id, body);
    const scene = await this.sceneRow(projectId, id);
    const entry = scene ? undefined : parsePath(biblePath(id))?.id === id ? await this.db.files.get([projectId, biblePath(id)]) : undefined;
    const row = scene ?? entry;
    if (!row) return null;
    const kind = scene ? 'scene' : 'bible';
    if (bodyOf(row.text) === body) return { kind, id, changed: false };
    const updated = now();
    const next = (current: FileRow) => {
      if (kind === 'bible') return { text: serializeBibleFile({ ...parseBibleFile(current.text).meta, id, updated }, body), body, updated };
      const { meta } = parseSceneFile(current.text);
      return { text: serializeSceneFile({ ...meta, id: meta.id || id, updated }, body), body, updated };
    };
    const find = kind === 'scene' ? () => this.sceneRow(projectId, id) : () => this.db.files.get([projectId, biblePath(id)]);
    try {
      await this.writeKept(projectId, find, next, 'restore', `${id} not found`);
    } catch (e) {
      if (e instanceof NotFoundError) return null;
      throw e;
    }
    return { kind, id, changed: true };
  }

  /**
   * restoreVersion for a card of Rule the World: the version's text under the card's title as it
   * is now, the current text kept first (`restore`). Null, changing nothing, for a card that is not
   * on the screen (in the trash, on a board in the trash, or not placed): as a scene in the trash.
   */
  private async restoreCardVersion(projectId: string, id: string, body: string): Promise<{ kind: 'card'; id: string; changed: boolean } | null> {
    const world = buildWorld(await this.worldFiles(projectId));
    const card = world.cards.get(id);
    if (!card || !isLive(world, card)) return null;
    const path = cardTextPath(id);
    const row = await this.db.files.get([projectId, path]);
    if (!row) return null;
    if (bodyOf(row.text) === body) return { kind: 'card', id, changed: false };
    const updated = now();
    const next = (current: FileRow) => {
      const { meta } = parseCardFile(current.text);
      return { text: serializeCardFile({ ...meta, id, updated }, body), body, updated };
    };
    try {
      await this.writeKept(projectId, () => this.db.files.get([projectId, path]), next, 'restore', `Card ${id} not found`);
    } catch (e) {
      if (e instanceof NotFoundError) return null;
      throw e;
    }
    return { kind: 'card', id, changed: true };
  }

  // ---- Find and replace (step 8, T5; preflight F43–F46): the store's part. ----

  /**
   * The text files find and replace looks in, with their revisions: every file in manuscript/ and
   * bible/ (scenes, note pages, entries), and whether an unsettled conflict is recorded for it.
   * Never the trash, notes, pictures or project.json. Read in one transaction.
   */
  async searchFiles(projectId: string): Promise<{ path: string; text: string; localRev: number; conflict: boolean }[]> {
    const { db } = this;
    return this.tx('r', [db.files, db.conflicts], async () => {
      const rows = (await Promise.all([this.filesIn(projectId, 'manuscript'), this.filesIn(projectId, 'bible')])).flat();
      const conflicts = new Set((await db.conflicts.where('projectId').equals(projectId).toArray()).map((c) => c.path));
      return rows.filter((r) => parsePath(r.path) !== null).map((r) => ({ path: r.path, text: r.text, localRev: r.localRev, conflict: conflicts.has(r.path) }));
    });
  }

  /** The live file of a scene, note page or entry by its id, with its revision; null when it is not in the book (in the trash, or gone). */
  async readItem(projectId: string, itemId: string): Promise<{ path: string; text: string; localRev: number } | null> {
    const row = (await this.sceneRow(projectId, itemId)) ?? (parsePath(biblePath(itemId))?.id === itemId ? await this.db.files.get([projectId, biblePath(itemId)]) : undefined);
    return row ? { path: row.path, text: row.text, localRev: row.localRev } : null;
  }

  /**
   * Writes `body` over the text of the scene, note page or entry at `path`, under its card as it is
   * now, only while the file is still the one that was read (`expectedLocalRev`): a replace, or the
   * undoing of one (F43, F44). The stored text is kept as a version first (`reason`), and the write
   * then goes ahead only over that same row (F1); it never tries again over a row that moved on.
   * - `written`: the version that holds the old text, and the whole text written;
   * - `changed`: the file is not the one that was read (nothing written; a version may be spare);
   * - `conflict`: an unsettled conflict is recorded for the file (nothing written or kept);
   * - `gone`: the file, or the book, is not there (nothing written or kept);
   * - `not-kept`: the old text could not be kept (history refused): nothing is written, so that
   *   every replace can be undone. Unlike the writer's own saves (constraint 3), a replace waits.
   */
  async replaceBody(
    projectId: string,
    path: string,
    expectedLocalRev: number,
    body: string,
    reason: Extract<KeepReason, 'replace' | 'restore'>,
  ): Promise<{ status: 'written'; versionId: string | null; text: string } | { status: 'changed' | 'conflict' | 'gone' | 'not-kept' }> {
    const { db } = this;
    const p = parsePath(path);
    if (!p || p.area === 'trash') return { status: 'gone' };
    const seen = await this.tx('r', [db.files, db.conflicts], async () => ({
      row: await db.files.get([projectId, path]),
      conflict: await db.conflicts.get([projectId, path]),
    }));
    if (!seen.row) return { status: 'gone' };
    if (seen.row.localRev !== expectedLocalRev) return { status: 'changed' };
    if (seen.conflict) return { status: 'conflict' };
    const version = await this.keepText(projectId, seen.row, reason);
    // A blank text is not kept, by rule, for an undo (`restore`): there is nothing to go back to, so
    // nothing is lost by writing (T5 review I1); `versionId` is then null. Otherwise null is a
    // history that could not keep, and nothing is written. A `replace` keeps even a blank text.
    if (!version && !(reason === 'restore' && isBlankBody(seen.row.text))) return { status: 'not-kept' };
    return this.tx('rw', [db.projects, db.files, db.sceneIndex, db.conflicts], async () => {
      if (!(await db.projects.get(projectId))) return { status: 'gone' as const };
      const row = await db.files.get([projectId, path]);
      if (!row) return { status: 'gone' as const };
      if (row.localRev !== expectedLocalRev) return { status: 'changed' as const };
      if (await db.conflicts.get([projectId, path])) return { status: 'conflict' as const };
      const updated = now();
      const text =
        p.area === 'bible'
          ? serializeBibleFile({ ...parseBibleFile(row.text).meta, id: p.id, updated }, body)
          : (() => {
              const { meta } = parseSceneFile(row.text);
              return serializeSceneFile({ ...meta, id: meta.id || p.id, updated }, body);
            })();
      await this.putFile(projectId, path, text);
      await db.projects.update(projectId, { updated });
      return { status: 'written' as const, versionId: version?.id ?? null, text };
    });
  }

  /**
   * The scene index of a book. A row written by an older version has no `labels` or no `page` field: it is
   * read again from its file, and stored, so labels, complete marks and note pages always show.
   */
  async sceneIndex(projectId: string): Promise<SceneIndexEntry[]> {
    let rows = await this.db.sceneIndex.where('projectId').equals(projectId).toArray();
    const stale = (r: SceneIndexRow) => r.labels === undefined || r.page === undefined;
    if (rows.some(stale)) {
      await this.tx('rw', [this.db.files, this.db.sceneIndex], async () => {
        for (const r of rows.filter(stale)) {
          const file = await this.sceneRow(projectId, r.id);
          if (file) await this.indexScene(projectId, file.path, file.text);
        }
      });
      rows = await this.db.sceneIndex.where('projectId').equals(projectId).toArray();
    }
    return rows.map(({ projectId: _p, ...entry }) => ({
      ...entry,
      labels: entry.labels ?? [],
      done: entry.done ?? false,
      page: entry.page ?? 'text',
      ext: entry.ext ?? 'md',
    }));
  }

  async trash(projectId: string, nodeId: string): Promise<void> {
    const { db } = this;
    await this.tx('rw', [db.projects, db.files, db.sceneIndex, db.tombstones], async () => {
      const m = await this.loadManifest(projectId);
      const found = findNode(m.binder, nodeId);
      if (!found) return;
      const ids = found.node.type === 'scene' ? [found.node.id] : sceneIds(found.node.children);
      for (const id of ids) {
        const row = await this.sceneRow(projectId, id);
        if (row) {
          // The trash copy keeps the scene's extension (trash/<id>.fountain in a screenplay).
          const trash = trashPathFor(row.path);
          // Never overwrite a trash copy with other words (for example the other device's): keep it as another entry.
          const earlier = await db.files.get([projectId, trash]);
          if (earlier && parseSceneFile(earlier.text).body !== parseSceneFile(row.text).body) {
            await this.addTrashCopy(projectId, earlier.path, earlier.text, 'earlier copy');
          }
          await this.putFile(projectId, trash, row.text);
          // Where it was, for restoring it (F3): on this device only, the file itself is not changed.
          const was = findNode(m.binder, id);
          const siblings = !was ? [] : was.parentId === null ? m.binder : (findNode(m.binder, was.parentId)!.node as FolderNode).children;
          this.noteTrashed({
            projectId,
            path: trash,
            at: now(),
            parentId: was?.parentId ?? null,
            afterId: was && was.index > 0 ? siblings[was.index - 1]!.id : null,
            ...(was ? { placed: true } : {}),
          });
          if (row.remoteRev != null) await db.tombstones.put({ projectId, path: row.path, remoteRev: row.remoteRev });
          await db.files.delete([projectId, row.path]);
        }
        await this.reindexScene(projectId, id);
      }
      await this.putManifest(projectId, { ...m, binder: removeNode(m.binder, nodeId).tree });
    });
  }

  // ---- Story bible: one file per entry under bible/, outside the binder and the scene index. ----

  async createBibleEntry(projectId: string, type: BibleType, title: string): Promise<BibleMeta> {
    const meta: BibleMeta = { id: newId(), title, type, aliases: [], updated: now() };
    await this.tx('rw', [this.db.projects, this.db.files], async () => {
      if (!(await this.db.projects.get(projectId))) throw new NotFoundError(`Project ${projectId} not found`);
      await this.putFile(projectId, biblePath(meta.id), serializeBibleFile(meta, ''));
    });
    return meta;
  }

  async readBibleEntry(projectId: string, id: string): Promise<{ meta: BibleMeta; body: string }> {
    const row = await this.db.files.get([projectId, biblePath(id)]);
    if (!row) throw new NotFoundError(`Bible entry ${id} not found`);
    const parsed = parseBibleFile(row.text);
    parsed.meta.id = id; // the file name is the id, whatever the front matter says
    return parsed;
  }

  /** Refuses a missing entry (trashed, or removed by sync), so a late autosave cannot bring it back. */
  async writeBibleEntry(projectId: string, meta: BibleMeta, body: string, options: WriteOptions = {}): Promise<void> {
    const stamped = { ...meta, updated: now() };
    const text = serializeBibleFile(stamped, body);
    const find = () => this.db.files.get([projectId, biblePath(meta.id)]);
    await this.writeKept(projectId, find, () => ({ text, body, updated: stamped.updated }), options.keep, `Bible entry ${meta.id} not found`);
  }

  /** Every entry, computed from the files: grouped by type in BIBLE_TYPES order, then by title. */
  async bibleIndex(projectId: string): Promise<BibleMeta[]> {
    const rows = await this.db.files.where('projectId').equals(projectId).toArray();
    const metas = rows.flatMap((r) => {
      const p = parsePath(r.path);
      if (p?.area !== 'bible') return [];
      const { meta } = parseBibleFile(r.text);
      meta.id = p.id; // the file name is the id, whatever the front matter says
      return [meta];
    });
    return metas.sort((a, b) => BIBLE_TYPES.indexOf(a.type) - BIBLE_TYPES.indexOf(b.type) || a.title.localeCompare(b.title));
  }

  /** Moves the entry to trash/<id>.md and leaves a tombstone if it was ever pushed, as trash() does for scenes. */
  async trashBibleEntry(projectId: string, id: string): Promise<void> {
    const { db } = this;
    await this.tx('rw', [db.files, db.tombstones], async () => {
      const row = await db.files.get([projectId, biblePath(id)]);
      if (!row) return;
      const trash = trashPathFor(row.path);
      const earlier = await db.files.get([projectId, trash]);
      if (earlier && parseBibleFile(earlier.text).body !== parseBibleFile(row.text).body) {
        await this.addTrashCopy(projectId, earlier.path, earlier.text, 'earlier copy');
      }
      await this.putFile(projectId, trash, row.text);
      this.noteTrashed({ projectId, path: trash, at: now(), parentId: null, afterId: null });
      if (row.remoteRev != null) await db.tombstones.put({ projectId, path: row.path, remoteRev: row.remoteRev });
      await db.files.delete([projectId, biblePath(id)]);
    });
  }

  // ---- The trash, for text (step 8, T3): listing, restoring, deleting for good. ----

  /** The rows of trash/ that hold text, inside or outside a transaction over the files table. */
  private textTrashRows(projectId: string): Promise<FileRow[]> {
    return this.db.files
      .where('[projectId+path]')
      .between([projectId, `${TRASH_FOLDER}/`], [projectId, `${TRASH_FOLDER}/\uffff`])
      .filter((r) => textTrashOf(r.path) !== null)
      .toArray();
  }

  /** Whether any file of the book carries this id: the scene, the entry, or a trash copy. Reads the files table only. */
  private async itemPresent(projectId: string, id: string): Promise<boolean> {
    for (const path of [...scenePaths(id), biblePath(id), ...trashPaths(id), cardTextPath(id)]) if (await this.db.files.get([projectId, path])) return true;
    return false;
  }

  /** A text file of the trash as it is (the Trash screen's `View`), or null when it is not there. Reads only; throws NotInTrashError for any other path. */
  async readTrashText(projectId: string, path: string): Promise<string | null> {
    const card = cardIdOf(path);
    if (card !== null) {
      // A card's text, while the card is listed in the trash.
      const state = await this.worldState(projectId);
      return this.worldTrash(state).cards.some((c) => c.id === card) ? (state.texts.get(card) ?? null) : null;
    }
    if (!textTrashOf(path)) throw new NotInTrashError(path);
    return (await this.db.files.get([projectId, path]))?.text ?? null;
  }

  /**
   * The text files in the trash (F18): scenes, note pages, story bible entries and the extra
   * copies syncing kept, newest in the trash first; those with no date known last (F17).
   * With them, the pictures in the trash (F19, F32): rows only, never a picture's bytes. A picture's
   * title is the description this device remembers, empty when it knows none.
   */
  async trashIndex(projectId: string): Promise<TrashItem[]> {
    const rows = await this.textTrashRows(projectId);
    const records = new Map<string, TrashedRow>();
    try {
      for (const t of await this.history.db.trashed.where('projectId').equals(projectId).toArray()) records.set(t.path, t);
    } catch (e) {
      console.error(e); // the history database is out of reach: the list stands, without dates
    }
    const items = rows.map((r): TrashItem => ({
      path: r.path,
      id: parsePath(r.path)!.id,
      kind: trashKindOf(r.path, r.text),
      title: titleOfFile(r.path, r.text),
      trashedAt: records.get(r.path)?.at ?? null,
      words: countWords(bodyOf(r.text)),
      bytes: utf8Length(r.text),
    }));
    try {
      for (const r of await this.pictureRowsIn(projectId, 'trash')) {
        const record = records.get(r.path);
        items.push({ path: r.path, id: unlistedId(r.path), kind: 'picture', title: record?.description ?? '', trashedAt: record?.at ?? null, words: 0, bytes: r.size });
      }
    } catch (e) {
      console.error(e); // the picture database is out of reach: the text list stands
    }
    // Rule the World: cards and boards in the trash (their time is the `bin` register's).
    items.push(...(await this.worldTrashItems(projectId)));
    const order = (a: TrashItem, b: TrashItem) =>
      a.trashedAt === b.trashedAt ? a.path.localeCompare(b.path) : a.trashedAt === null ? 1 : b.trashedAt === null ? -1 : a.trashedAt < b.trashedAt ? 1 : -1;
    return items.sort(order);
  }

  /**
   * Puts a text file of the trash back in the book (D5, F20, F37) and removes it from the trash,
   * here and, by a tombstone, in the storage. It never writes over a file of the book:
   * - nothing in the book has its id: the file goes back as it is, byte for byte. A scene goes
   *   after its former neighbour, or first where it was first; else to the end of its former
   *   folder; else, and whenever this device does not know where it was (trashed on another device,
   *   an extra copy), to the end of the book. An entry goes back to the story bible;
   * - the book holds the same text under its id: only the trash copy goes (`already-there`);
   * - the book holds other text under its id: it comes back as a new scene or entry, with a new
   *   id, at the end of the book (`asNew`). Both are kept.
   * A picture in the trash goes back to the book's pictures: see restorePicture.
   * Throws NotInTrashError for any path that is not a file in trash/, NotFoundError when the
   * file is not there (any more).
   */
  async restoreFromTrash(projectId: string, path: string): Promise<TrashRestore> {
    const { db } = this;
    if (isPictureTrash(path)) return this.restorePicture(projectId, path);
    const card = cardIdOf(path);
    if (card !== null) return this.restoreCard(projectId, card);
    const board = boardIdOf(path);
    if (board !== null) return this.restoreBoard(projectId, board);
    const p = textTrashOf(path);
    if (!p) throw new NotInTrashError(path);
    let record: TrashedRow | undefined;
    try {
      record = await this.history.db.trashed.get([projectId, path]);
    } catch (e) {
      console.error(e); // where it was is not known then: the end of the book
    }
    const restored = await this.tx('rw', [db.projects, db.files, db.sceneIndex, db.tombstones], async (): Promise<TrashRestore> => {
      const row = await db.files.get([projectId, path]);
      if (!row) throw new NotFoundError(`${path} is not in the trash`);
      const m = await this.loadManifest(projectId);
      const kind = trashHolds(path, row.text);
      const leaveTrash = async () => {
        if (row.remoteRev != null) await db.tombstones.put({ projectId, path, remoteRev: row.remoteRev });
        await db.files.delete([projectId, path]);
        await db.projects.update(projectId, { updated: now() });
      };
      const folderOf = (binder: BinderNode[], id: string) => {
        const parentId = findNode(binder, id)?.parentId ?? null;
        const parent = parentId === null ? null : (findNode(binder, parentId)!.node as FolderNode);
        return { folderId: parentId, folderTitle: parent?.title ?? null };
      };

      if (kind === 'bible') {
        const live = await db.files.get([projectId, biblePath(p.id)]);
        const mine = parseBibleFile(row.text);
        if (live) {
          const theirs = parseBibleFile(live.text);
          const same =
            theirs.body === mine.body &&
            theirs.meta.title === mine.meta.title &&
            theirs.meta.type === mine.meta.type &&
            JSON.stringify(theirs.meta.aliases) === JSON.stringify(mine.meta.aliases);
          if (same) {
            await leaveTrash();
            return { kind, id: p.id, restoredTo: live.path, title: theirs.meta.title, where: 'already-there', folderId: null, folderTitle: null, asNew: false };
          }
        }
        const id = live ? newId() : p.id;
        const text = live ? serializeBibleFile({ ...mine.meta, id }, mine.body) : row.text;
        await this.putFile(projectId, biblePath(id), text);
        await leaveTrash();
        return { kind, id, restoredTo: biblePath(id), title: mine.meta.title, where: 'bible', folderId: null, folderTitle: null, asNew: !!live };
      }

      const live = await this.sceneRow(projectId, p.id);
      if (live && bodyOf(live.text) === bodyOf(row.text)) {
        await leaveTrash();
        return { kind, id: p.id, restoredTo: live.path, title: titleOfFile(live.path, live.text), where: 'already-there', ...folderOf(m.binder, p.id), asNew: false };
      }
      const id = live ? newId() : p.id;
      const target = manuscriptPath(id, p.ext);
      const parsed = parseSceneFile(row.text);
      const text = live ? serializeSceneFile({ ...parsed.meta, id }, parsed.body) : row.text;
      const node: BinderNode = { id, type: 'scene' };
      let binder = m.binder;
      let where: TrashRestore['where'] = 'end-of-book';
      if (findNode(binder, id)) {
        where = 'place'; // the list still names it
      } else {
        const placed = !live && record?.placed === true ? record : null;
        const neighbour = placed?.afterId ? findNode(binder, placed.afterId) : null;
        const folder = placed?.parentId ? findNode(binder, placed.parentId) : null;
        const folderThere = placed !== null && (placed.parentId === null || folder?.node.type === 'folder');
        if (neighbour) {
          binder = insertNode(binder, neighbour.parentId, neighbour.index + 1, node);
          where = 'place';
        } else if (placed && placed.afterId === null && folderThere) {
          binder = insertNode(binder, placed.parentId, 0, node);
          where = 'place';
        } else if (placed && placed.parentId !== null && folderThere) {
          binder = insertNode(binder, placed.parentId, (folder!.node as FolderNode).children.length, node);
          where = 'end-of-folder';
        } else {
          binder = [...binder, node];
        }
      }
      await this.putFile(projectId, target, text);
      if (binder !== m.binder) await this.putManifest(projectId, { ...m, binder });
      await leaveTrash();
      return { kind, id, restoredTo: target, title: titleOfFile(target, text), where, ...folderOf(binder, id), asNew: !!live };
    });
    await this.forgetTrashed(projectId, [path]);
    return restored;
  }

  /**
   * Deletes a text file in the trash for good: the one irreversible act (constraint 4). The file
   * goes here, and from the storage by a tombstone when it was ever pushed; then the item's earlier
   * versions on this device go too, unless a file of the book still carries its id (the scene is
   * live again, or its other trash copy remains): those versions are that file's.
   * A picture in the trash goes with its bytes (pictures have no history); the copy
   * leaves a tombstone marked `forGood`, which is what removes it from the storage (F4).
   * Throws NotInTrashError, changing nothing, for any path that is not a file in trash/.
   * A file that is not there (any more) is not an error. Rejects when the earlier versions could
   * not be deleted (the trash file is gone by then).
   */
  async deleteForGood(projectId: string, path: string): Promise<void> {
    if (isPictureTrash(path)) {
      await this.forgetTrashed(projectId, await this.removePicturesFromTrash(projectId, [path]));
      return;
    }
    const card = cardIdOf(path);
    const board = boardIdOf(path);
    if (card !== null || board !== null) {
      const { cards } = await this.removeWorldFromTrash(projectId, { cards: card === null ? [] : [card], boards: board === null ? [] : [board] });
      await this.clearCardsHistory(projectId, cards);
      return;
    }
    if (!textTrashOf(path)) throw new NotInTrashError(path);
    const { gone, orphans } = await this.removeFromTrash(projectId, [path]);
    await this.forgetTrashed(projectId, gone);
    for (const itemId of orphans) await this.history.clearHistory(projectId, itemId);
  }

  /**
   * Deletes everything in the trash for good (F39), text first: one transaction for the text
   * files and their tombstones in the main database; then the pictures, in one transaction of the
   * picture database; then the history rows of what went. A failure part-way leaves the rest in
   * the trash, never a half-deleted item: if the pictures cannot be removed they all stay, the
   * history of the text that did go is still deleted, and the call rejects. Resolves how many
   * files were removed.
   */
  async emptyTrash(projectId: string): Promise<{ removed: number }> {
    const { gone, orphans } = await this.removeFromTrash(projectId, null);
    let failed: { error: unknown } | null = null;
    // The world and the pictures are each tried on their own: whatever went before a failure still
    // leaves History below, and the first failure is reported after.
    let world: { removed: number; cards: string[] } = { removed: 0, cards: [] };
    try {
      world = await this.removeWorldFromTrash(projectId, null);
    } catch (error) {
      failed = { error };
    }
    let pictures: string[] = [];
    try {
      pictures = await this.removePicturesFromTrash(projectId, null);
    } catch (error) {
      failed ??= { error };
    }
    await this.forgetTrashed(projectId, [...gone, ...pictures]);
    for (const itemId of orphans) await this.history.clearHistory(projectId, itemId);
    await this.clearCardsHistory(projectId, world.cards);
    if (failed) throw failed.error;
    return { removed: gone.length + world.removed + pictures.length };
  }

  /**
   * Deletes text files of trash/ for good: `paths`, or all of them. Resolves the paths that went
   * and the items no file of the book carries any more, whose history the caller deletes.
   */
  private async removeFromTrash(projectId: string, paths: string[] | null): Promise<{ gone: string[]; orphans: string[] }> {
    const { db } = this;
    return this.tx('rw', [db.files, db.tombstones], async () => {
      const found = paths ? await Promise.all(paths.map((path) => db.files.get([projectId, path]))) : await this.textTrashRows(projectId);
      const rows = found.filter((r): r is FileRow => r !== undefined && textTrashOf(r.path) !== null);
      for (const row of rows) {
        // The tombstone first: it is what carries this device's own deletion to the storage.
        if (row.remoteRev != null) await db.tombstones.put({ projectId, path: row.path, remoteRev: row.remoteRev });
        await db.files.delete([projectId, row.path]);
      }
      const orphans: string[] = [];
      for (const id of new Set(rows.map((r) => parsePath(r.path)!.id))) if (!(await this.itemPresent(projectId, id))) orphans.push(id);
      return { gone: rows.map((r) => r.path), orphans };
    });
  }

  /**
   * Deletes pictures of trash/ for good, rows and bytes, in one transaction of the picture
   * database: `paths`, or all of them. Each copy leaves a tombstone marked
   * `forGood`: the sync pass removes the remote file on its strength alone (F4); also for a copy
   * never known to be pushed, whose push may have landed with its answer lost. A removal from
   * images/ that was waiting for a trash copy with these bytes is marked too once no such copy is
   * left here: it would wait for ever otherwise, and the bytes were deleted for good. Resolves the
   * paths that went. Never a path outside trash/.
   */
  private async removePicturesFromTrash(projectId: string, paths: string[] | null): Promise<string[]> {
    const pdb = this.pictureDb;
    return pdb.transaction('rw', [pdb.pictures, pdb.pictureBytes, pdb.tombstones], async () => {
      const found = paths ? await Promise.all(paths.map((path) => pdb.pictures.get([projectId, path]))) : await this.pictureRowsIn(projectId, 'trash');
      const rows = found.filter((r): r is PictureRow => r !== undefined && isPictureTrash(r.path));
      for (const row of rows) {
        // The tombstone first: it is what carries this device's own deletion to the storage.
        await pdb.tombstones.put({ projectId, path: row.path, remoteRev: row.remoteRev ?? UNSEEN_PICTURE_REV, digest: row.digest, forGood: true });
        await pdb.pictures.delete([projectId, row.path]);
        await pdb.pictureBytes.delete([projectId, row.path]);
      }
      await this.releaseWaitingRemovals(projectId);
      return rows.map((r) => r.path);
    });
  }

  /**
   * A removal from images/ waits for a trash copy with its bytes to be in the storage (step 7). When
   * this device holds no trash copy with those bytes any more (deleted for good, emptied,
   * restored, or removed on another device), the removal would wait for ever, with the picture
   * out of reach of this device. After the writer's own act here it is marked `forGood` and goes
   * ahead on its own. With `drop` (the trash copy went by another device's act, D6) it is dropped
   * instead: that act may have been a restore, and the file in images/ is then the restored
   * picture, not this device's to remove; it is pulled again if the storage has it. Call inside a
   * transaction over the pictures and tombstones of the picture database, after the trash rows changed.
   */
  private async releaseWaitingRemovals(projectId: string, drop = false): Promise<void> {
    const pdb = this.pictureDb;
    const waiting = await pdb.tombstones
      .where('projectId')
      .equals(projectId)
      .filter((t) => !isTrashPath(t.path) && t.digest !== undefined && !t.forGood)
      .toArray();
    if (!waiting.length) return;
    const inTrash = new Set((await this.pictureRowsIn(projectId, 'trash')).map((r) => r.digest));
    for (const t of waiting) {
      if (inTrash.has(t.digest!)) continue;
      if (drop) await pdb.tombstones.delete([projectId, t.path]);
      else await pdb.tombstones.put({ ...t, forGood: true });
    }
  }

  /**
   * Puts a picture of the trash back in the book's pictures (F4, constraint 2), under the id it
   * had, so that every picture line that names it shows it again; nothing rewrites a line. In this
   * order: its bytes into images/<id>.<ext>, to be pushed; then its list entry, with the
   * description this device remembers from the trashing, else an empty one; then the trash copy is
   * deleted here, leaving a tombstone marked `forGood` (pushed or not, as above). It is not made the
   * cover again. It never writes over a live picture:
   * - the book holds the same bytes under its id: only the trash copy goes (`already-there`);
   * - the book holds other bytes under its id: it comes back as a new picture with a new id
   *   (`asNew`). Both are kept.
   * A failure part-way leaves the trash copy where it is; calling again finishes the restore.
   */
  private async restorePicture(projectId: string, path: string): Promise<TrashRestore> {
    const pdb = this.pictureDb;
    const ext = pictureExtOf(path)!;
    const wasId = unlistedId(path);
    let record: TrashedRow | undefined;
    try {
      record = await this.history.db.trashed.get([projectId, path]);
    } catch (e) {
      console.error(e); // the history database is out of reach: the picture comes back without its description
    }
    const placed = await pdb.transaction('rw', [pdb.pictures, pdb.pictureBytes, pdb.tombstones], async () => {
      const row = await pdb.pictures.get([projectId, path]);
      const stored = await pdb.pictureBytes.get([projectId, path]);
      if (!row || !stored) return null;
      const all = await pdb.pictures.where('projectId').equals(projectId).toArray();
      const live = all.find((r) => !isTrashPath(r.path) && unlistedId(r.path) === wasId);
      if (live?.digest === row.digest) return { id: wasId, ext: pictureExtOf(live.path)!, row, bytes: stored.bytes, where: 'already-there' as const };
      let id = wasId;
      if (live) {
        const taken = new Set(all.map((r) => unlistedId(r.path)));
        do id = newId();
        while (taken.has(id));
      }
      const at = picturePath(id, ext);
      await pdb.pictureBytes.put({ projectId, path: at, bytes: stored.bytes });
      await pdb.pictures.put({ projectId, path: at, digest: row.digest, size: row.size, localRev: 1, remoteRev: null, dirty: true, pushing: null });
      // A removal of this file still waiting: the picture is back, the file wins.
      await pdb.tombstones.delete([projectId, at]);
      return { id, ext, row, bytes: stored.bytes, where: 'pictures' as const };
    });
    if (!placed) throw new NotFoundError(`${path} is not in the trash`);
    const { id } = placed;
    const size = pictureSizeOfBytes(placed.bytes) ?? { width: 0, height: 0 };
    const entry: Picture = { id, ext: placed.ext, description: record?.description ?? '', ...size, bytes: placed.row.size };
    await this.updateManifest(projectId, (m) => {
      const list: unknown[] = Array.isArray(m.pictures) ? m.pictures : [];
      return list.some((v) => isEntryOf(v, id)) ? m : { ...m, pictures: [...list, entry] };
    });
    // The trash copy goes only while the picture is live with its bytes, looked at again in this
    // transaction: a sync pass may have deleted the live picture since the first one (it does so
    // on the strength of this very trash copy). The bytes are then put back from the copy.
    const at = picturePath(id, placed.ext);
    const settled = await pdb.transaction('rw', [pdb.pictures, pdb.pictureBytes, pdb.tombstones], async () => {
      const row = await pdb.pictures.get([projectId, path]);
      if (!row) return true;
      const live = await pdb.pictures.get([projectId, at]);
      if (live && live.digest !== row.digest) return false; // other bytes arrived at the path meanwhile
      if (!live) {
        const stored = await pdb.pictureBytes.get([projectId, path]);
        if (!stored) return true;
        await pdb.pictureBytes.put({ projectId, path: at, bytes: stored.bytes });
        await pdb.pictures.put({ projectId, path: at, digest: row.digest, size: row.size, localRev: 1, remoteRev: null, dirty: true, pushing: null });
        await pdb.tombstones.delete([projectId, at]);
      }
      await pdb.tombstones.put({ projectId, path, remoteRev: row.remoteRev ?? UNSEEN_PICTURE_REV, digest: row.digest, forGood: true });
      await pdb.pictures.delete([projectId, path]);
      await pdb.pictureBytes.delete([projectId, path]);
      await this.releaseWaitingRemovals(projectId);
      return true;
    });
    // The trash copy is still there: restored again from the start, beside the picture now at its path (`asNew`).
    if (!settled) return this.restorePicture(projectId, path);
    await this.forgetTrashed(projectId, [path]);
    const description = picturesOf(await this.loadManifest(projectId)).find((p) => p.id === id)?.description ?? entry.description;
    return { kind: 'picture', id, restoredTo: picturePath(id, placed.ext), title: description, where: placed.where, folderId: null, folderTitle: null, asNew: id !== wasId };
  }

  /**
   * Removes this device's clean copy of a trash picture that another device restored or deleted
   * for good, or that was removed from the storage by hand (D6 for pictures, F4, G7), with its
   * bytes and its record. Pictures have no history: nothing is kept. It refuses (false, the copy
   * stays) a copy still to be pushed, never synced, or changed since `expectedLocalRev`. True when
   * the copy is gone. Throws NotInTrashError for any path that is not a picture in trash/.
   */
  async applyPictureTrashRemoved(projectId: string, path: string, expectedLocalRev: number): Promise<boolean> {
    if (!isPictureTrash(path)) throw new NotInTrashError(path);
    const pdb = this.pictureDb;
    const gone = await pdb.transaction('rw', [pdb.pictures, pdb.pictureBytes, pdb.tombstones], async () => {
      const row = await pdb.pictures.get([projectId, path]);
      if (!row) return true;
      if (row.dirty || row.remoteRev === null || row.localRev !== expectedLocalRev) return false;
      await pdb.pictures.delete([projectId, path]);
      await pdb.pictureBytes.delete([projectId, path]);
      await this.releaseWaitingRemovals(projectId, true);
      return true;
    });
    if (gone) await this.forgetTrashed(projectId, [path]);
    return gone;
  }

  /**
   * Remembers, on this device only (F17, F19), that a picture went to the trash: when, and with
   * `known` its description and whether it was the cover. Without `known` it simply arrived there
   * (pulled by sync): the time is noted unless this device already has a record. Written straight
   * to the history database, after the picture's own write: it never rides on a transaction of
   * the main database (as `noteTrashed` does for text). Never throws.
   */
  private async notePictureTrashed(projectId: string, path: string, known?: { description: string; wasCover: boolean }): Promise<void> {
    const { trashed } = this.history.db;
    try {
      if (!known && (await trashed.get([projectId, path]))) return;
      await trashed.put({ projectId, path, at: now(), parentId: null, afterId: null, ...known });
    } catch (e) {
      console.error(e);
    }
  }

  /**
   * Removes this device's clean copy of a trash file that another device restored or deleted for
   * good (D6), keeping its text as a version first. It refuses (false, the file stays) when the
   * file is dirty, was never synced or changed since `expectedLocalRev`, and when its text could not be kept (T2
   * review I2): after this the version is the only copy on the device, so there is no removal
   * without it. A blank file has nothing to keep and goes. True when the file is gone.
   */
  async applyTrashRemoved(projectId: string, path: string, expectedLocalRev: number): Promise<boolean> {
    const { db } = this;
    if (!textTrashOf(path)) throw new NotInTrashError(path);
    const seen = await db.files.get([projectId, path]);
    if (!seen) return true;
    // Never a file changed here or never synced: that is this device's own text, to be pushed.
    if (seen.dirty || seen.remoteRev === null || seen.localRev !== expectedLocalRev) return false;
    const blank = bodyOf(seen.text).trim() === '';
    const version = await this.keepText(projectId, seen, 'remote-delete');
    if (!version && !blank) return false;
    const gone = await this.tx('rw', [db.files], async () => {
      const row = await db.files.get([projectId, path]);
      if (!row) return true;
      if (row.dirty || row.localRev !== expectedLocalRev) return false;
      await db.files.delete([projectId, path]);
      return true;
    });
    if (gone) await this.forgetTrashed(projectId, [path]);
    return gone;
  }

  /**
   * A card's text file (world/<id>.md) whose card was deleted for good on another device (Rule the
   * World, Task 2): its text is kept as a `remote-delete` version, then the file is removed here.
   * Refuses (false, the file stays) as applyTrashRemoved does: a file that is dirty, was never
   * synced or changed since `expectedLocalRev`, and one whose text could not be kept. A card with
   * no text has nothing to keep and goes. True when the file is gone. Throws for any other path.
   */
  async applyCardRemoved(projectId: string, path: string, expectedLocalRev: number): Promise<boolean> {
    const { db } = this;
    if (!isCardTextPath(path)) throw new Error(`Not a card's text file: ${JSON.stringify(path)}`);
    const seen = await db.files.get([projectId, path]);
    if (!seen) return true;
    if (seen.dirty || seen.remoteRev === null || seen.localRev !== expectedLocalRev) return false;
    const blank = bodyOf(seen.text).trim() === '';
    const version = await this.keepText(projectId, seen, 'remote-delete');
    if (!version && !blank) return false;
    return this.tx('rw', [db.files], async () => {
      const row = await db.files.get([projectId, path]);
      if (!row) return true;
      if (row.dirty || row.localRev !== expectedLocalRev) return false;
      await db.files.delete([projectId, path]);
      return true;
    });
  }

  /**
   * The items removed from the trash on another device whose text this device kept (F6): those
   * with a `remote-delete` version and no file of the book, live or in the trash, under their id.
   * Newest removal first. A card of the world deleted for good on another device is one too, when
   * its text file is not here (kind `card`).
   */
  async removedFromTrash(projectId: string): Promise<RemovedItem[]> {
    const present = new Set((await this.filePaths(projectId)).flatMap((path) => parsePath(path)?.id ?? cardIdOf(path) ?? []));
    const out: RemovedItem[] = [];
    for (const v of await this.history.listRemoved(projectId, present)) {
      const got = await this.history.readVersion(v.id);
      if (!got) continue;
      const kind = isCardTextPath(v.path) ? 'card' : trashKindOf(v.path, got.text);
      out.push({ itemId: v.itemId, versionId: v.id, title: v.title, kind, removedAt: v.at, words: v.words, bytes: v.bytes });
    }
    return out;
  }

  /**
   * `Restore as new` (F6): the text of a version of an item that is no longer in the book or the
   * trash comes back as a new scene at the end of the book, or a new entry, under a new id. The
   * item's earlier versions go with it, so it is no longer listed as removed. Null, changing
   * nothing, when the version is gone, is another book's or project.json's, or a file of the book
   * carries the item's id.
   */
  async restoreRemoved(projectId: string, versionId: string): Promise<TrashRestore | null> {
    const { db } = this;
    const got = await this.history.readVersion(versionId);
    if (!got || got.version.projectId !== projectId) return null;
    if (isCardTextPath(got.version.path)) return this.restoreRemovedCard(projectId, got.version.itemId, got.text);
    const from = parsePath(got.version.path);
    if (!from) return null;
    const kind = from.area === 'bible' || (from.area === 'trash' && trashHolds(got.version.path, got.text) === 'bible') ? 'bible' : 'scene';
    const id = newId();
    const restored = await this.tx('rw', [db.projects, db.files, db.sceneIndex], async (): Promise<TrashRestore | null> => {
      if (await this.itemPresent(projectId, got.version.itemId)) return null;
      const m = await this.loadManifest(projectId);
      if (kind === 'bible') {
        const { meta, body } = parseBibleFile(got.text);
        await this.putFile(projectId, biblePath(id), serializeBibleFile({ ...meta, id, updated: now() }, body));
        await db.projects.update(projectId, { updated: now() });
        return { kind, id, restoredTo: biblePath(id), title: meta.title, where: 'bible', folderId: null, folderTitle: null, asNew: true };
      }
      const { meta, body } = parseSceneFile(got.text);
      const target = manuscriptPath(id, from.ext);
      const text = serializeSceneFile({ ...meta, id, updated: now() }, body);
      await this.putFile(projectId, target, text);
      await this.putManifest(projectId, { ...m, binder: [...m.binder, { id, type: 'scene' }] });
      return { kind, id, restoredTo: target, title: titleOfFile(target, text), where: 'end-of-book', folderId: null, folderTitle: null, asNew: true };
    });
    if (!restored) return null;
    try {
      await this.history.moveItem(projectId, got.version.itemId, id);
    } catch (e) {
      console.error(e); // the text is back; it is still listed as removed until its versions can be moved or deleted
    }
    return restored;
  }

  /**
   * `Restore as new` for a card deleted for good on another device: its kept text comes back as a
   * new Idea card under a new id, by restoreCard's rule for a board that is gone (the first board in
   * free space, else a new board `Restored cards`), and takes the card's earlier versions with it.
   */
  private async restoreRemovedCard(projectId: string, itemId: string, text: string): Promise<TrashRestore | null> {
    const id = newId();
    const restored = await this.tx('rw', this.worldTables, async (): Promise<TrashRestore | null> => {
      if (await this.itemPresent(projectId, itemId)) return null;
      const { meta, body } = parseCardFile(text);
      const at = new Date();
      const { world } = await this.worldState(projectId);
      const to = await this.fallbackBoard(projectId, world);
      await this.putFile(projectId, cardTextPath(id), serializeCardFile({ ...meta, id, updated: at.toISOString() }, body));
      const p = newPlacing(id, to.boardId, at);
      await this.putFile(projectId, cardPlacingPath(id), serializeWorldRecord({ kind: 'placing', value: { ...p, place: { v: to.spot, at: p.place.at } } }));
      await this.db.projects.update(projectId, { updated: at.toISOString() });
      return { kind: 'card', id, restoredTo: cardTextPath(id), title: meta.title, where: to.where, folderId: null, folderTitle: null, asNew: true, boardId: to.boardId, boardTitle: to.boardTitle };
    });
    if (!restored) return null;
    try {
      await this.history.moveItem(projectId, itemId, id);
    } catch (e) {
      console.error(e); // the card is back; it is still listed as removed until its versions can be moved or deleted
    }
    return restored;
  }

  /**
   * `Clear history` in Settings for a whole book (F33, I1): every version and earlier replace of
   * the book, except the version that lists each item removed from the trash on another device:
   * that may be the only copy of its text, and leaves only by that list's own `Delete for good`
   * (or with the book). Resolves to how many it spared.
   */
  async clearBookHistory(projectId: string): Promise<{ spared: number }> {
    // A card deleted for good on another device is listed there too, so its kept text is spared (Rule the World).
    const spare = new Set((await this.removedFromTrash(projectId)).map((r) => r.versionId));
    await this.history.clearHistory(projectId, undefined, spare);
    return { spared: spare.size };
  }

  /**
   * `Delete for good` in the list of items removed on another device (F6, constraint 4): deletes
   * the item's versions on this device. Throws, changing nothing, when a file of the book carries
   * the item's id (its versions are that file's history), for project.json, and for an item that is
   * not listed there (no `remote-delete` version, T3 review M5).
   */
  async deleteRemoved(projectId: string, itemId: string): Promise<void> {
    if (itemId === MANIFEST_PATH || (await this.itemPresent(projectId, itemId))) throw new Error(`${itemId} is in the book or its trash: its earlier versions are not deleted here`);
    if (!(await this.history.listVersions(projectId, itemId)).some((v) => v.reason === 'remote-delete')) throw new Error(`${itemId} is not listed as removed from the trash on another device`);
    await this.history.clearHistory(projectId, itemId);
    await this.forgetTrashed(projectId, trashPaths(itemId));
  }

  // ---- Plotris storylines: the storyline board's columns, storylines and happenings under plot/. ----
  // Each change reads the records again inside its transaction, runs one pure change of
  // src/plot/ops.ts and writes only the records whose text changed (putFile: dirty, so the next
  // sync sends them). A change that cannot be made throws PlotError (or NotFoundError for a book
  // that is not here) and writes nothing. The caller asks for a sync (src/app/usePlot.ts).

  /** Every file under plot/ of the book (a key range, no path literal). */
  async plotFiles(projectId: string): Promise<{ path: string; text: string }[]> {
    const rows = await this.db.files
      .where('[projectId+path]')
      .between([projectId, `${PLOT_FOLDER}/`], [projectId, `${PLOT_FOLDER}/\uffff`])
      .toArray();
    return rows.map(({ path, text }) => ({ path, text }));
  }

  /**
   * Runs one change of src/plot/ops.ts over the book's board in one transaction and writes what it
   * gives. Resolves the change's result. NotFoundError for a book that is not here; PlotError when
   * the change cannot be made. A record this version cannot read is never written.
   */
  async changePlot<T>(projectId: string, change: (rec: PlotRecords, now: Date, makeId: () => string) => PlotChange<T>): Promise<T> {
    return this.tx('rw', [this.db.projects, this.db.files, this.db.sceneIndex, this.db.tombstones], async () => {
      if (!(await this.db.projects.get(projectId))) throw new NotFoundError(`Project ${projectId} not found`);
      const rec = readPlotRecords(await this.plotFiles(projectId));
      const { writes, result } = change(rec, new Date(), newId);
      let wrote = false;
      for (const w of writes) {
        const path = pathOfPlotRecord(w);
        if (rec.blocked.has(path)) throw new PlotError('not-found');
        const text = serializePlotRecord(w);
        if ((await this.db.files.get([projectId, path]))?.text === text) continue;
        await this.putFile(projectId, path, text);
        wrote = true;
      }
      if (wrote) await this.db.projects.update(projectId, { updated: now() });
      return result;
    });
  }

  /**
   * Carries the old plot grid over to the board (src/plot/carryOver.ts), once: only for a book with
   * plot lines and no record under plot/ yet. project.json is not written. Resolves whether it wrote.
   */
  async carryOverPlotGrid(projectId: string): Promise<boolean> {
    const index = await this.sceneIndex(projectId);
    return this.tx('rw', [this.db.projects, this.db.files, this.db.sceneIndex, this.db.tombstones], async () => {
      if (!(await this.db.projects.get(projectId))) throw new NotFoundError(`Project ${projectId} not found`);
      if ((await this.plotFiles(projectId)).some((f) => isPlotRecordPath(f.path))) return false;
      const files = carryOverFiles(await this.loadManifest(projectId), index);
      for (const f of files) await this.putFile(projectId, f.path, f.text);
      return files.length > 0;
    });
  }

  addPlotColumn(projectId: string, input: { name: string; index?: number }): Promise<string> {
    return this.changePlot(projectId, (r, t, id) => plotOps.addColumn(r, input, t, id));
  }
  renamePlotColumn(projectId: string, id: string, name: string): Promise<boolean> {
    return this.changePlot(projectId, (r, t) => plotOps.renameColumn(r, id, name, t));
  }
  movePlotColumn(projectId: string, id: string, index: number): Promise<boolean> {
    return this.changePlot(projectId, (r, t) => plotOps.moveColumn(r, id, index, t));
  }
  removePlotColumn(projectId: string, id: string): Promise<{ moved: number; to: string | null }> {
    return this.changePlot(projectId, (r, t) => plotOps.removeColumn(r, id, t));
  }
  addStoryline(projectId: string, input: { name: string; colour?: StorylineColour; index?: number }): Promise<string> {
    return this.changePlot(projectId, (r, t, id) => plotOps.addStoryline(r, input, t, id));
  }
  renameStoryline(projectId: string, id: string, name: string): Promise<boolean> {
    return this.changePlot(projectId, (r, t) => plotOps.renameStoryline(r, id, name, t));
  }
  recolourStoryline(projectId: string, id: string, colour: StorylineColour): Promise<boolean> {
    return this.changePlot(projectId, (r, t) => plotOps.recolourStoryline(r, id, colour, t));
  }
  moveStoryline(projectId: string, id: string, index: number): Promise<boolean> {
    return this.changePlot(projectId, (r, t) => plotOps.moveStoryline(r, id, index, t));
  }
  removeStoryline(projectId: string, id: string): Promise<{ removed: number; stayed: number }> {
    return this.changePlot(projectId, (r, t) => plotOps.removeStoryline(r, id, t));
  }
  addHappening(projectId: string, input: { columnId: string; storylineId: string; title: string; text?: string; sceneId?: string | null; index?: number }): Promise<string> {
    return this.changePlot(projectId, (r, t, id) => plotOps.addHappening(r, input, t, id));
  }
  editHappening(projectId: string, id: string, change: { title?: string; text?: string }): Promise<boolean> {
    return this.changePlot(projectId, (r, t) => plotOps.editHappening(r, id, change, t));
  }
  moveHappening(projectId: string, id: string, to: { columnId: string; storylineId: string; index?: number }): Promise<boolean> {
    return this.changePlot(projectId, (r, t) => plotOps.moveHappening(r, id, to, t));
  }
  removeHappening(projectId: string, id: string): Promise<true> {
    return this.changePlot(projectId, (r, t) => plotOps.removeHappening(r, id, t));
  }
  /** Undo of removeHappening: false when it is not removed (any more) or not here. */
  restoreHappening(projectId: string, id: string): Promise<boolean> {
    return this.changePlot(projectId, (r, t) => plotOps.restoreHappening(r, id, t));
  }
  setHappeningStorylines(projectId: string, id: string, storylineIds: readonly string[]): Promise<boolean> {
    return this.changePlot(projectId, (r, t) => plotOps.setStorylines(r, id, storylineIds, t));
  }
  mergeHappenings(projectId: string, id: string, otherId: string): Promise<true> {
    return this.changePlot(projectId, (r, t) => plotOps.mergeHappenings(r, id, otherId, t));
  }
  splitHappening(projectId: string, id: string): Promise<string[]> {
    return this.changePlot(projectId, (r, t, makeId) => plotOps.splitHappening(r, id, t, makeId));
  }
  startStorylineHere(projectId: string, happeningId: string, name: string): Promise<string> {
    return this.changePlot(projectId, (r, t, makeId) => plotOps.startStorylineHere(r, happeningId, name, t, makeId));
  }
  linkHappeningScene(projectId: string, id: string, sceneId: string | null): Promise<boolean> {
    return this.changePlot(projectId, (r, t) => plotOps.linkScene(r, id, sceneId, t));
  }

  /** The sync snapshot of the files under plot/ alone, by key range (the record phase of a pass). */
  async plotSnapshot(projectId: string): Promise<{ files: SyncFile[]; tombstones: { path: string; remoteRev: string }[] }> {
    return this.snapshotOf(projectId, PLOT_FOLDER);
  }

  /**
   * Saves a record of the board merged from this device's copy and the storage's at
   * `remote.remoteRev`, as saveMergedWorld does. Refuses (false) if the row changed since
   * `expectedLocalRev` or is gone. No version is kept. Throws for any other path.
   */
  async saveMergedPlot(projectId: string, path: string, text: string, expectedLocalRev: number, remote: { text: string; remoteRev: string }): Promise<boolean> {
    if (!isPlotRecordPath(path)) throw new Error(`Not a record of the storyline board: ${JSON.stringify(path)}`);
    const { db } = this;
    return this.tx('rw', [db.files], async () => {
      const row = await db.files.get([projectId, path]);
      if (row?.localRev !== expectedLocalRev) return false;
      await db.files.put({ ...row, text, localRev: row.localRev + 1, remoteRev: remote.remoteRev, dirty: text !== remote.text, pushing: null, at: this.stamp() });
      return true;
    });
  }

  // ---- Rule the World (Task 3): boards, cards, lines, areas, the trash, merging and moving. ----

  /** Every file under world/ of the book: cards' text, placings and boards (a key range, no path literal). */
  async worldFiles(projectId: string): Promise<{ path: string; text: string }[]> {
    const rows = await this.db.files
      .where('[projectId+path]')
      .between([projectId, `${WORLD_FOLDER}/`], [projectId, `${WORLD_FOLDER}/\uffff`])
      .toArray();
    return rows.map(({ path, text }) => ({ path, text }));
  }

  /** The world as it is stored, with the records that could be read (boards deleted for good among them) and the cards' texts. */
  private async worldState(projectId: string): Promise<WorldState> {
    const files = await this.worldFiles(projectId);
    const placings = new Map<string, Placing>();
    const boards = new Map<string, BoardFile>();
    const texts = new Map<string, string>();
    for (const f of files) {
      const card = cardIdOf(f.path);
      if (card !== null) {
        texts.set(card, f.text);
        continue;
      }
      const r = parseWorldRecord(f.path, f.text);
      if (r === null || r === 'newer') continue;
      if (r.kind === 'placing') placings.set(r.value.card, r.value);
      else boards.set(r.value.board, r.value);
    }
    return { world: buildWorld(files), placings, boards, texts };
  }

  /**
   * Read-modify-write of a card's placing inside the caller's transaction: read again, changed by
   * `change` (with setReg), written through putFile only when it serialises otherwise than what is
   * stored. A card with text and no placing yet gets one whose registers are all at EPOCH, so that
   * only what `change` sets can beat a real placing arriving later (Review Focus 1). Resolves true
   * when written, false when nothing changed, null when there is no placing to change (none and no
   * text, or one this version cannot read or must not write).
   */
  private async updatePlacing(projectId: string, cardId: string, change: (p: Placing) => Placing): Promise<boolean | null> {
    const path = cardPlacingPath(cardId);
    const row = await this.db.files.get([projectId, path]);
    let base: Placing;
    if (row) {
      const r = parseWorldRecord(path, row.text);
      if (r === null || r === 'newer' || r.kind !== 'placing') return null;
      base = r.value;
    } else {
      if (!(await this.db.files.get([projectId, cardTextPath(cardId)]))) return null;
      base = newPlacing(cardId, '', new Date(EPOCH));
    }
    const text = serializeWorldRecord({ kind: 'placing', value: change(base) });
    if (row?.text === text) return false;
    if (!row && text === serializeWorldRecord({ kind: 'placing', value: base })) return false;
    await this.putFile(projectId, path, text);
    return true;
  }

  /** As updatePlacing, for a board file: null when it is not here or cannot be read. */
  private async updateBoardFile(projectId: string, boardId: string, change: (b: BoardFile) => BoardFile): Promise<boolean | null> {
    const path = boardFilePath(boardId);
    const row = await this.db.files.get([projectId, path]);
    if (!row) return null;
    const r = parseWorldRecord(path, row.text);
    if (r === null || r === 'newer' || r.kind !== 'board') return null;
    const text = serializeWorldRecord({ kind: 'board', value: change(r.value) });
    if (row.text === text) return false;
    await this.putFile(projectId, path, text);
    return true;
  }

  /** The tables every world write runs over. */
  private get worldTables(): Table[] {
    return [this.db.projects, this.db.files, this.db.sceneIndex, this.db.tombstones];
  }

  /** A new board file, last in the order; inside the caller's transaction. */
  private async putNewBoard(projectId: string, world: World, name: string): Promise<string> {
    const id = newId();
    const orders = [...world.boards, ...world.trashedBoards].map((b) => b.order);
    const order = orders.length ? Math.floor(Math.max(...orders)) + 1 : 1;
    await this.putFile(projectId, boardFilePath(id), serializeWorldRecord({ kind: 'board', value: newBoardFile(id, worldName(name) || UNTITLED_BOARD, order, new Date()) }));
    return id;
  }

  /** A new board, last in the order; an empty name is `Untitled board`. NotFoundError for a book that is not here. */
  async createBoard(projectId: string, name: string): Promise<string> {
    return this.tx('rw', this.worldTables, async () => {
      if (!(await this.db.projects.get(projectId))) throw new NotFoundError(`Project ${projectId} not found`);
      return this.putNewBoard(projectId, (await this.worldState(projectId)).world, name);
    });
  }

  /** Renames or reorders a board. False when the board is not here or cannot be read. */
  async changeBoard(projectId: string, boardId: string, change: { name?: string; order?: number }): Promise<boolean> {
    return this.tx('rw', this.worldTables, async () => {
      const done = await this.updateBoardFile(projectId, boardId, (b) => {
        let next = b;
        if (change.name !== undefined) next = { ...next, name: setReg(next.name, worldName(change.name) || UNTITLED_BOARD) };
        if (change.order !== undefined && Number.isFinite(change.order)) next = { ...next, order: setReg(next.order, change.order) };
        return next;
      });
      return done !== null;
    });
  }

  /**
   * Sets several boards' orders in one transaction (a move in the list of boards, its undo and its
   * redo). A change with `was` is left alone unless the board's order is `was` now (a newer change,
   * here or from another device, is never written over); so is a board not here or unreadable. With
   * `allOrNothing`, one left alone leaves them all. Resolves how many were written and left alone; a
   * failure throws and writes none.
   */
  async changeBoardOrders(
    projectId: string,
    changes: readonly { boardId: string; order: number; was?: number }[],
    opts: { allOrNothing?: boolean } = {},
  ): Promise<{ written: number; skipped: number }> {
    return this.tx('rw', this.worldTables, async () => {
      const now = new Date();
      const plan: { path: string; text: string }[] = [];
      let skipped = 0;
      for (const c of changes) {
        const path = boardFilePath(c.boardId);
        const row = await this.db.files.get([projectId, path]);
        const r = row ? parseWorldRecord(path, row.text) : null;
        if (!row || r === null || r === 'newer' || r.kind !== 'board' || !Number.isFinite(c.order) || (c.was !== undefined && r.value.order.v !== c.was)) {
          skipped++;
          continue;
        }
        const text = serializeWorldRecord({ kind: 'board', value: { ...r.value, order: setReg(r.value.order, c.order, now) } });
        if (text !== row.text) plan.push({ path, text });
      }
      if (opts.allOrNothing && skipped > 0) return { written: 0, skipped };
      for (const f of plan) await this.putFile(projectId, f.path, f.text);
      return { written: changes.length - skipped, skipped };
    });
  }

  /**
   * Names, moves, resizes or removes an area of a board; makes it when new. False when the board is
   * not here or cannot be read, or `areaId` is no app id. With `was` (an undo or a redo), false,
   * changing nothing, when the area is not there or its place and size are not `was` (a newer change).
   * With `wasArea`, false, changing nothing, unless the area is there with that name, place and size,
   * gone or not as it says (an undo or redo of drawing or deleting it, which may find it gone).
   */
  async setArea(
    projectId: string,
    boardId: string,
    areaId: string,
    change: { name?: string; rect?: Rect; gone?: boolean; was?: Rect; wasArea?: { name: string; rect: Rect; gone: boolean } },
  ): Promise<boolean> {
    if (!isAppId(areaId)) return false;
    return this.tx('rw', this.worldTables, async () => {
      let other = false;
      const done = await this.updateBoardFile(projectId, boardId, (b) => {
        const at = new Date(EPOCH).toISOString();
        const prev = b.areas[areaId];
        if (change.was !== undefined) {
          const w = worldRect(change.was);
          const r = prev?.rect.v;
          if (!prev || prev.gone.v || !r || r.x !== w.x || r.y !== w.y || r.w !== w.w || r.h !== w.h) {
            other = true;
            return b;
          }
        }
        if (change.wasArea !== undefined) {
          const w = worldRect(change.wasArea.rect);
          const r = prev?.rect.v;
          const same = !!prev && !!r && prev.gone.v === change.wasArea.gone && prev.name.v === worldName(change.wasArea.name) && r.x === w.x && r.y === w.y && r.w === w.w && r.h === w.h;
          if (!same) {
            other = true;
            return b;
          }
        }
        if (!prev && change.gone === true) return b; // no area to remove: nothing is written
        let area: AreaRec = prev ?? { name: { v: '', at }, rect: { v: { x: 0, y: 0, w: 0, h: 0 }, at }, gone: { v: true, at } };
        if (!prev) area = { ...area, gone: setReg(area.gone, false) };
        if (change.name !== undefined) area = { ...area, name: setReg(area.name, worldName(change.name)) };
        if (change.rect !== undefined) area = { ...area, rect: setReg(area.rect, worldRect(change.rect)) };
        if (change.gone !== undefined) area = { ...area, gone: setReg(area.gone, change.gone) };
        return { ...b, areas: { ...b.areas, [areaId]: area } };
      });
      return done !== null && !other;
    });
  }

  /** A new card on a live board: its text file and its placing. NotFoundError when the board is not here or not live. */
  async createCard(
    projectId: string,
    input: { boardId: string; title: string; body?: string; x: number; y: number; width?: CardWidth; state?: CardState },
  ): Promise<string> {
    const id = newId();
    await this.tx('rw', this.worldTables, async () => {
      if (!(await this.db.projects.get(projectId))) throw new NotFoundError(`Project ${projectId} not found`);
      const { world } = await this.worldState(projectId);
      if (!world.boards.some((b) => b.id === input.boardId)) throw new NotFoundError(`Board ${input.boardId} not found`);
      const at = new Date();
      const meta: CardMeta = { id, title: worldName(input.title), updated: at.toISOString() };
      await this.putFile(projectId, cardTextPath(id), serializeCardFile(meta, input.body ?? ''));
      const p = newPlacing(id, input.boardId, at);
      const value: Placing = {
        ...p,
        place: { v: { x: coord(input.x), y: coord(input.y) }, at: p.place.at },
        width: { v: input.width ?? 'm', at: p.width.at },
        state: { v: input.state ?? 'idea', at: p.state.at },
      };
      await this.putFile(projectId, cardPlacingPath(id), serializeWorldRecord({ kind: 'placing', value }));
    });
    return id;
  }

  /** A card's title and text. NotFoundError when its text file is not here. */
  async readCard(projectId: string, id: string): Promise<{ meta: CardMeta; body: string }> {
    const row = await this.db.files.get([projectId, cardTextPath(id)]);
    if (!row) throw new NotFoundError(`Card ${id} not found`);
    const parsed = parseCardFile(row.text);
    parsed.meta.id = id; // the file name is the id, whatever the front matter says
    return parsed;
  }

  /**
   * Writes a card's title and text, as writeBibleEntry does: refuses a card whose text file is gone
   * (deleted for good, or removed by sync), so a late autosave cannot bring it back, and keeps the
   * stored text in History by the rule `options.keep` names. The title is made one line of at most
   * 200 characters (not trimmed: the writer may be typing a space).
   */
  async writeCard(projectId: string, meta: CardMeta, body: string, options: WriteOptions = {}): Promise<void> {
    const stamped: CardMeta = { ...meta, title: oneLine(meta.title, NAME_MAX), updated: now() };
    const text = serializeCardFile(stamped, body);
    const find = () => this.db.files.get([projectId, cardTextPath(meta.id)]);
    await this.writeKept(projectId, find, () => ({ text, body, updated: stamped.updated }), options.keep, `Card ${meta.id} not found`);
  }

  /**
   * Moves, resizes, re-states or links cards to Sideworld, each card's placing in one write, all in
   * one transaction. A value this version could not write back (a board or entry id of another
   * shape) is left out. With `onBoard`, a card no longer on that board, or in the trash (a sync pass
   * moved it while the writer dragged it there), is left as it is. Resolves how many placings were written.
   */
  async placeCards(projectId: string, changes: CardChange[]): Promise<number> {
    return (await this.placeCardsChecked(projectId, changes)).written;
  }

  /**
   * placeCards, also saying how many cards were left as they are because they were not as expected:
   * not here, off `onBoard` or in the trash, or with a value other than `was` names (an undo or a redo
   * applies only to what its step wrote, never over a newer change from another device).
   */
  async placeCardsChecked(projectId: string, changes: CardChange[]): Promise<{ written: number; skipped: number; skippedIds: string[] }> {
    return this.tx('rw', this.worldTables, async () => {
      let written = 0;
      let skipped = 0;
      const skippedIds: string[] = [];
      for (const c of changes) {
        let ok = true;
        const done = await this.updatePlacing(projectId, c.id, (p) => {
          const w = c.was;
          const differs =
            !!w &&
            ((w.boardId !== undefined && p.board.v !== w.boardId) ||
              (w.x !== undefined && p.place.v.x !== coord(w.x)) ||
              (w.y !== undefined && p.place.v.y !== coord(w.y)) ||
              (w.width !== undefined && p.width.v !== w.width) ||
              (w.state !== undefined && p.state.v !== w.state));
          if ((c.onBoard !== undefined && (p.board.v !== c.onBoard || p.bin.v !== 'no')) || differs) {
            ok = false;
            return p;
          }
          let next = p;
          if (c.boardId !== undefined && isAppId(c.boardId)) next = { ...next, board: setReg(next.board, c.boardId) };
          if (c.x !== undefined || c.y !== undefined) next = { ...next, place: setReg(next.place, { x: coord(c.x ?? next.place.v.x), y: coord(c.y ?? next.place.v.y) }) };
          if (c.width !== undefined) next = { ...next, width: setReg(next.width, c.width) };
          if (c.state !== undefined) next = { ...next, state: setReg(next.state, c.state) };
          if (c.sideworld !== undefined && (c.sideworld === null || ENTRY_REF.test(c.sideworld))) next = { ...next, sideworld: setReg(next.sideworld, c.sideworld) };
          return next;
        });
        if (done) written++;
        if (done === null || !ok) {
          skipped++;
          skippedIds.push(c.id);
        }
      }
      return { written, skipped, skippedIds };
    });
  }

  /**
   * Draws, relabels or removes the line from `from` to `to` (kept in `from`'s placing, keyed by
   * `to`: at most one in each direction). A label is one line of at most 40 characters. With no
   * `gone`, the line is there afterwards. 'no-card' when either card has no text file, the two are
   * one, or `from`'s placing cannot be changed. With `was` (the label of the line there now, null
   * for no line), 'other', changing nothing, when the line is not so (an undo or redo never writes
   * over a newer change).
   */
  async setLine(projectId: string, from: string, to: string, change: { label?: string; gone?: boolean; was?: string | null }): Promise<'set' | 'same' | 'no-card' | 'other'> {
    if (from === to || !isAppId(from) || !isAppId(to)) return 'no-card';
    return this.tx('rw', this.worldTables, async () => {
      if (!(await this.db.files.get([projectId, cardTextPath(to)]))) return 'no-card';
      let other = false;
      const done = await this.updatePlacing(projectId, from, (p) => {
        const prev = p.lines[to];
        if (change.was !== undefined) {
          const now = prev && !prev.gone ? prev.label : null;
          const want = change.was === null ? null : oneLine(change.was, LABEL_MAX).trim();
          if (now !== want) {
            other = true;
            return p;
          }
        }
        const gone = change.gone ?? false;
        if (!prev && gone) return p; // no line to remove
        const label = change.label !== undefined ? oneLine(change.label, LABEL_MAX).trim() : (prev?.label ?? '');
        return { ...p, lines: { ...p.lines, [to]: withLine(prev, label, gone) } };
      });
      return done === null ? 'no-card' : other ? 'other' : done ? 'set' : 'same';
    });
  }

  /**
   * Turns the line from `from` to `to` round, label and all. 'taken' (nothing changes) when a line
   * the other way is there; 'no-line' when there is no line to turn; with `was`, 'other' when its
   * label is not `was` (an undo or redo never writes over a newer change).
   */
  async flipLine(projectId: string, from: string, to: string, was?: string): Promise<'flipped' | 'taken' | 'no-line' | 'other'> {
    return this.tx('rw', this.worldTables, async () => {
      const { placings, texts } = await this.worldState(projectId);
      const line = placings.get(from)?.lines[to];
      if (!line || line.gone || !texts.has(to)) return 'no-line';
      if (was !== undefined && line.label !== oneLine(was, LABEL_MAX).trim()) return 'other';
      const back = placings.get(to)?.lines[from];
      if (back && !back.gone) return 'taken';
      if (!placings.has(to) && (await this.db.files.get([projectId, cardPlacingPath(to)]))) return 'no-line'; // a placing this version cannot write
      await this.updatePlacing(projectId, to, (p) => ({ ...p, lines: { ...p.lines, [from]: withLine(p.lines[from], line.label, false) } }));
      await this.updatePlacing(projectId, from, (p) => ({ ...p, lines: { ...p.lines, [to]: withLine(p.lines[to], line.label, true) } }));
      return 'flipped';
    });
  }

  /** Moves cards to the trash (`bin: trash`); a card already in it, or deleted for good, is left as it is. */
  async trashCards(projectId: string, ids: string[]): Promise<void> {
    await this.tx('rw', this.worldTables, async () => {
      // A card with text and no placing yet starts from one at EPOCH, whose bin reads `no`: it is trashed too.
      for (const id of ids) await this.updatePlacing(projectId, id, (p) => (p.bin.v === 'no' ? { ...p, bin: setReg(p.bin, 'trash') } : p));
    });
  }

  /** Moves a board to the trash with its cards: the cards' placings do not change, so restoring the board brings them back as they were. */
  async trashBoard(projectId: string, boardId: string): Promise<void> {
    await this.tx('rw', this.worldTables, async () => {
      await this.updateBoardFile(projectId, boardId, (b) => (b.bin.v === 'no' ? { ...b, bin: setReg(b.bin, 'trash') } : b));
    });
  }

  /**
   * The cards and boards the Trash screen lists. A card with text that is in the trash; one that
   * reads deleted for good with its text here all the same (another device pushed its text back);
   * one left on a board deleted for good (its text arrived after). A board in the trash, with the
   * cards that went with it.
   */
  private worldTrash(state: WorldState): { cards: { id: string; at: string }[]; boards: { id: string; at: string; cards: string[] }[] } {
    const { world, placings, boards } = state;
    const cards: { id: string; at: string }[] = [];
    for (const id of world.cards.keys()) {
      const p = placings.get(id);
      if (!p) continue;
      if (p.bin.v !== 'no') cards.push({ id, at: p.bin.at });
      else {
        const b = boards.get(p.board.v);
        if (b?.bin.v === 'gone') cards.push({ id, at: b.bin.at });
      }
    }
    const trashed = [...boards.values()]
      .filter((b) => b.bin.v === 'trash')
      .map((b) => ({ id: b.board, at: b.bin.at, cards: [...placings.values()].filter((p) => p.board.v === b.board && p.bin.v === 'no').map((p) => p.card) }));
    return { cards, boards: trashed };
  }

  /** The Trash screen's rows of the world. */
  private async worldTrashItems(projectId: string): Promise<TrashItem[]> {
    const state = await this.worldState(projectId);
    const { cards, boards } = this.worldTrash(state);
    const words = (id: string) => state.world.cards.get(id)?.words ?? 0;
    const bytes = (id: string) => utf8Length(state.texts.get(id) ?? '');
    const items: TrashItem[] = cards.map((c) => ({
      path: cardTextPath(c.id),
      id: c.id,
      kind: 'card',
      title: state.world.cards.get(c.id)!.title,
      trashedAt: c.at,
      words: words(c.id),
      bytes: bytes(c.id),
    }));
    for (const b of boards) {
      const held = b.cards.filter((id) => state.texts.has(id));
      items.push({
        path: boardFilePath(b.id),
        id: b.id,
        kind: 'board',
        title: state.boards.get(b.id)!.name.v,
        trashedAt: b.at,
        words: held.reduce((n, id) => n + words(id), 0),
        bytes: held.reduce((n, id) => n + bytes(id), 0),
        cards: held.length,
      });
    }
    return items;
  }

  /**
   * Where a card goes when its own board is not there to go back to: the first board, in free
   * space; with no board, a new board named `Restored cards`. Inside the caller's transaction.
   */
  private async fallbackBoard(projectId: string, world: World): Promise<{ boardId: string; boardTitle: string; where: 'other-board' | 'new-board'; spot: { x: number; y: number } }> {
    const first = world.boards[0];
    if (first) return { boardId: first.id, boardTitle: first.name, where: 'other-board', spot: freeSpot(world, first.id) };
    const boardId = await this.putNewBoard(projectId, world, RESTORED_BOARD);
    return { boardId, boardTitle: RESTORED_BOARD, where: 'new-board', spot: { x: FREE_GAP, y: FREE_GAP } };
  }

  /**
   * Brings a card back from the trash: to its board when that board is live; otherwise to the first
   * board in free space, or to a new board `Restored cards` (fallbackBoard). Its lines come back
   * with it. NotInTrashError when the card is not listed in the trash.
   */
  async restoreCard(projectId: string, id: string): Promise<TrashRestore> {
    return this.tx('rw', this.worldTables, async (): Promise<TrashRestore> => {
      const state = await this.worldState(projectId);
      if (!this.worldTrash(state).cards.some((c) => c.id === id)) throw new NotInTrashError(cardTextPath(id));
      const card = state.world.cards.get(id)!;
      const p = state.placings.get(id)!;
      const own = state.world.boards.find((b) => b.id === p.board.v);
      let to: { boardId: string; boardTitle: string; where: 'board' | 'other-board' | 'new-board' };
      if (own) {
        await this.updatePlacing(projectId, id, (q) => ({ ...q, bin: setReg(q.bin, 'no') }));
        to = { boardId: own.id, boardTitle: own.name, where: 'board' };
      } else {
        const f = await this.fallbackBoard(projectId, state.world);
        await this.updatePlacing(projectId, id, (q) => ({ ...q, board: setReg(q.board, f.boardId), place: setReg(q.place, f.spot), bin: setReg(q.bin, 'no') }));
        to = { boardId: f.boardId, boardTitle: f.boardTitle, where: f.where };
      }
      const inTrash = to.where !== 'board' && state.world.trashedBoards.some((b) => b.id === p.board.v && b.bin === 'trash');
      return { kind: 'card', id, restoredTo: cardTextPath(id), title: card.title, folderId: null, folderTitle: null, asNew: false, ...to, ...(inTrash ? { ownBoardInTrash: true } : {}) };
    });
  }

  /** Brings a board back from the trash with its areas, its cards and their lines. NotInTrashError when it is not in the trash. */
  async restoreBoard(projectId: string, boardId: string): Promise<TrashRestore> {
    return this.tx('rw', this.worldTables, async (): Promise<TrashRestore> => {
      const { boards } = await this.worldState(projectId);
      const b = boards.get(boardId);
      if (b?.bin.v !== 'trash') throw new NotInTrashError(boardFilePath(boardId));
      await this.updateBoardFile(projectId, boardId, (x) => ({ ...x, bin: setReg(x.bin, 'no') }));
      const title = b.name.v;
      return { kind: 'board', id: boardId, restoredTo: boardFilePath(boardId), title, where: 'board', folderId: null, folderTitle: null, asNew: false, boardId, boardTitle: title };
    });
  }

  /**
   * Deletes cards and boards in the trash for good: `only` those, or all of them. A card: the
   * tombstone first (when its text was ever pushed), then its text row, then `bin: gone` in its
   * placing (which stays for ever, plan D3). A board: so for each card that went with it, then the
   * board's `bin: gone`. NotInTrashError, changing nothing, when one named is not in the trash.
   * Resolves how many rows of the trash went and the cards whose History the caller clears.
   */
  private async removeWorldFromTrash(projectId: string, only: { cards: string[]; boards: string[] } | null): Promise<{ removed: number; cards: string[] }> {
    const { db } = this;
    return this.tx('rw', this.worldTables, async () => {
      const state = await this.worldState(projectId);
      const listed = this.worldTrash(state);
      if (only) {
        for (const id of only.cards) if (!listed.cards.some((c) => c.id === id)) throw new NotInTrashError(cardTextPath(id));
        for (const id of only.boards) if (!listed.boards.some((b) => b.id === id)) throw new NotInTrashError(boardFilePath(id));
      }
      const cards = only ? listed.cards.filter((c) => only.cards.includes(c.id)) : listed.cards;
      const boards = only ? listed.boards.filter((b) => only.boards.includes(b.id)) : listed.boards;
      const cleared: string[] = [];
      const forGood = async (id: string) => {
        const path = cardTextPath(id);
        const row = await db.files.get([projectId, path]);
        if (row) {
          if (row.remoteRev != null) await db.tombstones.put({ projectId, path, remoteRev: row.remoteRev });
          await db.files.delete([projectId, path]);
        }
        await this.updatePlacing(projectId, id, (p) => ({ ...p, bin: setReg(p.bin, 'gone') }));
        cleared.push(id);
      };
      for (const c of cards) await forGood(c.id);
      for (const b of boards) {
        for (const id of b.cards) await forGood(id);
        await this.updateBoardFile(projectId, b.id, (x) => ({ ...x, bin: setReg(x.bin, 'gone') }));
      }
      if (cards.length || boards.length) await db.projects.update(projectId, { updated: now() });
      return { removed: cards.length + boards.length, cards: cleared };
    });
  }

  /** Clears the History of cards deleted for good. Rejects when it could not (their text is gone by then). */
  private async clearCardsHistory(projectId: string, ids: string[]): Promise<void> {
    for (const id of ids) await this.history.clearHistory(projectId, id);
  }

  /**
   * Merges board `fromId` into `intoId`: every card of `from` goes onto `into` together, the
   * offsets between them kept, inside a new area named after `from` placed in free space (D5); the
   * area is the cards' bounding box (each CARD_W wide, CARD_MAX_H tall) with 40 px on every side and
   * 40 more on top. Lines are kept. `from` reads `bin: gone`. Null, changing nothing, when the two
   * are one, either is not here or not live.
   */
  async mergeBoards(projectId: string, fromId: string, intoId: string): Promise<MergeUndo | null> {
    if (fromId === intoId) return null;
    return this.tx('rw', this.worldTables, async () => {
      const { world, placings } = await this.worldState(projectId);
      const from = world.boards.find((b) => b.id === fromId);
      if (!from || !world.boards.some((b) => b.id === intoId)) return null;
      // Chosen from the placings, not the texts: a card whose text has not arrived yet goes too (Review Focus 1).
      const cards = [...placings.values()]
        .filter((p) => p.board.v === fromId && p.bin.v === 'no')
        .map((p) => ({ id: p.card, x: p.place.v.x, y: p.place.v.y, width: p.width.v }));
      const undo: MergeUndo = { fromId, intoId, areaId: '', cards: cards.map((c) => ({ id: c.id, x: c.x, y: c.y })) };
      if (cards.length) {
        const spot = freeSpot(world, intoId);
        const minX = Math.min(...cards.map((c) => c.x));
        const minY = Math.min(...cards.map((c) => c.y));
        const maxX = Math.max(...cards.map((c) => c.x + CARD_W[c.width]));
        const maxY = Math.max(...cards.map((c) => c.y + CARD_MAX_H));
        const pad = 40;
        undo.areaId = newId();
        const rect = worldRect({ x: spot.x, y: spot.y, w: maxX - minX + 2 * pad, h: maxY - minY + 3 * pad });
        const at = new Date().toISOString();
        const area: AreaRec = { name: { v: from.name, at }, rect: { v: rect, at }, gone: { v: false, at } };
        await this.updateBoardFile(projectId, intoId, (b) => ({ ...b, areas: { ...b.areas, [undo.areaId]: area } }));
        undo.to = [];
        for (const c of cards) {
          const place = { x: coord(spot.x + pad + c.x - minX), y: coord(spot.y + 2 * pad + c.y - minY) };
          await this.updatePlacing(projectId, c.id, (p) => ({ ...p, board: setReg(p.board, intoId), place: setReg(p.place, place) }));
          undo.to.push({ id: c.id, ...place });
        }
      }
      await this.updateBoardFile(projectId, fromId, (b) => ({ ...b, bin: setReg(b.bin, 'gone') }));
      return undo;
    });
  }

  /**
   * Undoes a merge: each card still on `into` where the merge put it, and not in the trash, goes
   * back to `from` at its old place (one moved or trashed since, here or on another device, stays
   * where it is now); the area is removed and the board comes back. Resolves how many cards went
   * back and how many were left where they are.
   */
  async undoMerge(projectId: string, undo: MergeUndo): Promise<{ back: number; left: number }> {
    return this.tx('rw', this.worldTables, async () => {
      let back = 0;
      for (const c of undo.cards) {
        const to = undo.to?.find((t) => t.id === c.id);
        let moved = false;
        await this.updatePlacing(projectId, c.id, (p) => {
          if (p.board.v !== undo.intoId || p.bin.v !== 'no' || (to && (p.place.v.x !== to.x || p.place.v.y !== to.y))) return p;
          moved = true;
          return { ...p, board: setReg(p.board, undo.fromId), place: setReg(p.place, { x: coord(c.x), y: coord(c.y) }) };
        });
        if (moved) back++;
      }
      if (undo.areaId) {
        await this.updateBoardFile(projectId, undo.intoId, (b) => {
          const a = b.areas[undo.areaId];
          return a ? { ...b, areas: { ...b.areas, [undo.areaId]: { ...a, gone: setReg(a.gone, true) } } } : b;
        });
      }
      await this.updateBoardFile(projectId, undo.fromId, (b) => ({ ...b, bin: setReg(b.bin, 'no') }));
      return { back, left: undo.cards.length - back };
    });
  }

  /**
   * Puts a card on another live board, in free space (D5); its lines are kept. Resolves its place
   * there, or false when the card or the board is not there. With `was` (a redo), false, changing
   * nothing, when the card is not on that board at that place (a newer change).
   */
  async moveCardToBoard(projectId: string, id: string, boardId: string, was?: { boardId: string; x: number; y: number }): Promise<{ x: number; y: number } | false> {
    return this.tx('rw', this.worldTables, async () => {
      const { world } = await this.worldState(projectId);
      const card = world.cards.get(id);
      if (!card || !world.boards.some((b) => b.id === boardId)) return false;
      if (was && (card.bin !== 'no' || card.boardId !== was.boardId || card.x !== coord(was.x) || card.y !== coord(was.y))) return false;
      if (card.boardId === boardId) return { x: card.x, y: card.y };
      const spot = freeSpot(world, boardId);
      const done = await this.updatePlacing(projectId, id, (p) => ({ ...p, board: setReg(p.board, boardId), place: setReg(p.place, spot) }));
      return done === null ? false : { x: spot.x, y: spot.y };
    });
  }

  /**
   * Import a document (Task 8): new boards, last in the order in the order given, each with its
   * cards laid out from (80, 80) in the grid (gridFrom) in the order given, width `m`, all of the
   * board's chosen state; nothing linked. One transaction; never changes an existing file.
   * Resolves the new boards' ids. NotFoundError for a book that is not here.
   */
  async importWorld(projectId: string, boards: { name: string; state: CardState; cards: { title: string; body: string }[] }[]): Promise<string[]> {
    return this.tx('rw', this.worldTables, async () => {
      if (!(await this.db.projects.get(projectId))) throw new NotFoundError(`Project ${projectId} not found`);
      const { world } = await this.worldState(projectId);
      const orders = [...world.boards, ...world.trashedBoards].map((b) => b.order);
      const first = orders.length ? Math.floor(Math.max(...orders)) + 1 : 1;
      const at = new Date();
      const ids: string[] = [];
      for (const [i, board] of boards.entries()) {
        const boardId = newId();
        await this.putFile(projectId, boardFilePath(boardId), serializeWorldRecord({ kind: 'board', value: newBoardFile(boardId, worldName(board.name) || UNTITLED_BOARD, first + i, at) }));
        const spots = gridFrom({ x: FREE_GAP, y: FREE_GAP }, board.cards.length);
        for (const [j, card] of board.cards.entries()) {
          const id = newId();
          await this.putFile(projectId, cardTextPath(id), serializeCardFile({ id, title: worldName(card.title), updated: at.toISOString() }, card.body));
          const p = newPlacing(id, boardId, at);
          const value: Placing = { ...p, place: { v: spots[j]!, at: p.place.at }, width: { v: 'm', at: p.width.at }, state: { v: board.state, at: p.state.at } };
          await this.putFile(projectId, cardPlacingPath(id), serializeWorldRecord({ kind: 'placing', value }));
        }
        ids.push(boardId);
      }
      return ids;
    });
  }

  /** The words of the cards on the screen: not in the trash, on a live board. */
  async worldWordCount(projectId: string): Promise<number> {
    const world = buildWorld(await this.worldFiles(projectId));
    let n = 0;
    for (const c of world.cards.values()) if (isLive(world, c)) n += c.words;
    return n;
  }

  /**
   * Keeps `text`, another copy of the card at `path` (a Google Drive duplicate), as a new card in
   * the trash titled "<title> (<side>)", on the card's board, unless a card already holds the same
   * words under that title or its own. Never changes an existing file.
   */
  async keepCardCopy(projectId: string, path: string, text: string, side: 'duplicate in Google Drive'): Promise<void> {
    const of = cardIdOf(path);
    if (of === null) throw new Error(`Not a card's text file: ${JSON.stringify(path)}`);
    await this.tx('rw', this.worldTables, async () => {
      const { meta, body } = parseCardFile(text);
      const title = oneLine(`${meta.title} (${side})`, NAME_MAX);
      const state = await this.worldState(projectId);
      for (const c of state.world.cards.values()) if (c.body === body && (c.title === meta.title || c.title === title)) return;
      await this.addCardCopy(projectId, of, text, side, 'trash');
    });
  }

  /**
   * Adds `text`, another version of card `of`'s text, as a new card titled "<title> (<side>)" on
   * `of`'s board: in the trash, in free space (`trash`), or on the board beside `of` at
   * x + CARD_W[width] + 40, the same width (`beside`). Never changes an existing file. Runs inside
   * the caller's transaction over the world's tables; resolves the new card's id.
   */
  private async addCardCopy(projectId: string, of: string, text: string, side: string, where: 'trash' | 'beside'): Promise<string> {
    const { meta, body } = parseCardFile(text);
    const state = await this.worldState(projectId);
    const own = state.placings.get(of);
    const boardId = own?.board.v ?? '';
    const id = newId();
    const at = new Date();
    await this.putFile(projectId, cardTextPath(id), serializeCardFile({ ...meta, id, title: oneLine(`${meta.title} (${side})`, NAME_MAX), updated: at.toISOString() }, body));
    const p = newPlacing(id, boardId, at);
    const value: Placing =
      where === 'beside' && own
        ? { ...p, place: { v: { x: coord(own.place.v.x + CARD_W[own.width.v] + 40), y: own.place.v.y }, at: p.place.at }, width: { v: own.width.v, at: p.width.at } }
        : { ...p, place: { v: boardId ? freeSpot(state.world, boardId) : { x: 0, y: 0 }, at: p.place.at }, bin: { v: where === 'trash' ? 'trash' : 'no', at: p.bin.at } };
    await this.putFile(projectId, cardPlacingPath(id), serializeWorldRecord({ kind: 'placing', value }));
    return id;
  }

  /**
   * Keeps a card's typed words whose text file is gone (an unsaved record recovered at start, or a
   * late save of a card sync removed) as a new Idea card under a new id: on the first board in free
   * space, else on a new board `Restored cards` (restoreCard's rule for a board that is gone).
   * Resolves its id. NotFoundError when the book is not here.
   */
  async keepCardWords(projectId: string, meta: CardMeta, body: string): Promise<string> {
    const id = newId();
    await this.tx('rw', this.worldTables, async () => {
      if (!(await this.db.projects.get(projectId))) throw new NotFoundError(`Project ${projectId} not found`);
      const at = new Date();
      const { world } = await this.worldState(projectId);
      const to = await this.fallbackBoard(projectId, world);
      await this.putFile(projectId, cardTextPath(id), serializeCardFile({ ...meta, id, title: oneLine(meta.title, NAME_MAX), updated: at.toISOString() }, body));
      const p = newPlacing(id, to.boardId, at);
      await this.putFile(projectId, cardPlacingPath(id), serializeWorldRecord({ kind: 'placing', value: { ...p, place: { v: to.spot, at: p.place.at } } }));
    });
    return id;
  }

  /**
   * Sends a card to Sideworld (spec, "Send to Sideworld"): a new story bible entry of `type` with
   * the card's title and text as stored (the caller saves what is typed first), `fromCard: <id>`
   * in its front matter (kept by BibleMeta.extra), and the card's `sideworld` register set to it.
   * A copy: nothing links the two texts afterwards. Resolves the entry's id. NotFoundError when
   * the card's text is not here; an empty title makes `Untitled entry`.
   */
  async sendCardToSideworld(projectId: string, cardId: string, type: BibleType): Promise<string> {
    const entryId = newId();
    await this.tx('rw', this.worldTables, async () => {
      if (!(await this.db.projects.get(projectId))) throw new NotFoundError(`Project ${projectId} not found`);
      const { meta, body } = await this.readCard(projectId, cardId);
      const entry: BibleMeta = {
        id: entryId,
        title: meta.title.trim() || 'Untitled entry',
        type,
        aliases: [],
        updated: now(),
        extra: { fromCard: cardId },
      };
      await this.putFile(projectId, biblePath(entryId), serializeBibleFile(entry, body));
      await this.updatePlacing(projectId, cardId, (p) => ({ ...p, sideworld: setReg(p.sideworld, entryId) }));
    });
    return entryId;
  }

  // ---- Pictures (step 7): bytes in the picture database, the list in project.json. ----

  /**
   * Adds a picture (write-once, preflight F2: a new id every time). The bytes are stored first, then
   * the list entry (F1, F26); if the entry cannot be written the bytes are taken out again. Refuses,
   * storing nothing: a format other than JPEG or PNG, bytes that are not what the extension says, no
   * bytes, more than 4,000,000 bytes (PictureTooLargeError), a book whose pictures would pass 150 MB
   * (BookPicturesFullError; trashed pictures count), a book that does not exist (NotFoundError). The description is made one
   * line and trimmed. A full browser storage rejects with the database's own error.
   */
  async addPicture(projectId: string, file: NewPicture, description: string): Promise<Picture> {
    const { bytes, ext, digest } = await this.checkedPicture(file);
    const listed = picturesOf(await this.loadManifest(projectId));
    const picture: Picture = { id: '', ext, description: pictureText(description), width: file.width, height: file.height, bytes: bytes.byteLength };
    const { id, path } = await this.putNewPictureFile(projectId, bytes, ext, digest, listed);
    picture.id = id;
    try {
      await this.updateManifest(projectId, (cur) => ({ ...cur, pictures: [...(Array.isArray(cur.pictures) ? cur.pictures : []), picture] }));
    } catch (e) {
      await this.removePictureFile(projectId, path).catch(() => undefined);
      throw e;
    }
    return { ...picture };
  }

  /**
   * A picture to store, checked as addPicture checks it: JPEG or PNG, bytes that are what the
   * extension says, at most 4,000,000 bytes (PictureTooLargeError). The bytes are a copy taken at
   * once: a caller that reuses its buffer cannot change what is checked, hashed and stored (review M5).
   */
  private async checkedPicture(file: NewPicture): Promise<{ bytes: Uint8Array; ext: PictureExt; digest: string }> {
    const { ext } = file;
    const bytes = file.bytes.slice();
    if (ext !== 'jpg' && ext !== 'png') throw new Error(`Not a stored picture format: ${String(ext)}`);
    if (bytes.byteLength > MAX_PICTURE_BYTES) throw new PictureTooLargeError(`${PICTURE_FOLDER}/<new>.${ext}`, bytes.byteLength);
    if (pictureExtOfBytes(bytes) !== ext) throw new Error(`The bytes are not a ${ext === 'jpg' ? 'JPEG' : 'PNG'} picture`);
    return { bytes, ext, digest: await pictureDigest(bytes) };
  }

  /**
   * Stores checked bytes as a new picture file under a new id no picture of the book has (listed,
   * here or in the trash), in one transaction of the picture database. BookPicturesFullError when
   * the book's pictures would pass 150 MB: every picture file here, in images/ and in the trash
   * (the zip carries both), and every listed one whose bytes are not here yet.
   */
  private async putNewPictureFile(projectId: string, bytes: Uint8Array, ext: PictureExt, digest: string, listed: Picture[]): Promise<{ id: string; path: string }> {
    const pdb = this.pictureDb;
    return pdb.transaction('rw', [pdb.pictures, pdb.pictureBytes], async () => {
      const rows = await pdb.pictures.where('projectId').equals(projectId).toArray();
      const here = new Set(rows.map((r) => r.path));
      const inBook =
        rows.reduce((sum, r) => sum + r.size, 0) +
        listed.filter((p) => !here.has(picturePath(p.id, p.ext))).reduce((sum, p) => sum + p.bytes, 0);
      if (inBook + bytes.byteLength > MAX_BOOK_PICTURE_BYTES) throw new BookPicturesFullError(rows.some((r) => isTrashPath(r.path)));
      const taken = new Set([...listed.map((p) => p.id), ...rows.map((r) => r.path.replace(/^.*\/|\..*$/g, ''))]);
      let id: string;
      do id = newId();
      while (taken.has(id));
      const path = picturePath(id, ext);
      await pdb.pictureBytes.put({ projectId, path, bytes });
      await pdb.pictures.put({ projectId, path, digest, size: bytes.byteLength, localRev: 1, remoteRev: null, dirty: true, pushing: null });
      return { id, path };
    }).catch((e: unknown) => {
      throw (e as { inner?: unknown }).inner instanceof BookPicturesFullError ? (e as { inner: Error }).inner : e;
    });
  }

  /**
   * Replace picture… (2026-12-13): `file` takes the place of picture `id` everywhere the book
   * shows it, as a new picture with a new id (pictures are written once, preflight F2; the sync
   * never writes over a picture file). In this order:
   * 1. the file is checked and stored as addPicture does (the same refusals; nothing changes);
   * 2. each text that shows the picture (pictureUses: scenes, sketchpads, entries, live cards) is
   *    kept in History (`picture`); a text History cannot keep stops the replace;
   * 3. in one transaction of the main database, each of those texts gets its picture lines pointed
   *    at the new file (repointPictures: the path only; descriptions, captions and every other byte
   *    stay), each only while it is still the text that was kept; the book's list gets the new
   *    picture in the old one's place, with its description, and the cover moves with it. A failure
   *    here changes no text and no list, and the new file is taken out again;
   * 4. the old picture goes to the trash as Move to trash leaves it (restorable, with its
   *    description). Should that fail, the old file stays in images/ unlisted: nothing is lost.
   * The caller writes what the writer typed first. Resolves the new picture, the old one's file
   * (`replaced`), the texts written and how many there were. NotFoundError for a picture neither listed nor here.
   */
  async replacePicture(projectId: string, id: string, file: NewPicture): Promise<{ picture: Picture; replaced: PictureFile; places: number; changed: string[] }> {
    const { bytes, ext, digest } = await this.checkedPicture(file);
    const m = await this.loadManifest(projectId);
    const row = await this.pictureRow(projectId, id);
    const was = picturesOf(m).find((p) => p.id === id);
    if (!row && !was) throw new NotFoundError(`Picture ${id} not found`);
    const from = { id, ext: row ? pictureExtOf(row.path)! : was!.ext };
    const uses = await this.pictureUses(projectId, id);
    const seen: FileRow[] = [];
    for (const use of uses) {
      const r = await this.db.files.get([projectId, use.path]);
      if (!r) continue;
      if (!(await this.keepText(projectId, r, 'picture'))) throw new HistoryNotKeptError(use.path);
      seen.push(r);
    }
    const listed = picturesOf(m);
    const added = await this.putNewPictureFile(projectId, bytes, ext, digest, listed);
    const to = { id: added.id, ext };
    const picture: Picture = { id: added.id, ext, description: was?.description ?? '', width: file.width, height: file.height, bytes: bytes.byteLength };
    let changed: string[];
    try {
      changed = await this.tx('rw', [this.db.projects, this.db.files, this.db.sceneIndex], async () => {
        const written: string[] = [];
        const updated = now();
        for (const before of seen) {
          const cur = await this.db.files.get([projectId, before.path]);
          if (!cur || cur.localRev !== before.localRev) throw new Error(`${before.path} changed while the picture was being replaced`);
          const text = repointedFile(cur, from, to, updated);
          if (text === null) continue;
          await this.putFile(projectId, cur.path, text);
          written.push(cur.path);
        }
        const current = await this.loadManifest(projectId);
        const list: unknown[] = Array.isArray(current.pictures) ? current.pictures : [];
        const at = list.findIndex((v) => isEntryOf(v, id));
        const pictures = at < 0 ? [...list.filter((v) => !isEntryOf(v, id)), picture] : list.flatMap((v, i) => (i === at ? [picture] : isEntryOf(v, id) ? [] : [v]));
        const next: Manifest = { ...current, pictures };
        if (current.cover === id) next.cover = picture.id;
        await this.putManifest(projectId, next);
        await this.db.projects.update(projectId, { updated });
        return written;
      });
    } catch (e) {
      await this.removePictureFile(projectId, added.path).catch((gone: unknown) => console.error(gone));
      throw e;
    }
    // The old picture leaves as Move to trash takes it, with what the list said of it (F19).
    const known = { description: was?.description ?? '', wasCover: m.cover === id };
    try {
      if (row) {
        const trashedTo = await this.movePictureToTrash(projectId, id, row);
        await this.notePictureTrashed(projectId, trashedTo, known);
      } else if (was && (await this.getBinding(projectId))) {
        // Its bytes are not here yet: as trashPicture marks it, the next pass keeps it in the trash.
        await this.pictureDb.tombstones.put({ projectId, path: picturePath(was.id, was.ext), remoteRev: UNSEEN_PICTURE_REV });
        await this.notePictureTrashed(projectId, pictureTrashPath(was.id, was.ext), known);
      }
    } catch (e) {
      console.error('The replaced picture could not be moved to the trash; it stays in images/', e);
    }
    return { picture: { ...picture }, replaced: from, places: changed.length, changed };
  }

  /**
   * A picture's bytes, their SHA-256 digest, and its list entry (one made from the file when the list
   * lacks it). NotFoundError when its bytes are not here.
   */
  async readPicture(projectId: string, id: string): Promise<{ picture: Picture; bytes: Uint8Array; digest: string }> {
    const row = await this.pictureRow(projectId, id);
    const stored = row && (await this.pictureDb.pictureBytes.get([projectId, row.path]));
    if (!row || !stored) throw new NotFoundError(`Picture ${id} is not on this device`);
    const picture = picturesOf(await this.loadManifest(projectId)).find((p) => p.id === id) ?? unlisted(row);
    return { picture, bytes: stored.bytes, digest: row.digest };
  }

  /**
   * The book's pictures: the list in project.json, each with whether its bytes are here, then every
   * picture file in images/ the list does not name (description empty). Reads no bytes.
   */
  async listPictures(projectId: string): Promise<{ picture: Picture; here: boolean }[]> {
    const listed = picturesOf(await this.loadManifest(projectId));
    const rows = await this.pictureRowsIn(projectId, PICTURE_FOLDER);
    const here = new Set(rows.map((r) => r.path));
    const named = new Set(listed.map((p) => picturePath(p.id, p.ext)));
    return [
      ...listed.map((picture) => ({ picture, here: here.has(picturePath(picture.id, picture.ext)) })),
      ...rows.filter((r) => !named.has(r.path)).map((r) => ({ picture: unlisted(r), here: true })),
    ];
  }

  /**
   * Where a picture that is not here is (for its empty frame): `listed` in the book's list (its bytes
   * not on this device yet), `in-trash` in the book's trash under its own name, else `none`. One read
   * of the list and, for a picture not listed, one of the trash: no more than the frame read before.
   */
  async pictureWhereabouts(projectId: string, id: string, ext: PictureExt): Promise<'listed' | 'in-trash' | 'none'> {
    if (picturesOf(await this.loadManifest(projectId)).some((p) => p.id === id)) return 'listed';
    return (await this.pictureDb.pictures.get([projectId, pictureTrashPath(id, ext)])) ? 'in-trash' : 'none';
  }

  /**
   * Changes the picture's own description, in the list only (preflight F18): never a scene's text.
   * A picture file the list does not name gets an entry. NotFoundError for a picture neither listed nor here.
   */
  async describePicture(projectId: string, id: string, description: string): Promise<void> {
    const row = await this.pictureRow(projectId, id);
    const text = pictureText(description);
    await this.tx('rw', [this.db.projects, this.db.files], async () => {
      const m = await this.loadManifest(projectId);
      const list: unknown[] = Array.isArray(m.pictures) ? m.pictures : [];
      const at = list.findIndex((v) => isEntryOf(v, id));
      if (at < 0 && !row) throw new NotFoundError(`Picture ${id} not found`);
      const next = at < 0 ? [...list, { ...unlisted(row!), description: text }] : list.map((v, i) => (i === at ? { ...(v as object), description: text } : v));
      await this.putManifest(projectId, { ...m, pictures: next });
    });
  }

  /**
   * Moves a picture to the trash (preflight F19): first its list entry goes (and the cover, if it was
   * the cover), then its bytes move to trash/<id>.<ext>, leaving a tombstone for images/<id>.<ext> if
   * it was ever pushed. A trash copy with the same bytes already there is kept; one with other bytes
   * is left alone and this copy goes in under a new name. If the bytes cannot be moved, the entry and
   * the cover are put back. Text that
   * uses the picture is not changed (it shows an empty frame). A listed picture whose bytes are not
   * here yet loses its entry and, in a linked book, is marked to go to the trash when a pass sees
   * its file. NotFoundError for a picture neither listed nor here.
   */
  async trashPicture(projectId: string, id: string): Promise<void> {
    const row = await this.pictureRow(projectId, id);
    let removed: { entries: unknown[]; at: number; cover: boolean } = { entries: [], at: 0, cover: false };
    await this.tx('rw', [this.db.projects, this.db.files], async () => {
      const m = await this.loadManifest(projectId);
      const list: unknown[] = Array.isArray(m.pictures) ? m.pictures : [];
      const entries = list.filter((v) => isEntryOf(v, id));
      if (!entries.length && !row) throw new NotFoundError(`Picture ${id} not found`);
      removed = { entries, at: Math.max(0, list.findIndex((v) => isEntryOf(v, id))), cover: m.cover === id };
      if (!entries.length && !removed.cover) return;
      const next: Manifest = { ...m, pictures: list.filter((v) => !isEntryOf(v, id)) };
      if (removed.cover) delete next.cover;
      await this.putManifest(projectId, next);
    });
    const pdb = this.pictureDb;
    if (!row) {
      // The bytes are not here yet. In a linked book the file is marked: the next pass reads it,
      // keeps it in the trash and removes it from images/, instead of pulling it back in.
      const entry = picturesOf({ pictures: removed.entries })[0];
      if (entry && (await this.getBinding(projectId))) {
        await pdb.tombstones.put({ projectId, path: picturePath(entry.id, entry.ext), remoteRev: UNSEEN_PICTURE_REV });
        // The description waits at the path the pass will give the trash copy (keepPictureInTrash).
        await this.notePictureTrashed(projectId, pictureTrashPath(entry.id, entry.ext), { description: entry.description, wasCover: removed.cover });
      }
      return;
    }
    let trashedTo = '';
    try {
      trashedTo = await this.movePictureToTrash(projectId, id, row);
    } catch (e) {
      // The entry goes back where it was (review M4). If even that fails, the caller is told both.
      const restored = await this.updateManifest(projectId, (m) => {
        const list: unknown[] = Array.isArray(m.pictures) ? m.pictures : [];
        const back = list.some((v) => isEntryOf(v, id)) ? [] : removed.entries;
        const at = Math.min(removed.at, list.length);
        const next: Manifest = { ...m, pictures: [...list.slice(0, at), ...back, ...list.slice(at)] };
        if (removed.cover && m.cover === undefined) next.cover = id;
        return next;
      }).then(
        () => null,
        (failed: unknown) => failed,
      );
      if (restored === null) throw e;
      console.error('A picture could not be moved to the trash, and its entry could not be put back', e, restored);
      const why = (x: unknown) => (x instanceof Error ? x.message : String(x));
      throw new Error(`${why(e)} The picture's entry could not be put back in the list: ${why(restored)}`);
    }
    // What the list said of it goes with the entry: kept on this device, for the trash and a restore (F19).
    const entry = picturesOf({ pictures: removed.entries })[0];
    await this.notePictureTrashed(projectId, trashedTo, { description: entry?.description ?? '', wasCover: removed.cover });
  }

  /**
   * Moves the bytes of picture `id` (its row in images/) to the trash, in one transaction of the
   * picture database: to trash/<id>.<ext>, leaving a tombstone for images/<id>.<ext> if it was ever
   * pushed. Write-once: a trash copy with the same bytes already there is kept; one with other
   * bytes is left alone and this copy goes in under a new name. Resolves the trash path.
   */
  private async movePictureToTrash(projectId: string, id: string, row: PictureRow): Promise<string> {
    const pdb = this.pictureDb;
    return pdb.transaction('rw', [pdb.pictures, pdb.pictureBytes, pdb.tombstones], async () => {
      const stored = await pdb.pictureBytes.get([projectId, row.path]);
      const ext = pictureExtOf(row.path)!;
      let trash = pictureTrashPath(id, ext);
      let earlier = await pdb.pictures.get([projectId, trash]);
      // Write-once: a trash copy already there is kept. If it holds other bytes (the picture was
      // trashed before and came back changed), a trash copy with these bytes under another name
      // is kept instead (review I1: the trash does not grow), or this copy goes in under a new name.
      if (earlier && earlier.digest !== row.digest) {
        const same = (await pdb.pictures.where('projectId').equals(projectId).toArray()).find((r) => isTrashPath(r.path) && r.digest === row.digest);
        if (same) [trash, earlier] = [same.path, same];
      }
      while (earlier && earlier.digest !== row.digest) {
        trash = pictureTrashPath(newId(), ext);
        earlier = await pdb.pictures.get([projectId, trash]);
      }
      if (!earlier) {
        if (!stored) throw new Error(`The bytes of ${row.path} are missing`);
        await pdb.pictureBytes.put({ projectId, path: trash, bytes: stored.bytes });
        await pdb.pictures.put({ ...row, path: trash, localRev: 1, remoteRev: null, dirty: true, pushing: null });
      }
      if (row.remoteRev != null) await pdb.tombstones.put({ projectId, path: row.path, remoteRev: row.remoteRev, digest: row.digest });
      await pdb.pictures.delete([projectId, row.path]);
      await pdb.pictureBytes.delete([projectId, row.path]);
      return trash;
    });
  }

  /**
   * Takes back a picture this device has just added, before any text uses it (the writer cancelled
   * while it was being stored, review M2). One never sent to the storage goes as if it had never
   * been added: its list entry first (and the cover, if it was), then its bytes (constraint 1's
   * order). One already sent, or sent meanwhile, is moved to the trash instead (trashPicture).
   */
  async withdrawPicture(projectId: string, id: string): Promise<void> {
    const row = await this.pictureRow(projectId, id);
    if (!row || row.remoteRev !== null) return this.trashPicture(projectId, id);
    await this.updateManifest(projectId, (m) => {
      const list: unknown[] = Array.isArray(m.pictures) ? m.pictures : [];
      if (!list.some((v) => isEntryOf(v, id)) && m.cover !== id) return m;
      const next: Manifest = { ...m, pictures: list.filter((v) => !isEntryOf(v, id)) };
      if (next.cover === id) delete next.cover;
      return next;
    });
    const pdb = this.pictureDb;
    const sent = await pdb.transaction('rw', [pdb.pictures, pdb.pictureBytes], async () => {
      const now = await pdb.pictures.get([projectId, row.path]);
      if (!now) return false;
      if (now.remoteRev !== null) return true;
      await pdb.pictures.delete([projectId, row.path]);
      await pdb.pictureBytes.delete([projectId, row.path]);
      return false;
    });
    if (sent) await this.trashPicture(projectId, id);
  }

  /** Makes a listed picture the cover, or (null) leaves the book without one. NotFoundError for a picture not in the list. */
  async setCover(projectId: string, id: string | null): Promise<void> {
    await this.updateManifest(projectId, (m) => {
      if (id === null) {
        if (!('cover' in m)) return m;
        const next = { ...m };
        delete next.cover;
        return next;
      }
      if (!picturesOf(m).some((p) => p.id === id)) throw new NotFoundError(`Picture ${id} is not in the book`);
      return m.cover === id ? m : { ...m, cover: id };
    });
  }

  /**
   * Where a picture is used (preflight F19): the scenes and note pages in binder order, then any other
   * scene file, then the story bible entries, then the live cards of Rule the World, whose text
   * holds its line (alone in its paragraph). Trashed scenes and cards do not count. `unsaved` gives text typed and not saved yet for a file's path
   * (its title and body), which counts instead of the stored text.
   */
  async pictureUses(
    projectId: string,
    id: string,
    unsaved: (path: string) => { title: string; body: string } | null = () => null,
  ): Promise<PictureUse[]> {
    const m = await this.loadManifest(projectId);
    const row = (await this.pictureRow(projectId, id)) ?? (await this.pictureRowsIn(projectId, 'trash')).find((r) => unlisted(r).id === id);
    const ext = row ? pictureExtOf(row.path)! : picturesOf(m).find((p) => p.id === id)?.ext;
    if (!ext) return [];
    const rows = [...(await this.filesIn(projectId, 'manuscript')), ...(await this.filesIn(projectId, 'bible'))].filter(
      (r) => splitBookPath(r.path)?.ext === 'md',
    );
    const order = new Map(sceneIds(m.binder).map((sceneId, i) => [scenePath('novel', sceneId), i]));
    const rank = (path: string) => (isBiblePath(path) ? Infinity : (order.get(path) ?? order.size));
    rows.sort((a, b) => rank(a.path) - rank(b.path) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    const books = rows.flatMap(({ path, text }) => {
      const typed = unsaved(path);
      const { meta, body } = typed ? { meta: { title: typed.title }, body: typed.body } : isBiblePath(path) ? parseBibleFile(text) : parseSceneFile(text);
      return usesPicture(body, id, ext) ? [{ path, title: meta.title }] : [];
    });
    // Then the cards on the screen of Rule the World (not in the trash, on a live board): board by
    // board in the boards' order, each board's in reading order (D8).
    const world = buildWorld(await this.worldFiles(projectId));
    const cards = world.boards.flatMap((b) =>
      cardsOn(world, b.id).flatMap((card) => {
        const path = cardTextPath(card.id);
        const { title, body } = unsaved(path) ?? card;
        return usesPicture(body, id, ext) ? [{ path, title }] : [];
      }),
    );
    return [...books, ...cards];
  }

  /**
   * Every picture file of the book with its bytes, images/ and trash/, by path. For the book zip
   * only: this is the one read that loads every picture's bytes.
   */
  async pictureFiles(projectId: string): Promise<{ path: string; bytes: Uint8Array }[]> {
    const rows = await this.pictureDb.pictureBytes.where('projectId').equals(projectId).toArray();
    return rows.map(({ path, bytes }) => ({ path, bytes })).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  }

  /**
   * Stores a picture file as it is (opening a book zip): a new file, to be pushed. Write-once: a
   * picture already at the path is never replaced (Error). Refuses a path that is not a picture's.
   */
  async writePictureFile(projectId: string, path: string, given: Uint8Array): Promise<void> {
    const bytes = given.slice(); // copied at once, then checked, hashed and stored (review M5)
    if (!isPicturePath(path)) throw new Error(`Not a picture path: ${JSON.stringify(path)}`);
    if (bytes.byteLength > MAX_PICTURE_BYTES) throw new PictureTooLargeError(path, bytes.byteLength);
    const digest = await pictureDigest(bytes);
    const pdb = this.pictureDb;
    await pdb.transaction('rw', [pdb.pictures, pdb.pictureBytes], async () => {
      if (await pdb.pictures.get([projectId, path])) throw new Error(`${path} already exists`);
      await pdb.pictureBytes.put({ projectId, path, bytes });
      await pdb.pictures.put({ projectId, path, digest, size: bytes.byteLength, localRev: 1, remoteRev: null, dirty: true, pushing: null });
    });
  }

  /** The row of picture `id` in images/ (either extension), or undefined. */
  private async pictureRow(projectId: string, id: string): Promise<PictureRow | undefined> {
    for (const ext of ['jpg', 'png'] as const) {
      const row = await this.pictureDb.pictures.get([projectId, picturePath(id, ext)]);
      if (row) return row;
    }
    return undefined;
  }

  /** The picture rows (no bytes) in one folder of the book. */
  private async pictureRowsIn(projectId: string, folder: string): Promise<PictureRow[]> {
    return this.pictureDb.pictures.where('[projectId+path]').between([projectId, `${folder}/`], [projectId, `${folder}/\uffff`]).toArray();
  }

  /** The text files in one folder of the book. */
  private async filesIn(projectId: string, folder: string): Promise<FileRow[]> {
    return this.db.files.where('[projectId+path]').between([projectId, `${folder}/`], [projectId, `${folder}/\uffff`]).toArray();
  }

  private async removePictureFile(projectId: string, path: string): Promise<void> {
    const pdb = this.pictureDb;
    await pdb.transaction('rw', [pdb.pictures, pdb.pictureBytes], async () => {
      await pdb.pictures.delete([projectId, path]);
      await pdb.pictureBytes.delete([projectId, path]);
    });
  }

  // ---- Picture sync support (step 7): the picture phase of a pass. Rows only, bytes one at a time. ----

  /** Every picture row (no bytes) and picture tombstone of the book. */
  async pictureSyncSnapshot(projectId: string): Promise<{ files: PictureSyncFile[]; tombstones: PictureSyncTombstone[] }> {
    const pdb = this.pictureDb;
    return pdb.transaction('r', [pdb.pictures, pdb.tombstones], async () => {
      const rows = await pdb.pictures.where('projectId').equals(projectId).toArray();
      const tombstones = await pdb.tombstones.where('projectId').equals(projectId).toArray();
      return {
        files: rows.map(({ path, digest, size, localRev, remoteRev, dirty }) => ({ path, digest, size, localRev, remoteRev, dirty })),
        tombstones: tombstones.map(({ path, remoteRev, digest, forGood }) => ({ path, remoteRev, ...(digest === undefined ? {} : { digest }), ...(forGood ? { forGood: true } : {}) })),
      };
    });
  }

  /** The bytes of one picture file (to push it), or null when they are not here. */
  async pictureBytesAt(projectId: string, path: string): Promise<Uint8Array | null> {
    return (await this.pictureDb.pictureBytes.get([projectId, path]))?.bytes ?? null;
  }

  /**
   * Records that the picture with `digest` (the row at `pushedLocalRev`) is in the storage as
   * `remoteRev`. If the file has gone from its path meanwhile (moved to the trash while its push
   * was on the way), a tombstone for the pushed revision is left instead, marked `forGood` for a
   * path in trash/; a row that now holds other bytes is left alone.
   */
  async markPicturePushed(projectId: string, path: string, pushedLocalRev: number, remoteRev: string, digest: string): Promise<void> {
    const exists = (await this.db.projects.get(projectId)) !== undefined;
    const pdb = this.pictureDb;
    await pdb.transaction('rw', [pdb.pictures, pdb.tombstones], async () => {
      const row = await pdb.pictures.get([projectId, path]);
      if (!row) {
        // A trash copy leaves its path only for good (restored, deleted for good, the trash
        // emptied): so does the file this push put in the storage (F4). In images/ the removal
        // waits for the trash copy the trashing made; with none here (the picture was withdrawn
        // while this push was on its way, step 7 final review M13) there is nothing to wait for.
        if (!exists) return;
        const waits = !isTrashPath(path) && (await this.pictureRowsIn(projectId, 'trash')).some((r) => r.digest === digest);
        await pdb.tombstones.put({ projectId, path, remoteRev, digest, ...(waits ? {} : { forGood: true }) });
        return;
      }
      if (row.digest !== digest) return;
      await pdb.pictures.put({ ...row, remoteRev, dirty: row.dirty && row.localRev !== pushedLocalRev, pushing: null });
    });
  }

  /**
   * Stores a picture pulled from the storage: clean at `remoteRev`, its bytes in a buffer of their
   * own, its digest taken from the bytes as stored. With `expectedLocalRev` null the path must be
   * free; otherwise the row there must be the clean one the pass saw (a file changed outside the
   * app). A free path where a removal waits (the picture was trashed, or deleted for good, here
   * while this pull was on its way) is not free: only the pass that settles that removal pulls
   * over it, with `overRemoval` (step 7, 3b review M1); the tombstone then goes (the picture is
   * back). False, storing nothing, when that does not hold or the book is not on this device.
   * A picture that arrives in trash/ gets its arrival time on this device (F17).
   */
  async applyPicturePull(
    projectId: string,
    path: string,
    bytes: Uint8Array,
    remoteRev: string,
    expectedLocalRev: number | null,
    overRemoval = false,
  ): Promise<boolean> {
    if (!isPicturePath(path)) throw new Error(`Not a picture path: ${JSON.stringify(path)}`);
    if (!(await this.db.projects.get(projectId))) return false;
    const own = bytes.slice();
    const digest = await pictureDigest(own);
    const pdb = this.pictureDb;
    const stored = await pdb.transaction('rw', [pdb.pictures, pdb.pictureBytes, pdb.tombstones], async () => {
      const row = await pdb.pictures.get([projectId, path]);
      if (expectedLocalRev === null ? row : !row || row.dirty || row.localRev !== expectedLocalRev) return false;
      if (!row && !overRemoval && (await pdb.tombstones.get([projectId, path]))) return false;
      await pdb.pictureBytes.put({ projectId, path, bytes: own });
      await pdb.pictures.put({ projectId, path, digest, size: own.byteLength, localRev: (row?.localRev ?? 0) + 1, remoteRev, dirty: false, pushing: null });
      await pdb.tombstones.delete([projectId, path]);
      return true;
    });
    if (stored && isTrashPath(path)) await this.notePictureTrashed(projectId, path);
    return stored;
  }

  /**
   * Deletes a picture another device moved to the trash, only while the row is the clean one the
   * pass saw and, checked here in the same transaction, this device holds a trash copy with its
   * bytes: the pass saw one, but the writer may have restored it or deleted it for good since
   * (step 8), and then these would be the last copy of the bytes on this device.
   */
  async applyPictureRemoteDelete(projectId: string, path: string, expectedLocalRev: number): Promise<boolean> {
    const pdb = this.pictureDb;
    return pdb.transaction('rw', [pdb.pictures, pdb.pictureBytes], async () => {
      const row = await pdb.pictures.get([projectId, path]);
      if (!row || row.dirty || row.localRev !== expectedLocalRev) return false;
      if (!(await this.pictureRowsIn(projectId, 'trash')).some((r) => r.digest === row.digest)) return false;
      await pdb.pictures.delete([projectId, path]);
      await pdb.pictureBytes.delete([projectId, path]);
      return true;
    });
  }

  async clearPictureTombstone(projectId: string, path: string): Promise<void> {
    await this.pictureDb.tombstones.delete([projectId, path]);
  }

  /**
   * A picture in images/ that was trashed here before its bytes arrived (trashPicture): `bytes`,
   * just read from the storage, become this device's trash copy, to be pushed. Resolves the trash
   * path, also when that copy is already there with the same bytes; null when the trash holds
   * other bytes under that name (nothing is stored then).
   */
  async keepPictureInTrash(projectId: string, path: string, bytes: Uint8Array): Promise<string | null> {
    const ext = pictureExtOf(path);
    if (!ext || !path.startsWith(`${PICTURE_FOLDER}/`)) throw new Error(`Not a picture in images/: ${JSON.stringify(path)}`);
    if (!(await this.db.projects.get(projectId))) return null;
    const own = bytes.slice();
    const digest = await pictureDigest(own);
    const trash = pictureTrashPath(unlistedId(path), ext);
    const pdb = this.pictureDb;
    const kept = await pdb.transaction('rw', [pdb.pictures, pdb.pictureBytes], async () => {
      const earlier = await pdb.pictures.get([projectId, trash]);
      if (earlier) return earlier.digest === digest ? trash : null;
      await pdb.pictureBytes.put({ projectId, path: trash, bytes: own });
      await pdb.pictures.put({ projectId, path: trash, digest, size: own.byteLength, localRev: 1, remoteRev: null, dirty: true, pushing: null });
      return trash;
    });
    // trashPicture left the description there when it trashed the picture unseen; else only the time is known.
    if (kept) await this.notePictureTrashed(projectId, kept);
    return kept;
  }

  /**
   * A picture changed in two places (preflight F20): the storage's bytes stay at `path`, clean at
   * `remoteRev`, and this device's bytes, still to be pushed, become a new picture with a new id in
   * the same folder. For a picture in images/ the new one gets a list entry with the same
   * description. Resolves the new path; null, changing nothing, unless the row at `path` is the
   * unpushed one the pass saw.
   */
  async keepBothPictures(projectId: string, path: string, remoteBytes: Uint8Array, remoteRev: string, expectedLocalRev: number): Promise<string | null> {
    const ext = pictureExtOf(path);
    if (!ext) throw new Error(`Not a picture path: ${JSON.stringify(path)}`);
    const listed = picturesOf(await this.loadManifest(projectId));
    const own = remoteBytes.slice();
    const digest = await pictureDigest(own);
    const folder = path.slice(0, path.indexOf('/'));
    const pdb = this.pictureDb;
    const moved = await pdb.transaction('rw', [pdb.pictures, pdb.pictureBytes], async () => {
      const row = await pdb.pictures.get([projectId, path]);
      const mine = await pdb.pictureBytes.get([projectId, path]);
      if (!row || !mine || !row.dirty || row.localRev !== expectedLocalRev) return null;
      const rows = await pdb.pictures.where('projectId').equals(projectId).toArray();
      const taken = new Set([...listed.map((p) => p.id), ...rows.map((r) => unlistedId(r.path))]);
      let id: string;
      do id = newId();
      while (taken.has(id));
      const at = `${folder}/${id}.${ext}`;
      await pdb.pictureBytes.put({ projectId, path: at, bytes: mine.bytes });
      await pdb.pictures.put({ ...row, path: at, localRev: 1, remoteRev: null, dirty: true, pushing: null });
      await pdb.pictureBytes.put({ projectId, path, bytes: own });
      await pdb.pictures.put({ projectId, path, digest, size: own.byteLength, localRev: row.localRev + 1, remoteRev, dirty: false, pushing: null });
      return { at, id, size: row.size };
    });
    if (!moved) return null;
    if (folder === PICTURE_FOLDER) {
      const was = listed.find((p) => p.id === unlistedId(path));
      const entry: Picture = { id: moved.id, ext, description: was?.description ?? '', width: was?.width ?? 0, height: was?.height ?? 0, bytes: moved.size };
      await this.mendPictureList(projectId, [entry], []);
    }
    return moved.at;
  }

  /**
   * Mends the picture list (preflight F17) in one write: each of `add` gets an entry unless the
   * list has one with its id; every entry with an id in `remove` goes; a cover that names a
   * picture the list then lacks goes too. Resolves whether anything was written.
   */
  async mendPictureList(projectId: string, add: Picture[], remove: string[]): Promise<boolean> {
    return this.updateManifest(projectId, (m) => {
      const list: unknown[] = Array.isArray(m.pictures) ? m.pictures : [];
      const gone = new Set(remove);
      const kept = list.filter((v) => ![...gone].some((id) => isEntryOf(v, id)));
      const fresh = add.filter((p) => !gone.has(p.id) && !kept.some((v) => isEntryOf(v, p.id)));
      const listChanged = kept.length !== list.length || fresh.length > 0;
      const pictures = listChanged ? [...kept, ...fresh] : m.pictures;
      const cover = coverOf(m);
      const dangling = cover !== undefined && !picturesOf({ pictures }).some((p) => p.id === cover);
      if (!listChanged && !dangling) return m;
      const next: Manifest = { ...m };
      if (listChanged) next.pictures = pictures;
      if (dangling) delete next.cover;
      return next;
    });
  }

  /**
   * Deletes every picture row, bytes row and tombstone kept under a book id: before a book is
   * downloaded again under an id that was on this device before (rows left by a deletion made in
   * a tab on an older version would otherwise be taken for this book's pictures and removals).
   */
  async clearPictures(projectId: string): Promise<void> {
    const pdb = this.pictureDb;
    await pdb.transaction('rw', [pdb.pictures, pdb.pictureBytes, pdb.tombstones], async () => {
      for (const table of [pdb.pictures, pdb.pictureBytes, pdb.tombstones]) await table.where('projectId').equals(projectId).delete();
    });
  }

  // ---- Sync support: used by the sync engine; an unlinked book never calls these. ----

  async getBinding(projectId: string): Promise<{ provider: ProviderId; ref: unknown } | null> {
    const row = await this.db.bindings.get(projectId);
    return row ? { provider: row.provider, ref: row.ref } : null;
  }

  async setBinding(projectId: string, provider: ProviderId, ref: unknown): Promise<void> {
    await this.db.bindings.put({ projectId, provider, ref });
  }

  async clearBinding(projectId: string): Promise<void> {
    await this.db.bindings.delete(projectId);
  }

  async syncSnapshot(projectId: string): Promise<{ files: SyncFile[]; tombstones: { path: string; remoteRev: string }[] }> {
    return this.snapshotOf(projectId, null);
  }

  /**
   * The sync snapshot of the word records (stats/…) and the share records (shares/…) alone, by key
   * range: the record phase of a pass looks at a few small rows, not at every text of the book
   * again (T2 review M3).
   */
  async recordsSnapshot(projectId: string): Promise<{ files: SyncFile[]; tombstones: { path: string; remoteRev: string }[] }> {
    const [stats, shares] = await Promise.all([this.snapshotOf(projectId, STATS_FOLDER), this.snapshotOf(projectId, SHARE_FOLDER)]);
    return { files: [...stats.files, ...shares.files], tombstones: [...stats.tombstones, ...shares.tombstones] };
  }

  /** The sync snapshot of the files under world/ alone, by key range (Rule the World, Task 2: the record phase of a pass). */
  async worldSnapshot(projectId: string): Promise<{ files: SyncFile[]; tombstones: { path: string; remoteRev: string }[] }> {
    return this.snapshotOf(projectId, WORLD_FOLDER);
  }

  /** The sync snapshot of the files under notes/ alone, by key range (step 11, section E: the engine's second look at the notes when one was deleted for good). */
  async notesSnapshot(projectId: string): Promise<{ files: SyncFile[]; tombstones: { path: string; remoteRev: string }[] }> {
    return this.snapshotOf(projectId, NOTE_FOLDER);
  }

  private async snapshotOf(projectId: string, folder: string | null): Promise<{ files: SyncFile[]; tombstones: { path: string; remoteRev: string }[] }> {
    const { db } = this;
    return this.tx('r', [db.files, db.tombstones], async () => {
      const inFolder = <T, K>(table: Dexie.Table<T, K>) =>
        folder === null
          ? table.where('projectId').equals(projectId)
          : table.where('[projectId+path]').between([projectId, `${folder}/`], [projectId, `${folder}/\uffff`]);
      const files = await inFolder(db.files).toArray();
      const tombstones = await inFolder(db.tombstones).toArray();
      return {
        files: files.map(syncFileOf),
        tombstones: tombstones.map(({ path, remoteRev }) => ({ path, remoteRev })),
      };
    });
  }

  /** One file as syncSnapshot gives it, without reading the rest of the book; undefined when there is none. */
  async syncFile(projectId: string, path: string): Promise<SyncFile | undefined> {
    const row = await this.db.files.get([projectId, path]);
    return row && syncFileOf(row);
  }

  /**
   * Records that `text` (the file at `pushedLocalRev`) now exists remotely as `remoteRev`.
   * The file stays dirty if it was edited after the snapshot; if it has gone
   * meanwhile, a tombstone for the pushed revision is left instead.
   */
  async markPushed(projectId: string, path: string, pushedLocalRev: number, remoteRev: string, text: string): Promise<void> {
    const { db } = this;
    await this.tx('rw', [db.projects, db.files, db.tombstones], async () => {
      const row = await db.files.get([projectId, path]);
      if (!row) {
        if (await db.projects.get(projectId)) await db.tombstones.put({ projectId, path, remoteRev });
        return;
      }
      await db.files.put({
        ...row,
        remoteRev,
        dirty: row.dirty && row.localRev !== pushedLocalRev,
        baseText: path === MANIFEST_PATH ? text : row.baseText,
        pushing: null,
      });
    });
  }

  /** Remembers `text` as the push in flight for `path`, before the provider is called. No-op for a missing file. */
  async markPushing(projectId: string, path: string, text: string): Promise<void> {
    const { db } = this;
    await this.tx('rw', [db.files], async () => {
      const row = await db.files.get([projectId, path]);
      if (row) await db.files.put({ ...row, pushing: text });
    });
  }

  /** The remote copy at `remoteRev` is this device's own earlier push: take it as the base of the (still dirty) file. */
  async adoptRemoteRev(projectId: string, path: string, remoteRev: string): Promise<void> {
    const { db } = this;
    await this.tx('rw', [db.files], async () => {
      const row = await db.files.get([projectId, path]);
      if (row) await db.files.put({ ...row, remoteRev, pushing: null });
    });
  }

  /**
   * Makes every file of the book new to whatever remote it is linked to next: dirty, no
   * remote revision, no merge base, nothing in flight; tombstones and conflicts are dropped.
   */
  async resetSyncState(projectId: string): Promise<void> {
    const { db } = this;
    // Pictures first: should this fail, the text has not been reset either.
    const pdb = this.pictureDb;
    await pdb.transaction('rw', [pdb.pictures, pdb.tombstones], async () => {
      await pdb.pictures.where('projectId').equals(projectId).modify((row) => {
        row.remoteRev = null;
        row.dirty = true;
        row.pushing = null;
      });
      await pdb.tombstones.where('projectId').equals(projectId).delete();
    });
    await this.tx('rw', [db.files, db.tombstones, db.conflicts], async () => {
      await db.files.where('projectId').equals(projectId).modify((row) => {
        row.remoteRev = null;
        row.dirty = true;
        row.baseText = null;
        row.pushing = null;
      });
      await db.tombstones.where('projectId').equals(projectId).delete();
      await db.conflicts.where('projectId').equals(projectId).delete();
    });
  }

  /**
   * Saves a merged manifest as a local edit, unless project.json changed since the snapshot
   * (`expectedLocalRev`). The merge took in `remote` (the other device's copy at `remoteRev`), so
   * that copy becomes the base and revision this edit is on: if the push fails, the next pass
   * pushes it again instead of merging it again against the older base.
   */
  async saveMergedManifest(
    projectId: string,
    m: Manifest,
    expectedLocalRev: number,
    remote: { text: string; remoteRev: string },
  ): Promise<boolean> {
    // The list as it is before the merge is kept first, at most once an hour (F24).
    if ((await this.db.files.get([projectId, MANIFEST_PATH]))?.localRev === expectedLocalRev) await this.keepManifest(projectId, 'pull');
    return this.tx('rw', [this.db.projects, this.db.files], async () => {
      const row = await this.db.files.get([projectId, MANIFEST_PATH]);
      if (row?.localRev !== expectedLocalRev) return false;
      await this.putManifest(projectId, m);
      const saved = (await this.db.files.get([projectId, MANIFEST_PATH]))!;
      await this.db.files.put({ ...saved, remoteRev: remote.remoteRev, baseText: remote.text });
      return true;
    });
  }

  /**
   * Saves a scene file merged from this device's copy and the remote one at `remoteRev` (only the
   * marks differed): a local edit over that remote revision, to be pushed. Refuses (false) if the
   * row changed since `expectedLocalRev` (the writer saved meanwhile: the next pass looks again).
   */
  async saveMergedScene(projectId: string, path: string, text: string, expectedLocalRev: number, remoteRev: string): Promise<boolean> {
    return this.tx('rw', [this.db.projects, this.db.files, this.db.sceneIndex], async () => {
      const row = await this.db.files.get([projectId, path]);
      if (row?.localRev !== expectedLocalRev) return false;
      await this.putFile(projectId, path, text);
      const saved = (await this.db.files.get([projectId, path]))!;
      await this.db.files.put({ ...saved, remoteRev, pushing: null });
      return true;
    });
  }

  /**
   * Saves a word record merged from this device's copy and the storage's copy at
   * `remote.remoteRev` (step 10, preflight F12: two copies of one device's file): an edit over that
   * revision, to be pushed; clean when the merged record is the storage's own text. Refuses (false)
   * if the row changed since `expectedLocalRev` (words were counted meanwhile: the next pass looks
   * again) or is gone. No version is kept: a record is counts, not the writer's text.
   */
  async saveMergedStats(projectId: string, path: string, text: string, expectedLocalRev: number, remote: { text: string; remoteRev: string }): Promise<boolean> {
    if (!isStatsPath(path)) throw new Error(`Not a word record: ${JSON.stringify(path)}`);
    const { db } = this;
    return this.tx('rw', [db.files], async () => {
      const row = await db.files.get([projectId, path]);
      if (row?.localRev !== expectedLocalRev) return false;
      await db.files.put({ ...row, text, localRev: row.localRev + 1, remoteRev: remote.remoteRev, dirty: text !== remote.text, pushing: null, at: this.stamp() });
      return true;
    });
  }

  /**
   * Saves a share record merged from this device's copy and the storage's copy at
   * `remote.remoteRev` (step 11, preflight F14), or the storage's own text where this device's copy
   * could not be read: an edit over that revision, to be pushed; clean when the text is the
   * storage's own. Refuses (false) if the row changed since `expectedLocalRev` (the record was
   * saved meanwhile: the next pass looks again) or is gone. No version is kept (F4): a record is
   * not the writer's text.
   */
  async saveMergedShare(projectId: string, path: string, text: string, expectedLocalRev: number, remote: { text: string; remoteRev: string }): Promise<boolean> {
    if (!isSharePath(path)) throw new Error(`Not a share record: ${JSON.stringify(path)}`);
    const { db } = this;
    return this.tx('rw', [db.files], async () => {
      const row = await db.files.get([projectId, path]);
      if (row?.localRev !== expectedLocalRev) return false;
      await db.files.put({ ...row, text, localRev: row.localRev + 1, remoteRev: remote.remoteRev, dirty: text !== remote.text, pushing: null, at: this.stamp() });
      return true;
    });
  }

  /**
   * Saves a world record (a card's placing or a board file) merged from this device's copy and the
   * storage's copy at `remote.remoteRev`, or the storage's own text where this device's copy could
   * not be read, as saveMergedShare does: an edit over that revision, to be pushed; clean when the
   * text is the storage's own. Refuses (false) if the row changed since `expectedLocalRev` or is
   * gone. No version is kept: a record is not the writer's text. Throws for any other path.
   */
  async saveMergedWorld(projectId: string, path: string, text: string, expectedLocalRev: number, remote: { text: string; remoteRev: string }): Promise<boolean> {
    if (!isWorldRecordPath(path)) throw new Error(`Not a world record: ${JSON.stringify(path)}`);
    const { db } = this;
    return this.tx('rw', [db.files], async () => {
      const row = await db.files.get([projectId, path]);
      if (row?.localRev !== expectedLocalRev) return false;
      await db.files.put({ ...row, text, localRev: row.localRev + 1, remoteRev: remote.remoteRev, dirty: text !== remote.text, pushing: null, at: this.stamp() });
      return true;
    });
  }

  /**
   * Pulls back a file deleted here but changed remotely since: written clean at `remoteRev`,
   * appended to the binder root if a scene not in it, tombstone cleared. Refuses (false) if a
   * file exists at the path again.
   */
  async restoreScene(projectId: string, path: string, text: string, remoteRev: string): Promise<boolean> {
    const { db } = this;
    return this.tx('rw', [db.projects, db.files, db.sceneIndex, db.tombstones], async () => {
      if (await db.files.get([projectId, path])) return false;
      await this.restoreRemote(projectId, path, text, remoteRev);
      return true;
    });
  }

  /**
   * In one transaction: appends to the binder root every local manuscript scene it does not
   * name and `add` accepts, and removes every binder scene with no local file that `prune`
   * accepts. Returns whether the binder changed (nothing is written otherwise).
   */
  async reconcileBinder(
    projectId: string,
    choose: { add: (sceneId: string) => boolean; prune: (sceneId: string) => boolean },
  ): Promise<boolean> {
    const { db } = this;
    return this.tx('rw', [db.projects, db.files], async () => {
      const m = await this.loadManifest(projectId);
      const rows = await db.files.where('projectId').equals(projectId).toArray();
      const local = new Set(rows.map((r) => sceneIdOf(r.path)).filter((id): id is string => id !== null));
      // Only a file of the book's own kind is ever added (a novel never takes in a stray .fountain,
      // a screenplay never a stray .md): sync and zip carry such a file untouched, and a binder
      // entry it already has is kept.
      const own = sceneExt(m.kind);
      const addable = new Set(rows.flatMap((r) => {
        const p = parsePath(r.path);
        return p?.area === 'manuscript' && p.ext === own ? [p.id] : [];
      }));
      const named = sceneIds(m.binder);
      let binder = m.binder;
      for (const id of named) if (!local.has(id) && choose.prune(id)) binder = removeNode(binder, id).tree;
      const missing = [...addable].filter((id) => !named.includes(id) && choose.add(id)).sort();
      if (missing.length) binder = [...binder, ...missing.map((id): BinderNode => ({ id, type: 'scene' }))];
      if (binder === m.binder) return false;
      await this.putManifest(projectId, { ...m, binder });
      return true;
    });
  }

  /**
   * Keeps `text` as a new trash entry ("<title> (<side>)"), unless a trash file already holds the
   * same words (for a story bible entry: the same words, type and aliases, and its title, as it
   * is or with one of the "(<side>)" endings the app writes). It never compares with the manuscript: a Drive duplicate is
   * kept while the provider lists, before the pass pulls the copy that is used over the scene, so
   * the scene's text may be about to be replaced.
   */
  async keepTrashCopy(
    projectId: string,
    text: string,
    side: 'this device' | 'duplicate in Google Drive' = 'this device',
    /** The extension of the file the text came from: a screenplay scene's copy stays .fountain (D8). */
    ext: SceneExt = 'md',
  ): Promise<void> {
    const { db } = this;
    await this.tx('rw', [db.files, db.sceneIndex], async () => {
      const rows = (await db.files.where('projectId').equals(projectId).toArray()).filter((r) => isTrashPath(r.path));
      if (rows.some((r) => sameTrashText(r.text, text))) return;
      await this.addTrashCopy(projectId, null, text, side, ext);
    });
  }

  /**
   * Keeps `text`, from the notes/ file at `path`, as a new loose note (preflight F5: a Drive
   * duplicate of a note file). Writes nothing outside notes/; never changes an existing file.
   */
  async keepAsLooseNote(projectId: string, text: string, path: string): Promise<void> {
    const { db } = this;
    await this.tx('rw', [db.files, db.sceneIndex], () => this.addLooseNote(projectId, text, path));
  }

  /**
   * Adds `whole` (or the note's text, when it reads as a note file) as a new loose note written by the writer (no author), unless it holds no words or a
   * note event in another file than `except` already has exactly that text (two devices keeping the
   * same version make one loose note). Runs inside the caller's transaction.
   */
  private async addLooseNote(projectId: string, whole: string, except: string): Promise<void> {
    // A version that reads as a note file at that path keeps the note's text, not its front matter; anything else is kept whole (Task 3 M4).
    const text = parseNoteFile(except, whole)?.text ?? whole;
    if (text.trim() === '') return;
    const files = await this.listNoteFiles(projectId);
    const held = (f: { path: string; text: string }) => {
      const e = f.path !== except ? parseNoteFile(f.path, f.text) : null;
      return e?.kind === 'note' && e.text === text;
    };
    if (files.some(held)) return;
    const id = newId();
    await this.addNoteEvent(projectId, { id, kind: 'note', note: id, target: null, on: '', source: 'writer', at: now(), text });
  }

  async clearConflict(projectId: string, path: string): Promise<void> {
    await this.db.conflicts.delete([projectId, path]);
  }

  /**
   * Writes a pulled remote copy, unless the file is dirty or changed locally since the
   * snapshot (`expectedLocalRev`; null means it must not exist yet). Returns whether it was written.
   */
  async applyPull(projectId: string, path: string, text: string, remoteRev: string, expectedLocalRev: number | null): Promise<boolean> {
    const { db } = this;
    // Keep before you replace (constraint 1): the clean text the pull writes over is kept first.
    // The write below goes ahead only over the row that was kept (`expectedLocalRev`).
    // A word record is counts, not text (step 10, F11): nothing of it is kept. Nor of a share
    // record (step 11, F4): a kept version would hold a working link outside the list. Nor of a
    // world record (Rule the World): a placing or a board is merged by rule, not the writer's text.
    const seen =
      expectedLocalRev === null || isStatsPath(path) || isSharePath(path) || isWorldRecordPath(path) || isPlotRecordPath(path) ? undefined : await db.files.get([projectId, path]);
    if (seen && !seen.dirty && seen.localRev === expectedLocalRev) {
      if (path === MANIFEST_PATH) {
        if (seen.text !== text) await this.keepManifest(projectId, 'pull');
      } else if (bodyOf(seen.text) !== bodyOf(text)) await this.keepText(projectId, seen, 'pull');
    }
    return this.tx('rw', [db.projects, db.files, db.sceneIndex], async () => {
      const row = await db.files.get([projectId, path]);
      if (row?.dirty || (row?.localRev ?? null) !== expectedLocalRev) return false;
      await this.putSynced(projectId, path, text, remoteRev, row);
      return true;
    });
  }

  /**
   * Removes a file deleted remotely, unless it is dirty or changed since the snapshot. Returns
   * whether it is gone. Never a share record (step 11, D12) or a world record (Rule the World): one
   * is never deleted, so it stays (false).
   */
  async applyRemoteDelete(projectId: string, path: string, expectedLocalRev: number): Promise<boolean> {
    const { db } = this;
    if (isSharePath(path) || isWorldRecordPath(path) || isPlotRecordPath(path)) return false;
    // Kept first; the delete below goes ahead only for the row that was kept (`expectedLocalRev`).
    const seen = isStatsPath(path) ? undefined : await db.files.get([projectId, path]);
    if (seen && !seen.dirty && seen.localRev === expectedLocalRev) await this.keepText(projectId, seen, 'remote-delete');
    return this.tx('rw', [db.files, db.sceneIndex], async () => {
      const row = await db.files.get([projectId, path]);
      if (!row) return true;
      if (row.dirty || row.localRev !== expectedLocalRev) return false;
      await db.files.delete([projectId, path]);
      const sceneId = sceneIdOf(path);
      if (sceneId) await this.reindexScene(projectId, sceneId);
      return true;
    });
  }

  async clearTombstone(projectId: string, path: string): Promise<void> {
    await this.db.tombstones.delete([projectId, path]);
  }

  /**
   * Records a conflict for the writer to settle. Never for a word record (step 10, F12), a share
   * record (step 11, F4) or a world record (Rule the World): those are merged by rule, and nothing
   * is recorded. A card's text is the writer's: its conflict is recorded as an entry's is.
   */
  async recordConflict(projectId: string, path: string, remoteText: string, remoteRev: string): Promise<void> {
    if (isStatsPath(path) || isSharePath(path) || isWorldRecordPath(path) || isPlotRecordPath(path)) return;
    await this.db.conflicts.put({ projectId, path, remoteText, remoteRev, detectedAt: now() });
  }

  /** The local side is read live from the file row (empty if the file is gone). A word record is never listed (step 10, constraint 5), nor a share record (step 11, F4), nor a world record (Rule the World). */
  async listConflicts(projectId: string): Promise<Conflict[]> {
    const { db } = this;
    return this.tx('r', [db.files, db.conflicts], async () => {
      const rows = (await db.conflicts.where('projectId').equals(projectId).toArray()).filter(
        (c) => !isStatsPath(c.path) && !isSharePath(c.path) && !isWorldRecordPath(c.path) && !isPlotRecordPath(c.path),
      );
      return Promise.all(
        rows.map(async ({ path, remoteText, remoteRev, detectedAt }) => ({
          path,
          localText: (await db.files.get([projectId, path]))?.text ?? '',
          remoteText,
          remoteRev,
          detectedAt,
        })),
      );
    });
  }

  /**
   * `expected` is what the writer was shown (the local text, empty when the file is gone, and the
   * record's remote revision). If the live versions differ, nothing changes and 'changed' is returned
   * (also when the conflict no longer exists), so a choice never discards text that was not seen.
   * local: keep the local text, adopt the remote revision so the next push overwrites it.
   * remote: take the remote text. both (manuscript scenes only, otherwise as local):
   * keep local, and add the remote text as a new scene right after the original. On a trash/
   * path no choice drops text: the side not kept is added as another trash entry; on a manuscript
   * or bible path local and remote keep the replaced side as a trash entry too (a story bible
   * entry's copy stays an entry).
   * If the local file is gone (for example trashed): local accepts the deletion, so the
   * tombstone targets the conflict's remote revision, and the remote text of a scene, entry or
   * trash copy is kept as a trash entry ("<title> (other device)"); remote and both restore the
   * remote text at its path (appended to the binder root if a scene not in the binder).
   * A notes/ path (preflight F4) has local and remote only ('both' throws): the side not kept is
   * added as a new loose note (unless a note already holds exactly that text); no tombstone, no trash.
   * A card's text (Rule the World): see settleCardConflict. “Keep other device” keeps this device's
   * text as a `conflict` version first, as for a scene.
   */
  async resolveConflict(
    projectId: string,
    path: string,
    choice: 'local' | 'remote' | 'both',
    expected: { localText: string; remoteRev: string },
  ): Promise<'resolved' | 'changed'> {
    const { db } = this;
    const note = inNoteFolder(path);
    if (note && choice === 'both') throw new Error('A note has only “Keep this device” and “Keep other device”');
    if (choice === 'remote' && !note) {
      // “Keep other device” replaces this device's text: kept first (F13; the trash entry is made
      // as before). The choice below goes ahead only while the text is still the one kept.
      const [conflict, seen] = await Promise.all([db.conflicts.get([projectId, path]), db.files.get([projectId, path])]);
      if (conflict && seen && seen.text === expected.localText && conflict.remoteRev === expected.remoteRev && bodyOf(seen.text) !== bodyOf(conflict.remoteText)) {
        await this.keepText(projectId, seen, 'conflict');
      }
    }
    return this.tx('rw', [db.projects, db.files, db.sceneIndex, db.conflicts, db.tombstones], async () => {
      const conflict = await db.conflicts.get([projectId, path]);
      if (!conflict) return 'changed';
      const row = await db.files.get([projectId, path]);
      if (conflict.remoteRev !== expected.remoteRev || (row?.text ?? '') !== expected.localText) return 'changed';
      if (note) {
        // Preflight F4: the side not kept becomes a new loose note first; never a tombstone, never a trash file.
        await this.addLooseNote(projectId, choice === 'remote' ? (row?.text ?? '') : conflict.remoteText, path);
        if (choice === 'remote') await this.putSynced(projectId, path, conflict.remoteText, conflict.remoteRev, row);
        else if (row) await db.files.put({ ...row, localRev: row.localRev + 1, remoteRev: conflict.remoteRev, dirty: true });
        await db.conflicts.delete([projectId, path]);
        return 'resolved';
      }
      const card = cardIdOf(path);
      if (card !== null) {
        await this.settleCardConflict(projectId, path, card, choice, conflict, row);
        await db.conflicts.delete([projectId, path]);
        return 'resolved';
      }
      const trashed = isTrashPath(path);
      const sceneId = sceneIdOf(path);
      // A scene or story bible entry: the side a choice replaces is kept in the trash.
      const keepsReplaced = !trashed && (sceneId !== null || isBiblePath(path));
      if (!row) {
        if (choice === 'local') {
          // The deletion stands, but the other device's text is kept in the trash, never dropped.
          if (trashed || keepsReplaced) await this.keepReplaced(projectId, path, conflict.remoteText, '', 'other device');
          await db.tombstones.put({ projectId, path, remoteRev: conflict.remoteRev });
        } else {
          await this.restoreRemote(projectId, path, conflict.remoteText, conflict.remoteRev);
        }
      } else if (choice === 'remote') {
        await this.putSynced(projectId, path, conflict.remoteText, conflict.remoteRev, row);
        if (trashed && row.text !== conflict.remoteText) await this.addTrashCopy(projectId, path, row.text, 'this device');
        else if (keepsReplaced) await this.keepReplaced(projectId, path, row.text, conflict.remoteText, 'this device');
      } else {
        await db.files.put({ ...row, localRev: row.localRev + 1, remoteRev: conflict.remoteRev, dirty: true });
        const both = choice === 'both' && sceneId !== null && !trashed;
        if (both) await this.addOtherDeviceCopy(projectId, path, sceneId, conflict.remoteText);
        if (trashed && row.text !== conflict.remoteText) await this.addTrashCopy(projectId, path, conflict.remoteText, 'other device');
        else if (keepsReplaced && !both) await this.keepReplaced(projectId, path, conflict.remoteText, row.text, 'other device');
      }
      await db.conflicts.delete([projectId, path]);
      return 'resolved';
    });
  }

  /**
   * A card's conflict (Rule the World), inside resolveConflict's transaction. A card has no trash
   * copy: the side a choice leaves out becomes a new card on the same board, in the trash
   * ("<title> (other device)" / "<title> (this device)"); with `both` the other device's text is a
   * live card beside the original. Its placing file is never touched. A write that fails aborts the
   * transaction, so the conflict stays unless the left-out words are kept.
   */
  private async settleCardConflict(
    projectId: string,
    path: string,
    card: string,
    choice: 'local' | 'remote' | 'both',
    conflict: { remoteText: string; remoteRev: string },
    row: FileRow | undefined,
  ): Promise<void> {
    const { db } = this;
    if (!row) {
      if (choice === 'local') {
        // The deletion stands; the other device's text is kept as a card in the trash, never dropped.
        await this.addCardCopy(projectId, card, conflict.remoteText, 'other device', 'trash');
        await db.tombstones.put({ projectId, path, remoteRev: conflict.remoteRev });
      } else await this.restoreRemote(projectId, path, conflict.remoteText, conflict.remoteRev);
      return;
    }
    if (choice === 'remote') {
      await this.putSynced(projectId, path, conflict.remoteText, conflict.remoteRev, row);
      if (row.text !== conflict.remoteText) await this.addCardCopy(projectId, card, row.text, 'this device', 'trash');
      return;
    }
    await db.files.put({ ...row, localRev: row.localRev + 1, remoteRev: conflict.remoteRev, dirty: true });
    if (row.text !== conflict.remoteText) await this.addCardCopy(projectId, card, conflict.remoteText, 'other device', choice === 'both' ? 'beside' : 'trash');
  }

  /**
   * Keeps text just pulled for a file the writer is typing into, whose next save will replace it, as
   * a trash entry "<title> (other device)": the own file of a scene that had only its twin, arriving
   * while the writer types there, has no earlier revision to make a conflict of (1A re-review 2).
   */
  async keepPulledCopy(projectId: string, path: string, text: string): Promise<void> {
    const { db } = this;
    await this.tx('rw', [db.projects, db.files, db.sceneIndex], () => this.keepReplaced(projectId, path, text, '', 'other device'));
  }

  /** Keeps text a choice replaced as a trash entry, unless it equals the kept text or a trash file already holds it. */
  private async keepReplaced(projectId: string, path: string, replaced: string, kept: string, side: string): Promise<void> {
    if (replaced === kept) return;
    const rows = await this.db.files.where('projectId').equals(projectId).toArray();
    if (rows.some((r) => isTrashPath(r.path) && r.text === replaced)) return;
    await this.addTrashCopy(projectId, path, replaced, side);
  }

  private async restoreRemote(projectId: string, path: string, text: string, remoteRev: string): Promise<void> {
    await this.putSynced(projectId, path, text, remoteRev, undefined);
    await this.db.tombstones.delete([projectId, path]);
    const sceneId = sceneIdOf(path);
    if (!sceneId) return;
    const m = await this.loadManifest(projectId);
    if (!findNode(m.binder, sceneId)) await this.putManifest(projectId, { ...m, binder: [...m.binder, { id: sceneId, type: 'scene' }] });
  }

  /**
   * Keeps `text` (from `path`, or null when not known) as one more trash entry titled
   * "<title> (<side>)", so no choice drops text. A story bible entry stays an entry, a scene a scene.
   */
  private async addTrashCopy(projectId: string, path: string | null, text: string, side: string, ext: SceneExt = 'md'): Promise<void> {
    const id = newId();
    if (kindOf(path, text) === 'bible') {
      const { meta, body } = parseBibleFile(text);
      const copy: BibleMeta = { ...meta, id, title: `${meta.title} (${side})`, updated: now() };
      await this.putFile(projectId, trashPath(id, 'md'), serializeBibleFile(copy, body));
      return;
    }
    const { meta, body } = parseSceneFile(text);
    const copy: SceneMeta = { ...meta, id, title: `${meta.title} (${side})`, updated: now() };
    // A scene's copy keeps the extension of the file it came from (D8).
    await this.putFile(projectId, trashPath(id, (path && splitBookPath(path)?.ext) || ext), serializeSceneFile(copy, body));
  }

  /** "Keep both": the remote text as a new scene beside the original, in a file of the original's extension. */
  private async addOtherDeviceCopy(projectId: string, path: string, originalId: string, remoteText: string): Promise<void> {
    const m = await this.loadManifest(projectId);
    const { meta, body } = parseSceneFile(remoteText);
    const copy: SceneMeta = { ...meta, id: newId(), title: `${meta.title} (other device)`, updated: now() };
    await this.putFile(projectId, pathWithId(path, copy.id), serializeSceneFile(copy, body));
    const node: BinderNode = { id: copy.id, type: 'scene' };
    const at = findNode(m.binder, originalId);
    const binder = at ? insertNode(m.binder, at.parentId, at.index + 1, node) : [...m.binder, node];
    await this.putManifest(projectId, { ...m, binder });
  }

  private appendNode(m: Manifest, parentId: string | null, node: BinderNode): Manifest {
    if (parentId !== null) {
      const parent = findNode(m.binder, parentId)?.node;
      if (!parent || parent.type !== 'folder') throw new NotFoundError(`Folder ${parentId} not found`);
    }
    const siblings = parentId === null ? m.binder : (findNode(m.binder, parentId)!.node as { children: BinderNode[] }).children;
    return { ...m, binder: insertNode(m.binder, parentId, siblings.length, node) };
  }

  // The helpers below must run inside a transaction opened by the caller.

  private async putManifest(projectId: string, m: Manifest): Promise<void> {
    const updated = now();
    await this.db.projects.put({ id: projectId, title: m.title, kind: m.kind, updated });
    await this.putFile(projectId, MANIFEST_PATH, serializeManifest(m));
  }

  /** The single local write path: marks dirty, bumps localRev, leaves remoteRev alone, refreshes the scene index. */
  private async putFile(projectId: string, path: string, text: string): Promise<void> {
    const prev = await this.db.files.get([projectId, path]);
    const row: FileRow = {
      projectId,
      path,
      text,
      localRev: (prev?.localRev ?? 0) + 1,
      remoteRev: prev?.remoteRev ?? null,
      dirty: true,
      baseText: prev?.baseText ?? null,
      pushing: prev?.pushing ?? null,
      at: this.stamp(),
    };
    await this.db.files.put(row);
    if (!prev) this.noteArrival(projectId, path);
    await this.indexScene(projectId, path, text);
  }

  /** A text file new in trash/ (pulled, or an extra copy kept here): when it arrived, for the trash list (F17). */
  private noteArrival(projectId: string, path: string): void {
    if (textTrashOf(path)) this.noteTrashed({ projectId, path, at: now(), parentId: null, afterId: null }, true);
  }

  /**
   * Writes text that matches the remote copy `remoteRev`: clean, localRev bumped,
   * baseText kept for project.json, and the project row or scene index kept in step.
   */
  private async putSynced(projectId: string, path: string, text: string, remoteRev: string, prev: FileRow | undefined): Promise<void> {
    const isManifest = path === MANIFEST_PATH;
    await this.db.files.put({
      projectId,
      path,
      text,
      localRev: (prev?.localRev ?? 0) + 1,
      remoteRev,
      dirty: false,
      baseText: isManifest ? text : null,
      pushing: null,
      at: this.stamp(),
    });
    if (!prev) this.noteArrival(projectId, path);
    if (isManifest) {
      const m = parseManifest(text);
      await this.db.projects.put({ id: projectId, title: m.title, kind: m.kind, updated: now() });
    }
    await this.indexScene(projectId, path, text);
  }

  /** Indexes the scene's file again after one of its files went (a twin may remain, F22), or takes it out of the index. */
  private async reindexScene(projectId: string, sceneId: string): Promise<void> {
    const rest = await this.sceneRow(projectId, sceneId);
    if (rest) await this.indexScene(projectId, rest.path, rest.text);
    else await this.db.sceneIndex.delete([projectId, sceneId]);
  }

  private async indexScene(projectId: string, path: string, text: string): Promise<void> {
    const id = sceneIdOf(path);
    if (id) {
      // With both <id>.md and <id>.fountain (F22), only the file of the book's kind is the scene.
      const twin = scenePaths(id).find((p) => p !== path)!;
      if ((await this.db.files.get([projectId, twin])) && path !== scenePath(await this.bookKind(projectId), id)) return;
      const { meta, body } = parseSceneFile(text);
      const entry: SceneIndexRow = {
        projectId,
        id,
        title: parsePath(path)!.ext === 'fountain' && scenePage(meta) !== 'note' ? scriptSceneTitle(body, meta.title) : meta.title,
        synopsis: meta.synopsis,
        status: meta.status,
        pov: meta.pov,
        words: countWords(body),
        labels: meta.labels ?? [],
        done: meta.done === true,
        page: scenePage(meta),
        ext: parsePath(path)!.ext,
      };
      await this.db.sceneIndex.put(entry);
    }
  }
}
