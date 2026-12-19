import type { ProjectStore, SyncFile } from '../store/projectStore';
import { PicturePass, type PictureFailure, type PictureRetries, type PictureSyncResult } from './syncPictures';
import {
  AuthRequiredError,
  ConflictError,
  FileMissingError,
  OfflineError,
  RemoteGoneError,
  type ProjectRef,
  type RemoteFile,
  type StorageProvider,
} from '../storage/types';
import { InvalidProjectError, UnsupportedVersionError, parseManifest, splitCellKey } from '../project/manifest';
import { hasFrontMatter } from '../project/sceneFile';
import {
  cardIdOf,
  cardPlacingPath,
  hasBookExtension,
  inNoteFolder,
  inWorldFolder,
  isCardTextPath,
  isWorldRecordPath,
  inPlotFolder,
  isPlotRecordPath,
  inShareFolder,
  isManuscriptPath,
  isPicturePath,
  isSharePath,
  isStatsPath,
  isTrashPath,
  noteIdOf,
  parsePath,
  picturePath,
  pictureTrashPath,
  scenePaths,
  STATS_FOLDER,
  syncedFileKind,
  trashPathFor,
  trashPaths,
} from '../project/paths';
import type { Manifest } from '../project/types';
import { mergeSceneMarks } from './mergeScene';
import { mergeManifest, TRASHED_NOTE } from './mergeManifest';
import { deviceOfStatsPath, MAX_STATS_CHARS, mergeSameDevice, parseStats, serializeStats, type StatsFile } from '../goals/stats';
import { mergeShareRecord } from './mergeShare';
import { parseShareFile, serializeShareRecord } from '../share/shareRecord';
import { deletedForGood, isForGood, wordsSum, type ForGood } from '../notes/fold';
import { parseNoteFile } from '../notes/noteFile';
import type { NoteEvent } from '../notes/types';
import { mergeWorldRecord } from './mergeWorld';
import { parseWorldRecord, serializeWorldRecord } from '../world/records';
import { mergePlotRecord } from './mergePlot';
import { MAX_PLOT_RECORD_CHARS, parsePlotRecord, serializePlotRecord } from '../plot/records';

export interface SyncResult {
  /** Remote writes and removes made by this pass. */
  pushed: number;
  /** Remote changes applied locally: pulled files and remote deletions. */
  pulled: number;
  /** Conflicts recorded or updated in this pass (files other than project.json). */
  conflicts: number;
  /** Sentences from a project.json merge, for the writer. */
  clashes: string[];
  outcome: 'ok' | 'offline' | 'auth' | 'gone';
  /**
   * The remote project.json was refused: a newer format or unreadable (nothing was pulled, local
   * edits were still pushed), or another book's (nothing was pulled or pushed).
   */
  problem?: 'remote-format' | 'remote-corrupt';
  /**
   * Pictures the picture phase could not push or pull, each with its reason (step 7). A picture's
   * failure is its own: it never changes `outcome` and never undoes the text pass. Absent when none.
   */
  pictureFailures?: PictureFailure[];
}

/** The text pass of a sync pass, and the picture phase that follows it. */
export interface TextPass {
  result: SyncResult;
  /**
   * Runs the picture phase of this pass: null when the text pass did not end well (offline, a
   * sign-in needed, the folder gone, a project.json this device refuses). It never throws: what
   * goes wrong is in its result. `aborted` is asked before each picture; true ends the phase.
   * `retries` is the session's memory of pictures that failed (review I2).
   */
  pictures: ((options?: { aborted?: () => boolean; retries?: PictureRetries }) => Promise<PictureSyncResult>) | null;
}

/** The remote book is already on this device (under the same project id). */
export class AlreadyHereError extends Error {
  constructor(readonly projectId: string) {
    super('This book is already on this device');
    this.name = 'AlreadyHereError';
  }
}

interface Got {
  text: string;
  revision: string;
}

const MANIFEST = 'project.json';
/** The id of a scene file (manuscript/<id>.md or .fountain), else null. */
const sceneIdOf = (path: string): string | null => {
  const p = parsePath(path);
  return p?.area === 'manuscript' ? p.id : null;
};
/**
 * The trash copy a file goes to when trashed (a scene or a story bible entry; same id and
 * extension), or null. The one rule for both places that tie a deletion to its trash copy.
 */
const trashCopyOf = (path: string): string | null => {
  const p = parsePath(path);
  return p && p.area !== 'trash' ? trashPathFor(path) : null;
};
/**
 * A text file in the trash. Picture files live in trash/ too (trash/<id>.<jpg|png>): the text pass
 * never orders, reads or keeps one as a trash copy (step 7, preflight F19).
 */
const isTextTrash = (path: string): boolean => isTrashPath(path) && !isPicturePath(path);
/** A listed file the text pass handles: project.json and the book's text files, never a picture. */
const isTextFile = (f: { path: string }): boolean => syncedFileKind(f.path) === 'text';
/** Empty or whitespace: a cut-off write holds no text, so it never replaces any. */
const isBlank = (text: string) => text.trim() === '';
/** Anything under stats/: a device's word record (isStatsPath), or a file that is not the app's and is never touched. */
const inStatsFolder = (path: string): boolean => path.startsWith(`${STATS_FOLDER}/`);

/**
 * A word record's text as this version reads it (step 10, preflight F12): the record, when it
 * parses and names the device its path does; 'newer' for a record in a later format, which this
 * version must never write over; null for anything else (cut off, or not the app's).
 */
function readRecord(path: string, text: string): StatsFile | 'newer' | null {
  // Too large to be a record: not parsed twice to ask its format.
  if (text.length > MAX_STATS_CHARS) return null;
  try {
    const file = parseStats(text);
    return file.device === deviceOfStatsPath(path) ? file : null;
  } catch {
    try {
      const raw = JSON.parse(text) as unknown;
      const version = typeof raw === 'object' && raw !== null ? (raw as { formatVersion?: unknown }).formatVersion : undefined;
      return typeof version === 'number' && version > 1 ? 'newer' : null;
    } catch {
      return null;
    }
  }
}

/** What every marker of a note deleted for good holds in its file (section E): looked for before anything is parsed. */
const FOR_GOOD_KEY = 'forGood';
/** The `note:` line of a note event file as the app writes it; a file written otherwise is parsed to know. */
const NOTE_LINE = /^note: ([a-z0-9]+)$/m;

/**
 * What the markers among a device's note files say (step 11, preflight section E), or null when
 * no file holds one, which costs one text search per note file and no parsing. With a marker,
 * only the markers and the files of the notes they delete are parsed.
 */
function noteDeletions(files: Iterable<{ path: string; text: string }>): ForGood | null {
  const notes = [...files].filter((f) => noteIdOf(f.path) !== null);
  const markers = notes.flatMap((f) => (f.text.includes(FOR_GOOD_KEY) ? (parseNoteFile(f.path, f.text) ?? []) : [])).filter(isForGood);
  if (!markers.length) return null;
  const deleted = new Set(markers.map((m) => m.note));
  const held = new Set(markers.map((m) => m.id));
  const events: NoteEvent[] = [...markers];
  for (const f of notes) {
    if (held.has(noteIdOf(f.path)!)) continue;
    // The front matter alone: words of the writer's that look like the line are not it.
    const end = f.text.indexOf('\n---', 3);
    const said = NOTE_LINE.exec(end < 0 ? f.text : f.text.slice(0, end))?.[1];
    if (said !== undefined && !deleted.has(said)) continue;
    const e = parseNoteFile(f.path, f.text);
    if (e && deleted.has(e.note)) events.push(e);
  }
  return deletedForGood(events);
}

/** Errors that end a pass; the files already handled stay handled. */
function outcomeOf(e: unknown): SyncResult['outcome'] | null {
  if (e instanceof OfflineError) return 'offline';
  if (e instanceof AuthRequiredError) return 'auth';
  if (e instanceof RemoteGoneError) return 'gone';
  return null;
}

/**
 * Why a remote manifest is refused, or null if it is readable and belongs to this book.
 * Other errors propagate.
 */
function manifestProblem(text: string, projectId: string): SyncResult['problem'] | null {
  try {
    return parseManifest(text).id === projectId ? null : 'remote-corrupt';
  } catch (e) {
    if (e instanceof UnsupportedVersionError) return 'remote-format';
    if (e instanceof InvalidProjectError) return 'remote-corrupt';
    throw e;
  }
}

/**
 * One reconciliation pass between the local copy of a linked book and its remote folder.
 * Paths are handled one at a time, start to finish: the world's records first, then trash/, then the other files,
 * then the remote removal of files deleted here, then project.json, so that neither a
 * manifest nor a deletion runs ahead of the files it depends on. No store transaction is
 * held across a provider call. Never overwrites or deletes text that exists on only one side.
 */
/**
 * The clash sentences a pass had collected before it ended with an error (see syncOnce); an empty
 * list for any other value.
 */
export function clashesOf(e: unknown): string[] {
  const carried = e instanceof Error ? (e as Error & { syncClashes?: unknown }).syncClashes : undefined;
  return Array.isArray(carried) ? carried.filter((c): c is string => typeof c === 'string') : [];
}

/**
 * One whole sync pass (step 7, preflight F4): the text pass, on text files and project.json, as
 * it always was; then the picture phase. A picture that fails is named in `pictureFailures` and
 * the phase goes on; the text pass's outcome stands. When the picture phase changed the picture
 * list, project.json is synced once more. An error that ends the text pass is thrown on, carrying
 * the clash sentences already found (a merge saved before its push failed): read them with clashesOf.
 * With `deferPictures` the pass returns after its text pass and hands the picture phase over, to
 * be run apart (the scheduler does, so that a slow picture never holds up the next text pass);
 * nothing is handed over when the text pass did not end well.
 */
export async function syncOnce(
  store: ProjectStore,
  provider: StorageProvider,
  projectId: string,
  options: { deferPictures?: (pictures: NonNullable<TextPass['pictures']>) => void; pictureRetries?: PictureRetries } = {},
): Promise<SyncResult> {
  const { result, pictures } = await syncText(store, provider, projectId);
  if (!pictures) return result;
  if (options.deferPictures) {
    options.deferPictures(pictures);
    return result;
  }
  const done = await pictures({ retries: options.pictureRetries });
  result.pushed += done.pushed;
  result.pulled += done.pulled;
  for (const sentence of done.sentences) if (!result.clashes.includes(sentence)) result.clashes.push(sentence);
  if (done.failures.length) result.pictureFailures = done.failures;
  if (!done.manifestChanged) return result;
  let again: SyncResult;
  try {
    ({ result: again } = await syncText(store, provider, projectId));
  } catch (e) {
    if (result.clashes.length && e instanceof Error) Object.assign(e, { syncClashes: [...new Set([...result.clashes, ...clashesOf(e)])] });
    throw e;
  }
  return {
    ...result,
    pushed: result.pushed + again.pushed,
    pulled: result.pulled + again.pulled,
    conflicts: result.conflicts + again.conflicts,
    clashes: [...new Set([...result.clashes, ...again.clashes])],
    outcome: again.outcome,
    ...(again.problem ? { problem: again.problem } : {}),
  };
}

/**
 * The text pass alone: text files and project.json, never a picture's bytes. Throws as syncOnce
 * does. `pictures` runs the picture phase against the listing this pass took.
 */
export async function syncText(store: ProjectStore, provider: StorageProvider, projectId: string): Promise<TextPass> {
  const binding = await store.getBinding(projectId);
  if (!binding) throw new Error(`Book ${projectId} is not linked to a storage`);
  const ref = binding.ref as ProjectRef;
  const pass = new Pass(store, provider, projectId, ref);
  try {
    await pass.run();
  } catch (e) {
    const outcome = outcomeOf(e);
    if (!outcome) {
      if (pass.result.clashes.length && e instanceof Error)
        Object.assign(e, { syncClashes: [...new Set([...clashesOf(e), ...pass.result.clashes])] });
      throw e;
    }
    pass.result.outcome = outcome;
  }
  const { result } = pass;
  const listing = pass.pictureListing;
  const pictures =
    result.outcome === 'ok' && !result.problem && listing
      ? (options?: { aborted?: () => boolean; retries?: PictureRetries }) =>
          new PicturePass(store, provider, projectId, ref, listing, options?.aborted, options?.retries ?? null, pass.listingShowsBook).run()
      : null;
  return { result, pictures };
}

/**
 * Binds the book to a remote folder and pushes every file. The folder is created, unless one
 * already holds this book (for example made by an earlier attempt whose response was lost).
 * Throws if the book is already linked. Returns the folder and the first text pass's result (which
 * says whether all the text was pushed). The book's pictures follow in the picture phase of the
 * passes after (step 7, preflight F25): the link never waits for them.
 */
export async function linkProject(
  store: ProjectStore,
  provider: StorageProvider,
  projectId: string,
): Promise<{ ref: ProjectRef; result: SyncResult }> {
  if (await store.getBinding(projectId)) throw new Error(`Book ${projectId} is already linked to a storage`);
  const manifest = await store.loadManifest(projectId);
  const ref = (await findFolderOf(provider, manifest)) ?? (await provider.createProject(manifest.title, { bookId: manifest.id }));
  // Revisions from an earlier link mean nothing to this folder; every file is new to it.
  await store.resetSyncState(projectId);
  await store.setBinding(projectId, provider.id, ref);
  const { result } = await syncText(store, provider, projectId);
  return { ref, result };
}

/**
 * The remote folder whose project.json carries the book's id. Folders with the book's title are
 * read first, so the usual case costs one read; the others follow only when none of those is the
 * book's, because a folder keeps the name the book had when it was linked (a book renamed since,
 * or a title the storage could not use as a name). The title alone never decides: a different book
 * with the same title has another id.
 *
 * The others are other books' folders nearly always, and a new book reads them all. So one of them
 * that cannot be read, for whatever reason, is only "not this book": it must not stop the link.
 * Not signed in and offline are about the whole storage and still stop it.
 */
async function findFolderOf(provider: StorageProvider, manifest: Manifest): Promise<ProjectRef | null> {
  const refs = await provider.listProjects();
  const holdsBook = async (ref: ProjectRef, named: boolean): Promise<boolean> => {
    try {
      return parseManifest((await provider.read(ref, MANIFEST)).text).id === manifest.id;
    } catch (e) {
      if (e instanceof FileMissingError || e instanceof RemoteGoneError || e instanceof InvalidProjectError || e instanceof UnsupportedVersionError) return false;
      if (named || e instanceof AuthRequiredError || e instanceof OfflineError) throw e;
      console.error(e); // another book's folder that cannot be read
      return false;
    }
  };
  const titled = (ref: ProjectRef) => ref.title === manifest.title;
  for (const ref of refs.filter(titled)) if (await holdsBook(ref, true)) return ref;
  for (const ref of refs.filter((r) => !titled(r))) if (await holdsBook(ref, false)) return ref;
  return null;
}

/**
 * Downloads a remote book into a new local project under the manifest's own id, every text
 * file clean at its remote revision, and binds it. Throws AlreadyHereError if that
 * project exists locally. Binder entries whose file is not in the folder are dropped (a
 * local edit, pushed by the first pass). A failed download leaves nothing behind.
 * Text only (step 7, preflight F25): the book opens without waiting for its pictures, which
 * arrive in the picture phase of the passes that follow.
 */
export async function openRemoteProject(store: ProjectStore, provider: StorageProvider, ref: ProjectRef): Promise<string> {
  // The manifest first: files pushed before it was written are then in the listing.
  const head = await provider.read(ref, MANIFEST);
  const { id } = parseManifest(head.text);
  if ((await store.listProjects()).some((p) => p.id === id)) throw new AlreadyHereError(id);
  const listed = (await provider.list(ref)).filter(isTextFile);
  const listedPaths = new Set(listed.map((f) => f.path));
  // Picture rows and removals left under this id (a book deleted in a tab on a version before
  // pictures) are not this download's: without this the picture phase would push or remove by them.
  // The text never waits on the picture database (final review I5): should it be out of reach, the
  // book opens all the same and its pictures are left to a later pass.
  try {
    await store.clearPictures(id);
  } catch (e) {
    console.error(e);
  }
  // Earlier versions left under this id (a book deleted while the history database was out of
  // reach) are not this download's either. The text does not wait on that database.
  try {
    await store.history.deleteBook(id);
  } catch (e) {
    console.error(e);
  }
  try {
    for (const { path } of listed.filter((f) => f.path !== MANIFEST).sort(byPath)) {
      try {
        const got: Got = await provider.read(ref, path);
        await store.applyPull(id, path, got.text, got.revision, null);
      } catch (e) {
        if (e instanceof FileMissingError) continue; // left to the first pass
        // A word record is not the book (step 10), nor is a share record (step 11): one that
        // cannot be read or stored never stops the book from opening. It is left to the first pass too.
        // Nor is a world record (Rule the World), nor a record of the storyline board: the book
        // opens, and the first pass fetches it.
        if (!isStatsPath(path) && !isSharePath(path) && !isWorldRecordPath(path) && !isPlotRecordPath(path)) throw e;
        console.error(e);
      }
    }
    await store.applyPull(id, MANIFEST, head.text, head.revision, null);
    await store.reconcileBinder(id, { add: () => false, prune: (sceneId) => !scenePaths(sceneId).some((p) => listedPaths.has(p)) });
    await store.setBinding(id, provider.id, ref);
  } catch (e) {
    await store.deleteProject(id);
    throw e;
  }
  return id;
}

/**
 * Whether `remote` lacks the label list, the beats or the picture list that `local` has. This
 * version never removes any of these keys once written (clearing every beat leaves an empty map,
 * removing every picture an empty list); an older version of the app drops them when it merges
 * project.json (it does not know them), and the chapter marks and the cover with them.
 */
function droppedByOlderVersion(local: string, remote: string): boolean {
  try {
    const [l, r] = [parseManifest(local), parseManifest(remote)];
    return (
      (l.labels !== undefined && r.labels === undefined) ||
      (l.beats !== undefined && r.beats === undefined) ||
      (l.pictures !== undefined && r.pictures === undefined)
    );
  } catch {
    return false;
  }
}

/** A readable manifest of another book. */
function isForeignManifest(text: string, projectId: string): boolean {
  try {
    return parseManifest(text).id !== projectId;
  } catch {
    return false;
  }
}

/**
 * `remote` as merged with `local`: a remote project.json with no picture list, where this device
 * has one, was written by a version that does not know pictures. It said nothing about them, so it
 * counts as holding the list and the cover both sides started from (with no such start, this device's).
 */
function withPicturesKept(base: Manifest | null, local: Manifest, remote: Manifest): Manifest {
  if (local.pictures === undefined || remote.pictures !== undefined) return remote;
  const from = base && base.pictures !== undefined ? base : local;
  const out: Manifest = { ...remote, pictures: from.pictures };
  if (from.cover !== undefined) out.cover = from.cover;
  return out;
}

const byPath = (a: { path: string }, b: { path: string }) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);

class Pass {
  readonly result: SyncResult = { pushed: 0, pulled: 0, conflicts: 0, clashes: [], outcome: 'ok' };
  /** The remote folder as this pass knows it: the listing, updated by every write, remove and read. */
  private remote = new Map<string, RemoteFile>();
  /** Local paths in the snapshot. */
  private localPaths = new Set<string>();
  /** Paths in the listing, as listed. */
  private listed = new Set<string>();
  /** The project.json revision in the listing. */
  private listedManifestRev: string | null = null;
  /** The remote project.json revision the local manifest is now based on; undefined if not settled this pass. */
  private manifestBase: string | null | undefined = undefined;
  /** A remote project.json already read (and validated) this pass. */
  private prefetched: Got | null = null;
  /** Set when the remote manifest is refused: only local changes are pushed, nothing is pulled. */
  private pushOnly = false;
  /** Scenes that arrived new from remote in this pass: their manifest may still be on its way. */
  private arrived = new Set<string>();
  /** Paths whose local and remote copies agree after this pass's handling. */
  private inStep = new Set<string>();
  /** Remote removals of files deleted here, run after every push. */
  private removals: { path: string; revision: string }[] = [];
  /** Each conflict already recorded and still open. */
  private openConflicts = new Map<string, { remoteRev: string; remoteText: string }>();
  /** Text of each local trash copy, as of the snapshot or as pulled in this pass. */
  private trashText = new Map<string, string>();
  /** Paths whose remote copy turned out to hold this device's text, written there by another device. */
  private adoptedByOthers = new Set<string>();
  /** Trash copies pulled from remote in this pass. */
  private trashPulled = new Set<string>();
  /** When each local trash copy was last written or pulled on this device (FileRow.at), where known. */
  private trashAt = new Map<string, number>();
  /**
   * Whether the listing shows this book's own, readable project.json: what tells a folder where a
   * trash file was removed from one that was emptied or is not (yet) this book's (D6, F5).
   */
  private manifestListed = false;
  /** For the picture phase's own D6: whether this pass's listing showed this book's project.json. */
  get listingShowsBook(): boolean {
    return this.manifestListed;
  }
  /** The picture files in the listing, for the picture phase; null until the folder was listed. */
  pictureListing: RemoteFile[] | null = null;

  constructor(
    private readonly store: ProjectStore,
    private readonly provider: StorageProvider,
    private readonly projectId: string,
    private readonly ref: ProjectRef,
  ) {}

  async run(): Promise<void> {
    // Text files only: a picture file is never read as text, ordered as a trash copy or pulled here.
    const all = await this.provider.list(this.ref);
    this.pictureListing = all.filter((f) => syncedFileKind(f.path) === 'picture');
    const listed = all.filter(isTextFile);
    for (const f of listed) {
      this.remote.set(f.path, f);
      this.listed.add(f.path);
    }
    this.listedManifestRev = this.remote.get(MANIFEST)?.revision ?? null;
    const snap = await this.store.syncSnapshot(this.projectId);
    for (const c of await this.store.listConflicts(this.projectId)) this.openConflicts.set(c.path, c);

    // Refuse a remote manifest this device cannot read before pulling any file of the book.
    // An empty one is a cut-off write: the local manifest is pushed over it like any empty file.
    const localManifest = snap.files.find((f) => f.path === MANIFEST);
    // The project.json this device last pushed or pulled is this book's.
    this.manifestListed = this.listedManifestRev !== null && this.listedManifestRev === localManifest?.remoteRev;
    if (this.listedManifestRev !== null && this.listedManifestRev !== localManifest?.remoteRev) {
      const got = await this.read(MANIFEST);
      const problem = got && !isBlank(got.text) && manifestProblem(got.text, this.projectId);
      if (problem) {
        this.result.problem = problem;
        // Another book's folder: this book's files do not belong there either.
        if (got && isForeignManifest(got.text, this.projectId)) return;
        this.pushOnly = true;
      } else {
        this.prefetched = got;
        this.manifestListed = got !== null && !isBlank(got.text);
      }
    }

    const files = new Map(snap.files.map((f) => [f.path, f]));
    for (const [path, f] of files) {
      this.localPaths.add(path);
      if (isTextTrash(path)) {
        this.trashText.set(path, f.text);
        if (f.at !== undefined) this.trashAt.set(path, f.at);
      }
    }
    const tombstones = new Map(snap.tombstones.map((t) => [t.path, t.remoteRev]));
    const every = [...new Set([...files.keys(), ...this.remote.keys(), ...tombstones.keys()])].filter((p) => p !== MANIFEST && !isPicturePath(p)).sort();
    // The word records (step 10) and the share records (step 11) come last and apart, after the
    // book's text; nothing else under stats/ or shares/ is touched.
    const records = every.filter((p) => isStatsPath(p) || isSharePath(p));
    // The world's records (Rule the World) come first and apart, before the book's text: a device
    // must hold a card's `bin: gone` before the text pass meets the card's missing text file, or it
    // would push the text back. A card's text is text. Nothing else under world/ is touched.
    const world = every.filter(isWorldRecordPath);
    // The storyline board's records (Plotris storylines) come with the world's, for the same reason
    // of order: before the text. Nothing else under plot/ is touched.
    const plot = every.filter(isPlotRecordPath);
    const paths = every.filter((p) => !inStatsFolder(p) && !inShareFolder(p) && (!inWorldFolder(p) || isCardTextPath(p)) && !inPlotFolder(p));
    // The notes come after the rest of the text, as their folder's name always put them: they have rules of their own (syncNotes).
    const text = paths.filter((p) => !inNoteFolder(p));
    const ordered = [...text.filter((p) => isTextTrash(p)), ...text.filter((p) => !isTextTrash(p))];
    await this.syncWorldRecords(world);
    await this.syncPlotRecords(plot);
    for (const path of ordered) await this.handle(path, files.get(path), tombstones.get(path), this.remote.get(path));
    await this.syncNotes(paths.filter(inNoteFolder), files, tombstones);
    for (const { path, revision } of this.removals) await this.removeRemote(path, revision);

    if (!this.pushOnly) {
      // project.json last, from a fresh snapshot: the pass may have changed it (a scene pulled back).
      const fresh = await this.store.syncSnapshot(this.projectId);
      const tomb = fresh.tombstones.find((t) => t.path === MANIFEST)?.remoteRev;
      await this.handle(MANIFEST, fresh.files.find((f) => f.path === MANIFEST), tomb, this.remote.get(MANIFEST));
      await this.mendBinder();
    }
    await this.retireConflicts();
    await this.syncRecords(records);
  }

  /**
   * Everything under notes/ (step 5b; step 11, preflight section E). A note file is carried like
   * any text file, with one difference: a note deleted for good. Its marker (a trash event with
   * `forGood` and `gone`) names the event files that went with it, and no device on this build
   * may push one of them back. So:
   * - note files new in the storage are pulled first, so a marker and the files it names that
   *   arrive in one pass are seen together; a file a marker already names is not pulled;
   * - then, when this device holds a marker, every file a marker names, and every leftover of a
   *   deleted note (an unnamed event without words, deletedForGood), is removed here and from the
   *   storage (removeNamed) instead of being pushed or pulled;
   * - every other note file is handled as it always was. An unnamed event with words is never
   *   removed: the fold shows it as a loose note.
   * A book with no marker costs one text search per note file and is handled exactly as before.
   */
  private async syncNotes(paths: string[], files: Map<string, SyncFile>, tombstones: Map<string, string>): Promise<void> {
    if (!paths.length) return;
    let gone = noteDeletions(files.values());
    const arrived = new Set<string>();
    let marked = gone !== null;
    for (const path of paths) {
      if (files.has(path) || tombstones.has(path) || !this.remote.has(path)) continue;
      const id = noteIdOf(path);
      // Named by a marker this device holds: not pulled; removed below.
      if (id !== null && gone?.named.has(id)) continue;
      arrived.add(path);
      if (this.pushOnly) continue;
      const got = await this.read(path);
      if (!got || isBlank(got.text)) continue; // an empty leftover holds no text: nothing to pull
      if (!(await this.store.applyPull(this.projectId, path, got.text, got.revision, null))) continue;
      this.pulled(path, got.text);
      if (id !== null && got.text.includes(FOR_GOOD_KEY)) {
        // Perhaps a marker: what it names among the files still to come is not pulled.
        marked = true;
        gone = noteDeletions(await this.store.listNoteFiles(this.projectId));
      }
    }
    if (!marked) {
      for (const path of paths) if (!arrived.has(path)) await this.handle(path, files.get(path), tombstones.get(path), this.remote.get(path));
      return;
    }
    // A fresh look at the notes alone: files were pulled, and the writer may have added one.
    const fresh = await this.store.notesSnapshot(this.projectId);
    const rows = new Map(fresh.files.map((f) => [f.path, f]));
    const tombs = new Map(fresh.tombstones.map((t) => [t.path, t.remoteRev]));
    gone = noteDeletions(rows.values());
    const all = [...new Set([...paths, ...rows.keys(), ...tombs.keys()])].sort();
    const idOf = (path: string) => noteIdOf(path) ?? '';
    // The named files first: a restore that no marker names (a leftover) is what tells this device
    // to keep the words of the files it holds, so it must not go before every one of them was looked at.
    const named = gone ? all.filter((path) => gone!.named.has(idOf(path))) : [];
    for (const path of named) await this.removeNamed(path, rows.get(path), tombs.get(path), this.remote.get(path), gone!);
    for (const path of all) {
      const id = idOf(path);
      if (gone?.named.has(id)) continue;
      if (gone?.leftovers.has(id)) await this.removeNamed(path, rows.get(path), tombs.get(path), this.remote.get(path), gone);
      else if (!arrived.has(path)) await this.handle(path, rows.get(path), tombs.get(path), this.remote.get(path));
    }
  }

  /**
   * One note file that a marker names, or a leftover of a note deleted for good (section E, the
   * five rules): it is removed from this device and from the storage, never pushed and never
   * pulled.
   * - here, absent from the storage: removed here;
   * - here, and in the storage: removed here, and from the storage by a tombstone at the
   *   storage's revision (another device has not finished, or an older build pushed it back);
   * - not here, in the storage: not pulled; removed from the storage;
   * - removed here already (a tombstone) while the storage holds another revision: removed at
   *   that revision.
   * The writer's words are never lost for it (rule 4; fix round 1, review I1, I2, M1):
   * - Other words. A marker gives, with each id, a sum of the words the deleting device saw
   *   (wordsSum). Text at the path, here or in the storage, whose words have another sum (a hand
   *   edit that kept the front matter), or that does not read as the named event at all (a
   *   duplicate in Google Drive, a hand edit), is first kept as a loose note (keepAsLooseNote,
   *   step 5b F5). The same when the storage's words differ from this device's, whatever the
   *   marker says. What remains: a marker without sums (hand-made) on a device that holds only a
   *   tombstone cannot tell an edit that kept the front matter from the event itself.
   * - Another note's file. What reads as an event of a note the marker is not about, or as a
   *   marker, is not removed at all: it is carried like any note file.
   * - A restore the marker did not name (ForGood.restored): the note was restored somewhere the
   *   deleting device had not seen. A device that holds a named file of such a note keeps its
   *   words as a loose note before the file goes, so they reach every device.
   * With the storage's project.json refused, nothing is read from it: what cannot be settled
   * without a read waits for a later pass.
   */
  private async removeNamed(path: string, local: SyncFile | undefined, tomb: string | undefined, remote: RemoteFile | undefined, gone: ForGood): Promise<void> {
    const about = (e: NoteEvent): boolean => gone.named.get(e.id)?.has(e.note) === true;
    /** `e` is no file of a deleted note: a marker, or an event of another note than the markers that name the id are about. */
    const anothers = (e: NoteEvent | null): boolean => e !== null && (isForGood(e) || (!about(e) && !(gone.leftovers.has(e.id) && gone.notes.has(e.note))));
    /** Whether `text` is the event a marker names, with the words the marker saw, or the leftover: then nothing of it is kept. */
    const named = (text: string): boolean => {
      const e = parseNoteFile(path, text);
      if (!e || isForGood(e)) return false;
      if (about(e)) {
        const sums = gone.sums.get(e.id);
        return !sums || sums.has(null) || sums.has(wordsSum(e.text));
      }
      return gone.leftovers.has(e.id) && isBlank(e.text);
    };
    /** A file this device holds of a note that was restored where the deleting device did not see it: its words stay. */
    const restored = (text: string): boolean => {
      const e = parseNoteFile(path, text);
      return e !== null && about(e) && (e.kind === 'note' || e.kind === 'reply' || e.kind === 'edit') && [...gone.named.get(e.id)!].some((note) => gone.restored.has(note));
    };
    const keep = async (text: string, force = false): Promise<void> => {
      if (!isBlank(text) && (force || !named(text))) await this.store.keepAsLooseNote(this.projectId, text, path);
    };
    const words = (text: string): string | null => parseNoteFile(path, text)?.text ?? null;
    if (local) {
      // Not a file of the deleted note after all (the id is also another note's): carried like any note file.
      if (anothers(parseNoteFile(path, local.text))) return this.handle(path, local, tomb, remote);
      let revision: string | null = null;
      if (remote) {
        if (remote.revision === (local.remoteRev ?? tomb ?? null)) revision = remote.revision;
        else if (this.pushOnly) {
          // The storage's copy cannot be read now: this device's words are kept if they must be, and the rest waits.
          if (restored(local.text)) await keep(local.text, true);
          return;
        } else {
          // Not the copy this device last saw: what it holds is looked at before it goes.
          const got = await this.read(path);
          if (got) {
            // Another note's event, or a marker, at this path in the storage: left there, and pulled once this device's file is gone.
            if (!anothers(parseNoteFile(path, got.text))) {
              if (got.text !== local.text) await keep(got.text, words(got.text) !== words(local.text));
              revision = got.revision;
            }
          }
        }
      }
      await keep(local.text, restored(local.text));
      if (!(await this.store.applyNoteGone(this.projectId, path, local.localRev, revision))) return; // changed meanwhile: the next pass looks again
      this.result.pulled++;
      this.localPaths.delete(path);
      if (revision !== null) this.removals.push({ path, revision });
      return;
    }
    if (!remote) {
      if (tomb !== undefined) await this.store.clearTombstone(this.projectId, path);
      return;
    }
    if (tomb !== undefined && remote.revision === tomb) {
      this.removals.push({ path, revision: tomb });
      return;
    }
    if (this.pushOnly) return;
    const got = await this.read(path);
    if (!got) {
      if (tomb !== undefined) await this.store.clearTombstone(this.projectId, path);
      return;
    }
    if (anothers(parseNoteFile(path, got.text))) {
      // A marker is never removed, whatever names it, nor a file of another note: it is pulled like any note file.
      if (tomb !== undefined) await this.store.clearTombstone(this.projectId, path);
      if (await this.store.applyPull(this.projectId, path, got.text, got.revision, null)) this.pulled(path, got.text);
      return;
    }
    await keep(got.text);
    // Noted first, so a pass cut off here still removes it next time without reading it again.
    if (!(await this.store.applyNoteGone(this.projectId, path, 0, got.revision))) return;
    this.removals.push({ path, revision: got.revision });
  }

  /**
   * The word records (step 10, preflight F10–F12) and the share records (step 11, preflight F14),
   * once the book's text, its removals and project.json are done. A record is counts, or the note
   * of a shared copy, not the writer's text, so nothing here may fail the pass: whatever goes wrong
   * with one is logged and the next record is tried (the next pass tries again); when the storage
   * itself is out of reach the rest are left to the next pass. The pass's outcome is the text's.
   * A book with no record costs nothing: no snapshot, no call. What is logged is the error alone,
   * never a record's text (a share record holds a link).
   */
  private async syncRecords(paths: string[]): Promise<void> {
    if (!paths.length) return;
    try {
      // A fresh look at the records alone: words may have been counted while the text was synced.
      const snap = await this.store.recordsSnapshot(this.projectId);
      const files = new Map(snap.files.map((f) => [f.path, f]));
      const tombstones = new Set(snap.tombstones.map((t) => t.path));
      for (const path of paths) {
        try {
          // The app never deletes a record: a removal noted for one is dropped.
          if (tombstones.has(path)) await this.store.clearTombstone(this.projectId, path);
          if (isSharePath(path)) await this.handleShare(path, files.get(path), this.remote.get(path));
          else await this.handleRecord(path, files.get(path), this.remote.get(path));
        } catch (e) {
          console.error(e);
          if (outcomeOf(e)) return;
        }
      }
    } catch (e) {
      console.error(e);
    }
  }

  /**
   * One word record. It is carried like a text file (pulled when new or changed in the storage,
   * pushed when changed here, put back when the storage lost it), with three differences. It is
   * never a conflict: when the storage's copy is not the one this device last saw and both copies
   * can be read, each day keeps the larger of each counter (mergeSameDevice), so no counter ever
   * goes down on either side; the result is saved (saveMergedStats) and, unless it is the
   * storage's own text, pushed over it. A copy in the storage that cannot be read is written over
   * with a readable one, as a blank file is; one in a newer format is left alone. A copy here that
   * cannot be read, with changes not yet pushed, is left alone on both sides and nothing is
   * recorded (the Wordict page tells the writer). Nothing of a record is kept in History.
   */
  private async handleRecord(path: string, local: SyncFile | undefined, remote: RemoteFile | undefined): Promise<void> {
    if (!local) {
      if (!remote || this.pushOnly) return;
      const got = await this.read(path);
      if (!got || isBlank(got.text)) return;
      if (await this.store.applyPull(this.projectId, path, got.text, got.revision, null)) this.pulled(path);
      return;
    }
    if (!remote) {
      // The storage has none. A copy here that cannot be read stays here: other devices would
      // only pull it and list it as unreadable (T2 review M5). One in a newer format is put back.
      if (readRecord(path, local.text) === null) return;
      return this.push(path, local, null);
    }
    if (remote.revision === local.remoteRev) {
      if (local.dirty) await this.push(path, local, local.remoteRev);
      else this.settled(path, remote.revision);
      return;
    }
    if (this.pushOnly) return;
    const got = await this.read(path);
    if (!got) {
      if (readRecord(path, local.text) === null) return;
      return this.push(path, local, null);
    }
    if (got.revision === local.remoteRev) {
      // The listing was late: the file is still the one this device last saw.
      if (local.dirty) await this.push(path, local, local.remoteRev);
      else this.settled(path, got.revision);
      return;
    }
    const mine = readRecord(path, local.text);
    if (mine === null || mine === 'newer') {
      // Not readable here. A clean copy is only what the storage had: take what it has now.
      if (!local.dirty && (await this.store.applyPull(this.projectId, path, got.text, got.revision, local.localRev))) this.pulled(path);
      return;
    }
    const theirs = got.text === local.text ? mine : readRecord(path, got.text);
    // Left alone, and nothing is settled: the revisions never agree, so every later pass reads
    // this one record from the storage again (one request a pass) until this version is updated.
    if (theirs === 'newer') return;
    if (theirs === null) return this.push(path, local, got.revision);
    const merged = mergeSameDevice(theirs, mine);
    const same = serializeStats(merged) === serializeStats(theirs);
    const text = same ? got.text : serializeStats(merged);
    if (!(await this.store.saveMergedStats(this.projectId, path, text, local.localRev, { text: got.text, remoteRev: got.revision }))) return; // counted meanwhile: the next pass looks again
    if (same) {
      if (got.text === local.text) this.settled(path, got.revision);
      else this.pulled(path);
      return;
    }
    const saved = (await this.store.recordsSnapshot(this.projectId)).files.find((f) => f.path === path);
    if (saved) await this.push(path, saved, got.revision);
  }

  /**
   * One share record (step 11, preflight F4, F14). It is carried like a text file (pulled when new
   * or changed in the storage, pushed when changed here), with these differences. It is never a
   * conflict and nothing of it is kept in History. It is never deleted: a record the storage lacks
   * is put back, whatever else is in the listing. When the storage's copy is not the one this
   * device last saw, the two are read by parseShareFile, the records' only reader:
   * - both read: they are merged by rule (mergeShareRecord), also when this device's copy has no
   *   change of its own, so an older copy put back in the storage never takes a record back in
   *   time; the result is saved (saveMergedShare) and, unless it is the storage's own text (as it
   *   is whenever the storage's copy is simply the newer one), pushed over it;
   * - only this device's reads (the storage's is cut off, blank or not a record): this device's is
   *   written over it, changed here or not, so a readable record is never replaced by an unreadable one;
   * - only the storage's reads: it is taken;
   * - neither reads: a copy with no change of its own takes the storage's as it is; one changed
   *   here is left alone on both sides, and nothing is recorded or pushed.
   */
  private async handleShare(path: string, local: SyncFile | undefined, remote: RemoteFile | undefined): Promise<void> {
    if (!local) {
      if (!remote || this.pushOnly) return;
      const got = await this.read(path);
      if (!got || isBlank(got.text)) return;
      if (await this.store.applyPull(this.projectId, path, got.text, got.revision, null)) this.pulled(path);
      return;
    }
    // The storage has none. A copy here that cannot be read stays here: other devices would only
    // pull a file that is no record to them either (T1 review M4).
    const putBack = async (): Promise<void> => {
      if (parseShareFile(path, local.text) !== null) await this.push(path, local, null);
    };
    if (!remote) return putBack();
    if (remote.revision === local.remoteRev) {
      if (local.dirty) await this.push(path, local, local.remoteRev);
      else this.settled(path, remote.revision);
      return;
    }
    if (this.pushOnly) return;
    const got = await this.read(path);
    if (!got) return putBack();
    if (got.revision === local.remoteRev) {
      // The listing was late: the file is still the one this device last saw.
      if (local.dirty) await this.push(path, local, local.remoteRev);
      else this.settled(path, got.revision);
      return;
    }
    if (got.text === local.text) {
      // The same record on both sides: a write whose answer was lost, or the other device's same change.
      await this.store.markPushed(this.projectId, path, local.localRev, got.revision, local.text);
      this.settled(path, got.revision);
      return;
    }
    const mine = parseShareFile(path, local.text);
    const theirs = parseShareFile(path, got.text);
    if (!theirs) {
      // Damaged there: put back. Too long for this version to read (another device's joins): left
      // alone, so no text there is written over; this copy waits.
      if (mine && got.text.length <= MAX_PLOT_RECORD_CHARS) return this.push(path, local, got.revision);
      if (!local.dirty && !isBlank(got.text) && (await this.store.applyPull(this.projectId, path, got.text, got.revision, local.localRev))) this.pulled(path);
      return;
    }
    const remoteCopy = { text: got.text, remoteRev: got.revision };
    if (!mine) {
      // Nothing readable here to merge in: the storage's record as it is (saveMergedShare writes
      // over a copy that cannot be read, which a pull would refuse while it waits to be pushed).
      if (await this.store.saveMergedShare(this.projectId, path, got.text, local.localRev, remoteCopy)) this.pulled(path);
      return;
    }
    // Keys this version does not know: this device's win only when it has a change of its own to
    // push. A copy with none takes the storage's, so a later build's change to such a key is never
    // written back over, pass after pass.
    const merged = serializeShareRecord(local.dirty ? mergeShareRecord(mine, theirs) : mergeShareRecord(theirs, mine));
    const same = merged === serializeShareRecord(theirs);
    const text = same ? got.text : merged;
    if (!(await this.store.saveMergedShare(this.projectId, path, text, local.localRev, remoteCopy))) return; // saved meanwhile: the next pass looks again
    // Counted as pulled when the record here changed: a list on screen reads again (F15).
    if (merged !== serializeShareRecord(mine)) this.result.pulled++;
    if (same) return this.settled(path, got.revision);
    const saved = await this.store.syncFile(this.projectId, path);
    if (saved) await this.push(path, saved, got.revision);
  }

  /**
   * The world's records (Rule the World, Task 2): each card's placing and each board, before the
   * book's text. Unlike the word and share records, an error is not swallowed: the arrangement is
   * the writer's work, so a record that cannot be sent ends the pass as a text file's would, and
   * waits for the next. The app never deletes a record: a removal noted for one is dropped. A book
   * with no world costs nothing: no snapshot, no call.
   */
  private async syncWorldRecords(paths: string[]): Promise<void> {
    if (!paths.length) return;
    const snap = await this.store.worldSnapshot(this.projectId);
    const files = new Map(snap.files.map((f) => [f.path, f]));
    const tombstones = new Set(snap.tombstones.map((t) => t.path));
    for (const path of paths) {
      if (tombstones.has(path)) await this.store.clearTombstone(this.projectId, path);
      await this.handleWorldRecord(path, files.get(path), this.remote.get(path));
    }
  }

  /**
   * One world record, as handleShare carries a share record (pulled when new or changed in the
   * storage, pushed when changed here, put back when the storage lost it; never a conflict, never
   * kept in History, never deleted), read by parseWorldRecord and merged field by field by
   * mergeWorldRecord, also when this device's copy has no change of its own, so an older copy put
   * back in the storage never takes a change back. One in a newer format (a later build's) is left
   * alone as handleRecord leaves a newer word record: never merged, and never written over in the
   * storage; a clean copy here that this version cannot merge takes the storage's.
   */
  private async handleWorldRecord(path: string, local: SyncFile | undefined, remote: RemoteFile | undefined): Promise<void> {
    if (!local) {
      if (!remote || this.pushOnly) return;
      const got = await this.read(path);
      if (!got || isBlank(got.text)) return;
      if (await this.store.applyPull(this.projectId, path, got.text, got.revision, null)) this.pulled(path);
      return;
    }
    // The storage has none: a record here is put back (a newer one too); one that cannot be read stays here.
    const putBack = async (): Promise<void> => {
      if (parseWorldRecord(path, local.text) !== null) await this.push(path, local, null);
    };
    if (!remote) return putBack();
    if (remote.revision === local.remoteRev) {
      if (local.dirty) await this.push(path, local, local.remoteRev);
      else this.settled(path, remote.revision);
      return;
    }
    if (this.pushOnly) return;
    const got = await this.read(path);
    if (!got) return putBack();
    if (got.revision === local.remoteRev) {
      // The listing was late: the file is still the one this device last saw.
      if (local.dirty) await this.push(path, local, local.remoteRev);
      else this.settled(path, got.revision);
      return;
    }
    if (got.text === local.text) {
      // The same record on both sides: a write whose answer was lost, or the other device's same change.
      await this.store.markPushed(this.projectId, path, local.localRev, got.revision, local.text);
      this.settled(path, got.revision);
      return;
    }
    const mine = parseWorldRecord(path, local.text);
    const theirs = parseWorldRecord(path, got.text);
    // A later build's record in the storage: left there as it is, and this device's copy as it is.
    // The revisions never agree, so every later pass reads it again until this version is updated.
    if (theirs === 'newer') return;
    if (mine === 'newer') {
      // A later build's record here: never merged. A clean one is only what the storage had: take what it has now.
      if (!local.dirty && (await this.store.applyPull(this.projectId, path, got.text, got.revision, local.localRev))) this.pulled(path);
      return;
    }
    if (!theirs) {
      // Damaged there: put back. Too long for this version to read (another device's joins): left
      // alone, so no text there is written over; this copy waits.
      if (mine && got.text.length <= MAX_PLOT_RECORD_CHARS) return this.push(path, local, got.revision);
      if (!local.dirty && !isBlank(got.text) && (await this.store.applyPull(this.projectId, path, got.text, got.revision, local.localRev))) this.pulled(path);
      return;
    }
    const remoteCopy = { text: got.text, remoteRev: got.revision };
    if (!mine) {
      if (await this.store.saveMergedWorld(this.projectId, path, got.text, local.localRev, remoteCopy)) this.pulled(path);
      return;
    }
    // Keys this version does not know: this device's win only when it has a change of its own to push.
    const merged = serializeWorldRecord(local.dirty ? mergeWorldRecord(mine, theirs) : mergeWorldRecord(theirs, mine));
    const same = merged === serializeWorldRecord(theirs);
    const text = same ? got.text : merged;
    if (!(await this.store.saveMergedWorld(this.projectId, path, text, local.localRev, remoteCopy))) return; // changed meanwhile: the next pass looks again
    if (merged !== serializeWorldRecord(mine)) this.result.pulled++;
    if (same) return this.settled(path, got.revision);
    const saved = await this.store.syncFile(this.projectId, path);
    if (saved) await this.push(path, saved, got.revision);
  }

  /**
   * The storyline board's records (Plotris storylines): each column, storyline and happening, after
   * the world's and before the book's text. As for the world's records, an error ends the pass (the
   * board is the writer's work) and the app never deletes a record. A book with no board costs
   * nothing: no snapshot, no call.
   */
  private async syncPlotRecords(paths: string[]): Promise<void> {
    if (!paths.length) return;
    const snap = await this.store.plotSnapshot(this.projectId);
    const files = new Map(snap.files.map((f) => [f.path, f]));
    const tombstones = new Set(snap.tombstones.map((t) => t.path));
    for (const path of paths) {
      if (tombstones.has(path)) await this.store.clearTombstone(this.projectId, path);
      await this.handlePlotRecord(path, files.get(path), this.remote.get(path));
    }
  }

  /**
   * One record of the storyline board, carried as handleWorldRecord carries a world record (pulled
   * when new or changed in the storage, pushed when changed here, put back when the storage lost
   * it; never a conflict, never kept in History, never deleted; a later build's left alone), merged
   * by mergePlotRecord, whose clash sentences go to "Needs your attention".
   */
  private async handlePlotRecord(path: string, local: SyncFile | undefined, remote: RemoteFile | undefined): Promise<void> {
    if (!local) {
      if (!remote || this.pushOnly) return;
      const got = await this.read(path);
      if (!got || isBlank(got.text)) return;
      if (await this.store.applyPull(this.projectId, path, got.text, got.revision, null)) this.pulled(path);
      return;
    }
    const putBack = async (): Promise<void> => {
      if (parsePlotRecord(path, local.text) !== null) await this.push(path, local, null);
    };
    if (!remote) return putBack();
    if (remote.revision === local.remoteRev) {
      if (local.dirty) await this.push(path, local, local.remoteRev);
      else this.settled(path, remote.revision);
      return;
    }
    if (this.pushOnly) return;
    const got = await this.read(path);
    if (!got) return putBack();
    if (got.revision === local.remoteRev) {
      if (local.dirty) await this.push(path, local, local.remoteRev);
      else this.settled(path, got.revision);
      return;
    }
    if (got.text === local.text) {
      await this.store.markPushed(this.projectId, path, local.localRev, got.revision, local.text);
      this.settled(path, got.revision);
      return;
    }
    const mine = parsePlotRecord(path, local.text);
    const theirs = parsePlotRecord(path, got.text);
    if (theirs === 'newer') return;
    if (mine === 'newer') {
      if (!local.dirty && (await this.store.applyPull(this.projectId, path, got.text, got.revision, local.localRev))) this.pulled(path);
      return;
    }
    if (!theirs) {
      // Damaged there: put back. Too long for this version to read (another device's joins): left
      // alone, so no text there is written over; this copy waits.
      if (mine && got.text.length <= MAX_PLOT_RECORD_CHARS) return this.push(path, local, got.revision);
      if (!local.dirty && !isBlank(got.text) && (await this.store.applyPull(this.projectId, path, got.text, got.revision, local.localRev))) this.pulled(path);
      return;
    }
    // Unchanged here since the last sync: this copy is an ancestor of the storage's, which is taken
    // as it is (a merge could mistake a long run of edits there for a change on both devices).
    if (!local.dirty) {
      if (await this.store.applyPull(this.projectId, path, got.text, got.revision, local.localRev)) this.pulled(path);
      return;
    }
    const remoteCopy = { text: got.text, remoteRev: got.revision };
    if (!mine) {
      if (await this.store.saveMergedPlot(this.projectId, path, got.text, local.localRev, remoteCopy)) this.pulled(path);
      return;
    }
    const { merged: record, clashes } = mergePlotRecord(mine, theirs);
    const merged = serializePlotRecord(record);
    const same = merged === serializePlotRecord(theirs);
    const text = same ? got.text : merged;
    if (!(await this.store.saveMergedPlot(this.projectId, path, text, local.localRev, remoteCopy))) return; // changed meanwhile: the next pass looks again
    for (const sentence of clashes) if (!this.result.clashes.includes(sentence)) this.result.clashes.push(sentence);
    if (merged !== serializePlotRecord(mine)) this.result.pulled++;
    if (same) return this.settled(path, got.revision);
    const saved = await this.store.syncFile(this.projectId, path);
    if (saved) await this.push(path, saved, got.revision);
  }

  private async handle(path: string, local: SyncFile | undefined, tomb: string | undefined, remote: RemoteFile | undefined): Promise<void> {
    if (local && tomb !== undefined) {
      // The path was written again after a deletion: the file wins. A new row has no remote
      // revision of its own; the deleted copy's is the remote text this device last saw.
      await this.store.clearTombstone(this.projectId, path);
      if (local.remoteRev === null) local = { ...local, remoteRev: tomb };
      tomb = undefined;
    }

    if (!local) {
      if (tomb !== undefined) return this.handleTombstone(path, tomb, remote);
      if (!remote || this.pushOnly) return;
      const got = await this.read(path);
      if (!got || isBlank(got.text)) return; // an empty leftover holds no text: nothing to pull
      if (path === MANIFEST) return this.pullManifest(got, null);
      if (await this.store.applyPull(this.projectId, path, got.text, got.revision, null)) {
        this.pulled(path, got.text);
        const sceneId = sceneIdOf(path);
        if (sceneId) this.arrived.add(sceneId);
      }
      return;
    }

    if (!remote) return this.handleRemotelyAbsent(path, local);

    if (remote.revision === local.remoteRev) {
      if (local.dirty) await this.push(path, local, local.remoteRev);
      else this.settled(path, remote.revision);
      return;
    }

    // Remote changed since this device last saw it.
    if (this.pushOnly) return;
    const open = this.openConflicts.get(path);
    // Already waiting for the writer, unless the local text has since become the remote one.
    if (local.dirty && open?.remoteRev === remote.revision && open.remoteText !== local.text) return;
    const got = await this.read(path);
    if (!got) return this.handle(path, local, undefined, undefined);
    if (got.revision === local.remoteRev) {
      // The listing was late (it named an older version): the file is still the one this device
      // last saw, so nothing changed there (task-4 review M4a-1).
      if (local.dirty) await this.push(path, local, local.remoteRev);
      else this.settled(path, got.revision);
      return;
    }
    if (isBlank(got.text) && got.text !== local.text) {
      // A cut-off write (or a file emptied outside the app) holds no text: put the local text back over it.
      await this.push(path, local, got.revision);
      return;
    }
    // Every scene, entry and trash file: .md and .fountain alike (preflight F8).
    if (hasBookExtension(path) && !hasFrontMatter(got.text) && hasFrontMatter(local.text) && got.text !== local.text) {
      // Text with no scene card is not this app's file: never pulled over a scene, the writer chooses.
      if (open?.remoteRev !== got.revision) await this.conflict(path, got);
      return;
    }
    if (!local.dirty) {
      // An older version of the app drops the label list, beats and chapter marks when it merges
      // project.json; merge rather than take its file over ours.
      if (path === MANIFEST && droppedByOlderVersion(local.text, got.text)) return this.mergeIntoManifest(local, got);
      if (path === MANIFEST) return this.pullManifest(got, local.localRev);
      if (await this.store.applyPull(this.projectId, path, got.text, got.revision, local.localRev)) this.pulled(path, got.text);
      return;
    }
    if (got.text === local.text) {
      // Same text on both sides: a write whose response was lost, or another device took this text.
      await this.store.markPushed(this.projectId, path, local.localRev, got.revision, local.text);
      if (local.pushing !== got.text) this.adoptedByOthers.add(path);
      this.settled(path, got.revision);
      return;
    }
    if (local.pushing !== null && got.text === local.pushing) {
      // The remote copy is this device's own earlier push whose response was lost; typing went on since.
      await this.store.adoptRemoteRev(this.projectId, path, got.revision);
      await this.push(path, local, got.revision);
      return;
    }
    if (path === MANIFEST) return this.mergeIntoManifest(local, got);
    if (isManuscriptPath(path) && (await this.mergeMarks(path, local, got))) return;
    await this.conflict(path, got);
  }

  /**
   * Both sides changed a scene, and only its labels, complete mark and time differ: save the
   * merged file as a local edit over the remote revision and push it (ruling 10A-1). True when
   * that case was handled (also when the store refused because the writer saved meanwhile: the
   * next pass looks again), false for a real conflict.
   */
  private async mergeMarks(path: string, local: SyncFile, got: Got): Promise<boolean> {
    const merged = mergeSceneMarks(local.text, got.text);
    if (!merged) return false;
    if (!(await this.store.saveMergedScene(this.projectId, path, merged.text, local.localRev, got.revision))) return true;
    if (merged.sentence && !this.result.clashes.includes(merged.sentence)) this.result.clashes.push(merged.sentence);
    const saved = (await this.store.syncSnapshot(this.projectId)).files.find((f) => f.path === path);
    if (saved) await this.push(path, saved, got.revision);
    return true;
  }

  private async conflict(path: string, got: Got): Promise<void> {
    await this.store.recordConflict(this.projectId, path, got.text, got.revision);
    this.openConflicts.set(path, { remoteRev: got.revision, remoteText: got.text });
    this.result.conflicts++;
  }

  /**
   * A local file the remote folder does not have. It is deleted here in two cases only.
   * A scene or story bible entry another device trashed: the listing has its trash copy, that copy
   * is here and in step, and it is new from remote in this pass, or holds exactly this text, or
   * arrived on this device after this device last wrote or pulled this file (the trash copy and the
   * removal can come in different passes; an older trash copy says nothing about a newer text).
   * A text file in the trash that another device restored or deleted for good: see removedFromTrash.
   * Anything else (removed by hand, a partial or emptied folder) is pushed again.
   */
  private async handleRemotelyAbsent(path: string, local: SyncFile): Promise<void> {
    if (isTextTrash(path)) return this.removedFromTrash(path, local);
    if (isCardTextPath(path)) return this.cardRemovedElsewhere(path, local);
    const trash = trashCopyOf(path);
    const arrivedAfter = trash !== null && this.trashAt.has(trash) && this.trashAt.get(trash)! > (local.at ?? 0);
    const trashedElsewhere =
      !local.dirty &&
      local.remoteRev !== null &&
      trash !== null &&
      this.listed.has(trash) &&
      this.inStep.has(trash) &&
      (this.trashPulled.has(trash) || this.trashText.get(trash) === local.text || arrivedAfter);
    if (!trashedElsewhere) return this.push(path, local, null);
    if (this.pushOnly) return;
    // The trash copy that arrived may hold other (older) text: keep this one in the trash too.
    if (this.trashText.get(trash) !== local.text) await this.store.keepTrashCopy(this.projectId, local.text, 'this device', parsePath(path)!.ext);
    if (await this.store.applyRemoteDelete(this.projectId, path, local.localRev)) this.result.pulled++;
  }

  /**
   * D6 (preflight F5): a text file in this device's trash that the storage does not have. Another
   * device restored it or deleted it for good when all of this holds: the copy here is clean and
   * was synced (a copy changed here, or never pushed, is this device's own and is pushed); the pass
   * may pull; the listing shows this book's project.json (an emptied or new folder gets everything
   * pushed, as ever); and a direct read confirms the file is gone (a listing can be late). Then the
   * text is kept as a version and the copy removed here. Without the version there is no removal:
   * the copy stays, is not pushed back either, and the next pass tries again (T2 review I2).
   * Never for manuscript/, bible/ or notes/ (and pictures are the picture phase's).
   */
  private async removedFromTrash(path: string, local: SyncFile): Promise<void> {
    if (local.dirty || local.remoteRev === null || this.pushOnly || !this.manifestListed) return this.push(path, local, null);
    const got = await this.read(path);
    // The listing was late: the file is there, and is handled as any file that is.
    if (got) return this.handle(path, local, undefined, this.remote.get(path));
    if (!(await this.store.applyTrashRemoved(this.projectId, path, local.localRev))) return;
    this.result.pulled++;
    this.localPaths.delete(path);
    this.trashText.delete(path);
    this.trashAt.delete(path);
  }

  /**
   * A card's text file (world/<id>.md) that the storage does not have. Another device deleted the
   * card for good (plan D3) when all of this holds, as for removedFromTrash: the file here is clean
   * and was synced; the pass may pull; the listing shows this book's project.json; a direct read
   * confirms the file is gone; and this device's placing of the card (pulled in this pass's record
   * phase, before the text) says `bin: gone`. Then the text is kept as a version and the file
   * removed here (applyCardRemoved, which refuses without the version). Anything else, a card
   * changed here among them, is pushed again: the words are never lost to a deletion.
   */
  private async cardRemovedElsewhere(path: string, local: SyncFile): Promise<void> {
    if (local.dirty || local.remoteRev === null || this.pushOnly || !this.manifestListed) return this.push(path, local, null);
    const placing = await this.store.syncFile(this.projectId, cardPlacingPath(cardIdOf(path)!));
    const record = placing ? parseWorldRecord(placing.path, placing.text) : null;
    const gone = record !== null && record !== 'newer' && record.kind === 'placing' && record.value.bin.v === 'gone';
    if (!gone) return this.push(path, local, null);
    const got = await this.read(path);
    // The listing was late: the file is there, and is handled as any file that is.
    if (got) return this.handle(path, local, undefined, this.remote.get(path));
    if (!(await this.store.applyCardRemoved(this.projectId, path, local.localRev))) return;
    this.result.pulled++;
    this.localPaths.delete(path);
  }

  /** A file deleted here that the remote still had at `tomb` when it was deleted. */
  private async handleTombstone(path: string, tomb: string, remote: RemoteFile | undefined): Promise<void> {
    if (!remote) return this.store.clearTombstone(this.projectId, path);
    if (remote.revision === tomb) {
      this.removals.push({ path, revision: tomb });
      return;
    }
    if (this.pushOnly) return;
    // Edited on another device after this one deleted it: the edit wins.
    const got = await this.read(path);
    if (!got) return this.store.clearTombstone(this.projectId, path);
    if (isBlank(got.text)) {
      // Only an empty leftover: no edit to bring back, so the deletion goes ahead over it.
      this.removals.push({ path, revision: got.revision });
      return;
    }
    if (await this.store.restoreScene(this.projectId, path, got.text, got.revision)) this.pulled(path);
  }

  /**
   * Runs after every push. A trashed scene or entry is removed remotely only once this device's trash
   * copy is the one on remote (in step). (A deletion with no trash copy here, such as a
   * conflict resolved by keeping the deletion, has nothing to wait for.)
   */
  private async removeRemote(path: string, revision: string): Promise<void> {
    const trash = trashCopyOf(path);
    if (trash && this.localPaths.has(trash) && !this.inStep.has(trash)) return; // the next pass tries again
    try {
      await this.provider.remove(this.ref, path, revision);
    } catch (e) {
      if (e instanceof ConflictError) return; // edited remotely meanwhile: the next pass pulls it back
      throw e;
    }
    this.remote.delete(path);
    this.result.pushed++;
    await this.store.clearTombstone(this.projectId, path);
  }

  /** Writes a pulled manifest, only if the local one is unchanged since the snapshot. */
  private async pullManifest(got: Got, expectedLocalRev: number | null): Promise<void> {
    if (manifestProblem(got.text, this.projectId)) return; // changed to something unreadable since the check; next pass reports it
    if (!(await this.store.applyPull(this.projectId, MANIFEST, got.text, got.revision, expectedLocalRev))) return;
    this.pulled(MANIFEST);
    this.manifestBase = got.revision;
  }

  /** Both sides changed project.json: merge, save the result as a local edit, push it over the remote revision. */
  private async mergeIntoManifest(local: SyncFile, got: Got): Promise<void> {
    if (manifestProblem(got.text, this.projectId)) return;
    // A row written by an older version may lack the field.
    const base = local.baseText == null ? null : parseManifest(local.baseText);
    const paths = new Set([...(await this.store.filePaths(this.projectId)), ...this.remote.keys()]);
    const has = (candidates: string[]) => candidates.some((p) => paths.has(p));
    const sceneFile = (id: string) => (has(scenePaths(id)) ? 'manuscript' : has(trashPaths(id)) ? 'trash' : null);
    const mine = parseManifest(local.text);
    const theirs = withPicturesKept(base, mine, parseManifest(got.text));
    const { merged, clashes } = mergeManifest(base, mine, theirs, { sceneFile, pictureFile: await this.pictureFiles() });
    const remote = { text: got.text, remoteRev: got.revision };
    if (!(await this.store.saveMergedManifest(this.projectId, merged, local.localRev, remote))) return; // edited meanwhile: merge next pass
    this.result.clashes.push(...clashes);
    this.manifestBase = got.revision;
    const saved = await this.manifestRow();
    if (saved) await this.push(MANIFEST, saved, got.revision);
  }

  /**
   * Whether a picture's file is in images/, here or in the listing, for the merge of the picture
   * list (an entry removed on one side stays while its file is there). A picture this device has
   * trashed does not count, though its file is in the storage until the picture phase removes it:
   * one with a tombstone, or one whose trash copy is here while its images/ file is not.
   */
  private async pictureFiles(): Promise<(pictureId: string) => boolean> {
    let rows: { path: string }[] = [];
    let tombstones: { path: string }[] = [];
    try {
      ({ files: rows, tombstones } = await this.store.pictureSyncSnapshot(this.projectId));
    } catch (e) {
      console.error(e); // the picture database is out of reach: the text goes on by the listing alone
    }
    const here = new Set(rows.map((r) => r.path));
    const gone = new Set(tombstones.map((t) => t.path));
    const listed = new Set((this.pictureListing ?? []).map((f) => f.path));
    return (id) =>
      (['jpg', 'png'] as const).some((ext) => {
        const path = picturePath(id, ext);
        if (here.has(path)) return true;
        return listed.has(path) && !gone.has(path) && !here.has(pictureTrashPath(id, ext));
      });
  }

  /**
   * A scene that left the binder because its file went to the trash on another device, without a
   * manifest merge to say so, may hold plot grid notes typed here: say they are kept with it.
   */
  private async noteTrashedNotes(pruned: string[]): Promise<void> {
    if (!pruned.length) return;
    const paths = new Set([...(await this.store.filePaths(this.projectId)), ...this.remote.keys()]);
    const cells = Object.keys((await this.store.loadManifest(this.projectId)).cells);
    const trashedWithNotes = pruned.some(
      (id) => trashPaths(id).some((p) => paths.has(p)) && cells.some((key) => splitCellKey(key)?.sceneId === id),
    );
    if (trashedWithNotes && !this.result.clashes.includes(TRASHED_NOTE)) this.result.clashes.push(TRASHED_NOTE);
  }

  /**
   * Every pass: a local scene file the binder does not name is appended at the end of the
   * binder root (except scenes that arrived this pass, whose manifest may be on its way).
   * A binder scene with no file on either side is removed, but only when the local manifest
   * is based on the manifest revision the listing showed (so the listing has its files).
   * A change is a local manifest edit, pushed at once.
   */
  private async mendBinder(): Promise<void> {
    const canPrune = this.manifestBase !== undefined && this.manifestBase === this.listedManifestRev;
    const pruned: string[] = [];
    const changed = await this.store.reconcileBinder(this.projectId, {
      add: (sceneId) => !this.arrived.has(sceneId),
      prune: (sceneId) => {
        const prune = canPrune && !scenePaths(sceneId).some((p) => this.remote.has(p));
        if (prune) pruned.push(sceneId);
        return prune;
      },
    });
    if (!changed) return;
    await this.noteTrashedNotes(pruned);
    const row = await this.manifestRow();
    if (row?.dirty) await this.push(MANIFEST, row, row.remoteRev);
  }

  /**
   * Drops conflict records that no longer stand: both sides gone, or the file is clean and in
   * step with remote. A record may be the last copy of the other side's text, so it is only
   * dropped when that text is in a local file or another device has since written this
   * device's text over it (it saw and replaced it). Otherwise it waits for the writer.
   */
  private async retireConflicts(): Promise<void> {
    const conflicts = await this.store.listConflicts(this.projectId);
    if (!conflicts.length) return;
    const snap = await this.store.syncSnapshot(this.projectId);
    const files = new Map(snap.files.map((f) => [f.path, f]));
    const texts = new Set(snap.files.map((f) => f.text));
    for (const { path, remoteText } of conflicts) {
      const local = files.get(path);
      const remote = this.remote.get(path);
      const gone = !local && !remote;
      const agreed = local && !local.dirty && local.remoteRev === (remote?.revision ?? null);
      if ((gone || agreed) && (texts.has(remoteText) || this.adoptedByOthers.has(path))) await this.store.clearConflict(this.projectId, path);
    }
  }

  private async manifestRow(): Promise<SyncFile | undefined> {
    return (await this.store.syncSnapshot(this.projectId)).files.find((f) => f.path === MANIFEST);
  }

  private async push(path: string, local: SyncFile, ifRevision: string | null): Promise<void> {
    await this.store.markPushing(this.projectId, path, local.text);
    let revision: string;
    try {
      ({ revision } = await this.provider.write(this.ref, path, local.text, ifRevision));
    } catch (e) {
      if (e instanceof ConflictError) return; // remote changed during the pass: the next pass handles it
      throw e;
    }
    this.result.pushed++;
    await this.store.markPushed(this.projectId, path, local.localRev, revision, local.text);
    this.settled(path, revision);
    if (path === MANIFEST && this.manifestBase === undefined && ifRevision === this.listedManifestRev) this.manifestBase = ifRevision;
  }

  private pulled(path: string, text?: string): void {
    this.result.pulled++;
    this.inStep.add(path);
    if (text !== undefined && isTextTrash(path)) {
      this.trashPulled.add(path);
      this.trashText.set(path, text);
    }
  }

  private settled(path: string, revision: string): void {
    this.inStep.add(path);
    if (!this.remote.has(path) || this.remote.get(path)!.revision !== revision) {
      this.remote.set(path, { path, revision, modified: new Date().toISOString() });
    }
    if (path === MANIFEST && this.manifestBase === undefined && revision === this.listedManifestRev) this.manifestBase = revision;
  }

  /** Reads a remote file; null if it vanished since the listing (then it counts as absent). */
  private async read(path: string): Promise<Got | null> {
    if (path === MANIFEST && this.prefetched && this.prefetched.revision === this.remote.get(MANIFEST)?.revision) {
      const got = this.prefetched;
      this.prefetched = null;
      return got;
    }
    try {
      const got = await this.provider.read(this.ref, path);
      this.remote.set(path, { path, revision: got.revision, modified: this.remote.get(path)?.modified ?? '' });
      return got;
    } catch (e) {
      if (!(e instanceof FileMissingError)) throw e;
      this.remote.delete(path);
      return null;
    }
  }
}
