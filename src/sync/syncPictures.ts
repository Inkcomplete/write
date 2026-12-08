// The picture phase of a sync pass (step 7, preflight F4, F19, F20). It runs after the text pass
// and never before it: a picture never stands between the writer's text and its storage. The rules
// are the text pass's, with a picture's SHA-256 digest where a text file has its text:
// - never an overwrite of bytes that exist: a picture is written once, with `ifRevision`;
// - "changed" is decided by the digest alone, never by the revision (OneDrive gives an uploaded
//   photo a new eTag; S3 can give the same bytes a new ETag; Drive can hold two files of one name);
// - a local picture the storage lacks is deleted here only when its own trash copy is in the
//   listing (it was trashed at least once) and a trash copy with the same digest, under any name,
//   is in the listing and in step; anything else (removed by hand, even with a twin of the same
//   bytes in the trash) is pushed again;
// - a picture is removed from images/ in the storage only once its trash copy is there;
// - a trash copy leaves the storage only by a tombstone marked `forGood` (step 8, preflight F4: the
//   writer restored the picture, deleted it for good or emptied the trash). Such a removal needs no
//   trash copy, runs where the path is handled (the trash first), and holds back the push of
//   images/<id> until trash/<id> is gone, so that no other device ever sees the two together;
// - a clean, synced trash copy the storage no longer has was restored or deleted for good on
//   another device (or removed by hand): it is removed here too (D6), when the listing showed this
//   book's project.json and a direct read confirms it is gone. Never a picture in images/;
// - one picture's failure (offline, sign-in, too large, not an image, no room here) is recorded
//   for that picture and the phase goes on to the next.
import type { PictureSyncFile, PictureSyncTombstone, ProjectStore } from '../store/projectStore';
import { UNSEEN_PICTURE_REV } from '../store/projectStore';
import { pictureDigest } from '../store/picturesDb';
import {
  AuthRequiredError,
  ConflictError,
  FileMissingError,
  MAX_PICTURE_BYTES,
  OfflineError,
  PICTURE_CONTENT_TYPES,
  PictureTooLargeError,
  RemoteGoneError,
  type ProjectRef,
  type RemoteFile,
  type StorageProvider,
} from '../storage/types';
import { coverOf, picturesOf } from '../project/manifest';
import { isTrashPath, PICTURE_FOLDER, pictureExtOf, picturePath, pictureTrashPath } from '../project/paths';
import { pictureExtOfBytes, pictureSizeOfBytes } from '../project/pictures';
import type { Picture } from '../project/types';

/** Told once per pass when a picture was changed in two places (preflight F20, owner default G17). */
export const PICTURE_KEPT_BOTH = 'A picture was changed in two places. Both are kept in Pictures.';

/**
 * Why a picture was not pushed or pulled in this pass:
 * - `offline`, `auth`: the storage could not be reached, or asked for a sign-in, for this picture;
 * - `too-large`: the file in the storage holds more than 4,000,000 bytes (put there outside the app);
 * - `not-a-picture`: its bytes are not the JPEG or PNG its name says;
 * - `no-room`: it could not be stored on this device;
 * - `failed`: anything else.
 * In every case the file in the storage and the picture here are left as they are.
 */
export type PictureFailureReason = 'offline' | 'auth' | 'too-large' | 'not-a-picture' | 'no-room' | 'failed';

export interface PictureFailure {
  /** The picture file's path; `project.json` for the mending of the picture list. */
  path: string;
  reason: PictureFailureReason;
}

export interface PictureSyncResult {
  /** Picture files written to or removed from the storage. */
  pushed: number;
  /** Picture files stored or deleted on this device. */
  pulled: number;
  failures: PictureFailure[];
  /** Sentences for the writer. */
  sentences: string[];
  /** The picture list in project.json was changed on this device: the text pass has it to push. */
  manifestChanged: boolean;
}

interface GotBytes {
  bytes: Uint8Array;
  revision: string;
}

/** A failure with a reason of its own, raised inside the phase. */
class PictureProblem extends Error {
  constructor(readonly reason: PictureFailureReason) {
    super(reason);
  }
}

const idOf = (path: string): string => path.slice(path.indexOf('/') + 1, path.lastIndexOf('.'));
const inImages = (path: string): boolean => path.startsWith(`${PICTURE_FOLDER}/`);
/** Where a picture in images/ goes when trashed; null for a picture already in the trash. */
const trashCopyOf = (path: string): string | null => (inImages(path) ? pictureTrashPath(idOf(path), pictureExtOf(path)!) : null);
/** Whether the bytes are the stored format the path names, by their first bytes. */
const isPictureOf = (path: string, bytes: Uint8Array): boolean => pictureExtOfBytes(bytes) === pictureExtOf(path);
/** After this many pictures in a row that could not reach the storage, the rest wait for the next pass. */
const GIVE_UP_AFTER = 3;

/** How long a picture that failed waits before it is tried again: the wait grows with each failure. */
export const PICTURE_RETRY_WAITS_MIN = [1, 2, 5, 15, 60] as const;
/** Failures that trying again at once would repeat. `offline` and `auth` are tried by every pass. */
const REMEMBERED: readonly PictureFailureReason[] = ['too-large', 'not-a-picture', 'no-room', 'failed'];

/**
 * What a session remembers of the pictures that failed (3b review I2), so that a picture the
 * storage refuses, or that does not fit here, is not transferred again in full by every pass. A
 * failure is remembered for a path in the state it failed in (the storage's revision, this
 * device's bytes, a trashing): any change to that state tries it again at once. Otherwise it waits
 * 1, 2, 5, 15 and then every 60 minutes. A failure that waits is still reported by each phase.
 * Text passes never consult it. `clear` forgets everything: the device came back online, the
 * storage connection changed, or the writer asked for a sync.
 */
export class PictureRetries {
  private failed = new Map<string, { state: string; reason: PictureFailureReason; tries: number; until: number }>();

  constructor(private readonly now: () => number = Date.now) {}

  /** The reason a picture in this state failed, while it is still waiting; null when it is to be tried. */
  waiting(path: string, state: string): PictureFailureReason | null {
    const f = this.failed.get(path);
    if (!f) return null;
    if (f.state !== state) {
      this.failed.delete(path);
      return null;
    }
    return this.now() < f.until ? f.reason : null;
  }

  failure(path: string, state: string, reason: PictureFailureReason): void {
    if (!REMEMBERED.includes(reason)) {
      this.failed.delete(path);
      return;
    }
    const earlier = this.failed.get(path);
    const tries = earlier && earlier.state === state ? earlier.tries + 1 : 1;
    const wait = PICTURE_RETRY_WAITS_MIN[Math.min(tries, PICTURE_RETRY_WAITS_MIN.length) - 1]!;
    this.failed.set(path, { state, reason, tries, until: this.now() + wait * 60_000 });
  }

  succeeded(path: string): void {
    this.failed.delete(path);
  }

  clear(): void {
    this.failed.clear();
  }
}

/** The state of a path a failure is remembered in: the storage's revision, this device's bytes, a trashing. */
const stateOf = (local: PictureSyncFile | undefined, tomb: PictureSyncTombstone | undefined, remote: RemoteFile | undefined): string =>
  JSON.stringify([remote?.revision ?? null, local ? [local.digest, local.dirty] : null, tomb ? [tomb.remoteRev, tomb.digest ?? null] : null]);

export class PicturePass {
  readonly result: PictureSyncResult = { pushed: 0, pulled: 0, failures: [], sentences: [], manifestChanged: false };
  /** The picture files in the storage as this phase knows them: the listing, updated by every write, remove and read. */
  private remote = new Map<string, RemoteFile>();
  /** Paths in the listing, as listed. */
  private listed = new Set<string>();
  /** The digest of each picture here, as of the snapshot or as changed by this phase. */
  private digests = new Map<string, string>();
  /** Paths whose copies here and in the storage agree after this phase's handling. */
  private inStep = new Set<string>();
  /** Pictures that were clean and synced when the phase began. */
  private cleanAtStart = new Set<string>();
  /** Pictures that arrived from the storage in this phase: their list entry may still be on its way. */
  private arrived = new Set<string>();
  /** Removals from the storage, run after every push. */
  private removals: { path: string; revision: string; digest: string | undefined }[] = [];
  /** Trash paths this device deleted for good whose file may still be in the storage: images/<id> is not pushed meanwhile. */
  private leaving = new Set<string>();
  /**
   * Trash paths this device deleted for good, restored or emptied, as this pass found them. A list
   * entry whose file is nowhere and whose trash copy went this way is not on its way from anywhere.
   */
  private deletedHere = new Set<string>();
  /** Pictures in a row that failed as offline or for a sign-in. */
  private unreachable = 0;
  private stopped = false;

  constructor(
    private readonly store: ProjectStore,
    private readonly provider: StorageProvider,
    private readonly projectId: string,
    private readonly ref: ProjectRef,
    listing: RemoteFile[],
    private readonly aborted: () => boolean = () => false,
    private readonly retries: PictureRetries | null = null,
    /**
     * Whether the listing showed this book's own, readable project.json (the text pass knows): what
     * tells a folder where a trash picture was removed from one that was emptied or is not (yet)
     * this book's. Without it nothing is removed here on the strength of an absence (D6, F5).
     */
    private readonly bookListed = false,
  ) {
    for (const f of listing) {
      this.remote.set(f.path, f);
      this.listed.add(f.path);
    }
  }

  /** Never throws: what goes wrong is in the result. */
  async run(): Promise<PictureSyncResult> {
    try {
      await this.phase();
    } catch (e) {
      this.fail('project.json', e);
    }
    return this.result;
  }

  private async phase(): Promise<void> {
    const snap = await this.store.pictureSyncSnapshot(this.projectId);
    // A book without pictures: nothing is read, written or mended.
    if (!snap.files.length && !snap.tombstones.length && !this.remote.size) return;
    const files = new Map(snap.files.map((f) => [f.path, f]));
    for (const f of snap.files) {
      this.digests.set(f.path, f.digest);
      if (!f.dirty && f.remoteRev !== null) this.cleanAtStart.add(f.path);
    }
    const tombstones = new Map(snap.tombstones.map((t) => [t.path, t]));
    for (const t of snap.tombstones) {
      if (!t.forGood || !isTrashPath(t.path)) continue;
      this.leaving.add(t.path);
      this.deletedHere.add(t.path);
    }
    const paths = [...new Set([...files.keys(), ...this.remote.keys(), ...tombstones.keys()])].sort();
    // The trash first: a picture leaves images/ only after its trash copy is in step.
    const ordered = [...paths.filter(isTrashPath), ...paths.filter((p) => !isTrashPath(p))];
    for (const path of ordered) {
      if (this.over()) return;
      const [local, tomb, remote] = [files.get(path), tombstones.get(path), this.remote.get(path)];
      const state = stateOf(local, tomb, remote);
      // Failed in this state a short while ago: left as it is until its wait is over (review I2).
      // Doing nothing for a picture is always safe: it is what a phase that stopped early does.
      const waiting = this.retries?.waiting(path, state);
      if (waiting) {
        this.result.failures.push({ path, reason: waiting });
        continue;
      }
      const failures = this.result.failures.length;
      await this.one(path, () => this.handle(path, local, tomb, remote));
      const failed = this.result.failures.slice(failures).find((f) => f.path === path);
      if (failed) this.retries?.failure(path, state, failed.reason);
      else this.retries?.succeeded(path);
    }
    for (const { path, revision, digest } of this.removals) {
      if (this.over()) return;
      await this.one(path, () => this.removeRemote(path, revision, digest));
    }
    if (!this.over()) await this.one('project.json', () => this.mendList());
  }

  private over(): boolean {
    return this.stopped || this.aborted();
  }

  /** One picture's handling: whatever it throws is recorded for that picture, and the phase goes on. */
  private async one(path: string, work: () => Promise<void>): Promise<void> {
    try {
      await work();
      this.unreachable = 0;
    } catch (e) {
      this.fail(path, e);
    }
  }

  private fail(path: string, e: unknown): void {
    let reason: PictureFailureReason = 'failed';
    if (e instanceof PictureProblem) reason = e.reason;
    else if (e instanceof OfflineError) reason = 'offline';
    else if (e instanceof AuthRequiredError) reason = 'auth';
    else if (e instanceof PictureTooLargeError) reason = 'too-large';
    else if (e instanceof RemoteGoneError) this.stopped = true; // the folder is gone: the next text pass says so
    else console.error(e);
    // The storage is out of reach for one picture after another: the rest wait for the next pass.
    if ((reason === 'offline' || reason === 'auth') && ++this.unreachable >= GIVE_UP_AFTER) this.stopped = true;
    this.result.failures.push({ path, reason });
  }

  private async handle(path: string, local: PictureSyncFile | undefined, tomb: PictureSyncTombstone | undefined, remote: RemoteFile | undefined): Promise<void> {
    if (local && tomb !== undefined) {
      // The path holds a picture again after a deletion: the file wins.
      await this.store.clearPictureTombstone(this.projectId, path);
      this.leaving.delete(path);
      tomb = undefined;
    }
    if (!local) {
      if (tomb !== undefined) return this.handleTombstone(path, tomb, remote);
      if (remote) await this.handleNew(path);
      return;
    }
    if (!remote) return this.handleRemotelyAbsent(path, local);
    if (remote.revision === local.remoteRev && !local.dirty) return this.settled(path, remote.revision);

    // A new revision, or a picture not pushed as far as this device knows: only the bytes say
    // whether anything changed.
    const got = await this.read(path);
    if (!got) return this.handleRemotelyAbsent(path, local);
    if (got.revision === local.remoteRev && !local.dirty) return this.settled(path, got.revision);
    // No bytes: a create cut off, or a file emptied outside the app. Never content, never a
    // deletion: this device's bytes go over it.
    if (got.bytes.byteLength === 0) return this.push(path, local, got.revision);
    const digest = await pictureDigest(got.bytes);
    if (digest === local.digest) {
      // The same bytes under another revision: this device's own push whose answer was lost, the
      // same picture from another device, or a revision the storage changed by itself.
      await this.store.markPicturePushed(this.projectId, path, local.localRev, got.revision, digest);
      return this.settled(path, got.revision);
    }
    if (!isPictureOf(path, got.bytes)) throw new PictureProblem('not-a-picture');
    if (!local.dirty) {
      // Changed outside the app (pictures are written once): the new bytes are taken.
      if (await this.stored(() => this.store.applyPicturePull(this.projectId, path, got.bytes, got.revision, local.localRev))) this.pulled(path, digest);
      return;
    }
    // Changed in two places: the storage's bytes stay at the path, this device's become a new picture.
    const kept = await this.stored(() => this.store.keepBothPictures(this.projectId, path, got.bytes, got.revision, local.localRev));
    if (!kept) return;
    this.pulled(path, digest);
    this.digests.set(kept, local.digest);
    if (inImages(path)) {
      this.result.manifestChanged = true;
      if (!this.result.sentences.includes(PICTURE_KEPT_BOTH)) this.result.sentences.push(PICTURE_KEPT_BOTH);
    }
    await this.push(kept, { ...local, path: kept, localRev: 1, remoteRev: null, dirty: true }, null);
  }

  /** A picture file in the storage with nothing here: pulled, unless it is the leftover of a picture trashed here. */
  private async handleNew(path: string): Promise<void> {
    const got = await this.read(path);
    // Vanished since the listing, or no bytes (a create cut off): absent, nothing to pull.
    if (!got || got.bytes.byteLength === 0) return;
    const trash = trashCopyOf(path);
    if (trash && this.digests.has(trash) && this.digests.get(trash) === (await pictureDigest(got.bytes))) {
      // The same bytes as its trash copy here: the picture was trashed and this file is left over
      // (a removal whose answer was lost, a second file of the same name on Google Drive, a push
      // that landed after the picture was trashed). It is removed again, never taken as new.
      // Unless the trash copy the listing showed is no longer there (a listing can be late): it
      // was restored on another device, and this file is the restored picture. The next pass
      // drops the trash copy here and takes the picture.
      if (this.remote.has(trash) && !(await this.read(trash))) return;
      this.removals.push({ path, revision: got.revision, digest: this.digests.get(trash) });
      return;
    }
    if (!isPictureOf(path, got.bytes)) throw new PictureProblem('not-a-picture');
    if (!(await this.stored(() => this.store.applyPicturePull(this.projectId, path, got.bytes, got.revision, null)))) return;
    this.pulled(path, await pictureDigest(got.bytes));
    this.arrived.add(path);
  }

  /**
   * A picture here that the storage does not have. It is deleted here only when another device
   * trashed it: its own trash copy is in the listing, and a trash copy with the same bytes is in
   * the listing and in step. That copy can have any name: a picture trashed a second time with
   * other bytes goes in under a new one (review I1). Its own copy must be there too, or a twin
   * with the same bytes in the trash would take a live picture with it (task 8 review I-1).
   * Anything else (removed by hand, an emptied folder, a new picture) is pushed.
   */
  private async handleRemotelyAbsent(path: string, local: PictureSyncFile): Promise<void> {
    if (isTrashPath(path)) return this.removedFromTrash(path, local);
    const trashedElsewhere =
      !local.dirty &&
      local.remoteRev !== null &&
      inImages(path) &&
      this.listed.has(trashCopyOf(path)!) &&
      [...this.digests].some(([p, d]) => isTrashPath(p) && d === local.digest && this.listed.has(p) && this.inStep.has(p));
    if (!trashedElsewhere) return this.push(path, local, null);
    if (await this.store.applyPictureRemoteDelete(this.projectId, path, local.localRev)) {
      this.result.pulled++;
      this.digests.delete(path);
    }
  }

  /**
   * A picture in the trash here that the storage does not have (D6 for pictures, F4, F5, G7):
   * another device restored it or deleted it for good, or it was removed by hand. This device's
   * copy goes too, and from the digests this phase goes by, before any path in images/ is handled.
   * Only a copy that is clean and was synced (one changed or never pushed is this device's own and
   * is pushed), only when the listing showed this book's project.json (an emptied or new folder
   * gets everything pushed, as ever), and only when a direct read confirms the file is gone (a
   * listing can be late). Pictures have no history: nothing is kept.
   */
  private async removedFromTrash(path: string, local: PictureSyncFile): Promise<void> {
    if (local.dirty || local.remoteRev === null || !this.bookListed) return this.push(path, local, null);
    // The listing was late: the file is there, and is handled as any file that is.
    if (await this.read(path)) return this.handle(path, local, undefined, this.remote.get(path));
    if (!(await this.store.applyPictureTrashRemoved(this.projectId, path, local.localRev))) return;
    this.result.pulled++;
    this.digests.delete(path);
  }

  /**
   * A picture this device deleted for good, restored from the trash or emptied with it (F4): its
   * file leaves the storage now, with no trash copy to wait for, while it still holds the bytes
   * that were deleted. A file changed outside the app since then is not those bytes: it comes back.
   */
  private async handleForGood(path: string, tomb: PictureSyncTombstone, remote: RemoteFile): Promise<void> {
    let revision = remote.revision;
    if (revision !== tomb.remoteRev) {
      // Another revision: only the bytes say whether this is still what was deleted.
      // A file there that is too large or no picture is not the bytes that were deleted, and no
      // device can take it for their trash copy: it does not hold back the restored picture's push.
      const got = await this.read(path).catch((e: unknown) => {
        if (e instanceof PictureProblem || e instanceof PictureTooLargeError) this.leaving.delete(path);
        throw e;
      });
      if (!got) return this.gone(path);
      const digest = got.bytes.byteLength === 0 ? undefined : await pictureDigest(got.bytes);
      if (digest !== undefined && digest !== tomb.digest) {
        if (!isPictureOf(path, got.bytes)) {
          this.leaving.delete(path);
          throw new PictureProblem('not-a-picture');
        }
        if (!(await this.stored(() => this.store.applyPicturePull(this.projectId, path, got.bytes, got.revision, null, true)))) return;
        this.pulled(path, digest);
        if (inImages(path)) this.arrived.add(path);
        this.leaving.delete(path);
        return;
      }
      revision = got.revision;
    }
    try {
      await this.provider.remove(this.ref, path, revision);
    } catch (e) {
      if (e instanceof ConflictError) return; // another revision meanwhile: the next pass compares the bytes
      throw e;
    }
    this.remote.delete(path);
    this.result.pushed++;
    await this.gone(path);
  }

  /** The file of a tombstone is not in the storage (any more): the tombstone has done its work. */
  private async gone(path: string): Promise<void> {
    await this.store.clearPictureTombstone(this.projectId, path);
    this.leaving.delete(path);
  }

  /**
   * A picture deleted here (moved to the trash) that the storage still had when it was. The
   * tombstone carries the picture's digest: the remote file goes only while it holds those bytes.
   */
  private async handleTombstone(path: string, tomb: PictureSyncTombstone, remote: RemoteFile | undefined): Promise<void> {
    if (!remote) return this.gone(path);
    if (tomb.forGood) return this.handleForGood(path, tomb, remote);
    if (remote.revision === tomb.remoteRev) {
      this.removals.push({ path, revision: remote.revision, digest: tomb.digest });
      return;
    }
    // Another revision: only the bytes say whether the picture was changed after it was trashed here.
    const got = await this.read(path);
    if (!got) return this.store.clearPictureTombstone(this.projectId, path);
    if (got.bytes.byteLength === 0) {
      this.removals.push({ path, revision: got.revision, digest: undefined }); // an empty leftover: nothing to bring back
      return;
    }
    const digest = await pictureDigest(got.bytes);
    let trashed = tomb.digest;
    if (tomb.remoteRev === UNSEEN_PICTURE_REV && isPictureOf(path, got.bytes)) {
      // Trashed here before its bytes had arrived: they become this device's trash copy now.
      const kept = await this.stored(() => this.store.keepPictureInTrash(this.projectId, path, got.bytes));
      if (kept) {
        trashed = digest;
        if (!this.digests.has(kept)) {
          this.digests.set(kept, digest);
          await this.push(kept, { path: kept, digest, size: got.bytes.byteLength, localRev: 1, remoteRev: null, dirty: true }, null);
        }
      }
    }
    if (trashed === digest) {
      // Still the picture that was trashed, under a new revision: the removal goes ahead.
      this.removals.push({ path, revision: got.revision, digest });
      return;
    }
    // Changed outside the app after this device trashed it: the changed picture comes back.
    if (!isPictureOf(path, got.bytes)) throw new PictureProblem('not-a-picture');
    if (!(await this.stored(() => this.store.applyPicturePull(this.projectId, path, got.bytes, got.revision, null, true)))) return;
    this.pulled(path, digest);
    this.arrived.add(path);
  }

  /**
   * Runs after every push. A picture leaves images/ in the storage only once a trash copy with its
   * bytes is in step: this device's and the storage's agree. (An empty leftover has no bytes to keep.)
   */
  private async removeRemote(path: string, revision: string, digest: string | undefined): Promise<void> {
    if (digest !== undefined) {
      const copies = [...this.digests].filter(([p, d]) => isTrashPath(p) && d === digest).map(([p]) => p);
      if (!copies.some((p) => this.inStep.has(p))) return; // the next pass tries again
    } else {
      const trash = trashCopyOf(path);
      if (trash && this.digests.has(trash) && !this.inStep.has(trash)) return;
    }
    try {
      await this.provider.remove(this.ref, path, revision);
    } catch (e) {
      if (e instanceof ConflictError) return; // another revision meanwhile: the next pass compares the bytes
      throw e;
    }
    this.remote.delete(path);
    this.result.pushed++;
    await this.store.clearPictureTombstone(this.projectId, path);
  }

  /**
   * Mends the picture list (preflight F17); the files are the truth for existence. A picture file
   * here with no entry gets one, unless it is this device's own new picture (its entry is being
   * written) or arrived in this phase (its entry may be on its way). An entry goes when its file
   * is in images/ on neither side and in the trash on either, or was in this device's trash until
   * the writer deleted it for good: it was trashed. An entry whose file
   * is nowhere is kept (its bytes may still be on their way from the device that added it). A
   * cover naming a picture the list lacks goes. Any change is a local edit of project.json.
   */
  private async mendList(): Promise<void> {
    const snap = await this.store.pictureSyncSnapshot(this.projectId);
    const here = new Map(snap.files.map((f) => [f.path, f]));
    const manifest = await this.store.loadManifest(this.projectId);
    const listed = picturesOf(manifest);
    const named = new Set(listed.map((p) => p.id));
    const add: Picture[] = [];
    for (const row of snap.files) {
      if (!inImages(row.path) || named.has(idOf(row.path)) || row.dirty || !this.cleanAtStart.has(row.path) || this.arrived.has(row.path)) continue;
      const bytes = await this.store.pictureBytesAt(this.projectId, row.path);
      const size = (bytes && pictureSizeOfBytes(bytes)) || { width: 0, height: 0 };
      add.push({ id: idOf(row.path), ext: pictureExtOf(row.path)!, description: '', ...size, bytes: row.size });
    }
    const remove = listed
      .filter((p) => {
        const [file, trash] = [picturePath(p.id, p.ext), pictureTrashPath(p.id, p.ext)];
        const other = picturePath(p.id, p.ext === 'jpg' ? 'png' : 'jpg');
        if (here.has(file) || this.remote.has(file) || here.has(other) || this.remote.has(other)) return false;
        return here.has(trash) || this.remote.has(trash) || this.deletedHere.has(trash);
      })
      .map((p) => p.id);
    const cover = coverOf(manifest);
    const dangling = cover !== undefined && (!named.has(cover) || remove.includes(cover));
    if (!add.length && !remove.length && !dangling) return;
    if (await this.store.mendPictureList(this.projectId, add, remove)) this.result.manifestChanged = true;
  }

  private async push(path: string, local: PictureSyncFile, ifRevision: string | null): Promise<void> {
    // Its trash copy, deleted for good here (the picture was restored), is still in the storage:
    // the next pass removes that first, then pushes this.
    const trash = trashCopyOf(path);
    if (trash && this.leaving.has(trash)) return;
    const bytes = await this.store.pictureBytesAt(this.projectId, path);
    if (!bytes) {
      // Moved to the trash since the snapshot: nothing to push from this path any more.
      if (!(await this.store.pictureSyncSnapshot(this.projectId)).files.some((f) => f.path === path)) return;
      throw new Error(`The bytes of ${path} are not on this device`);
    }
    let revision: string;
    try {
      ({ revision } = await this.provider.writeBytes(this.ref, path, bytes, PICTURE_CONTENT_TYPES[pictureExtOf(path)!], ifRevision));
    } catch (e) {
      if (!(e instanceof ConflictError)) throw e;
      // Something is at the path: this device's own earlier push whose answer was lost, or the
      // same picture from another device. Told by its bytes, never by its revision.
      const got = await this.read(path);
      if (got && got.bytes.byteLength > 0 && (await pictureDigest(got.bytes)) === local.digest) {
        await this.store.markPicturePushed(this.projectId, path, local.localRev, got.revision, local.digest);
        this.settled(path, got.revision);
      }
      return; // other bytes: the next pass keeps both
    }
    this.result.pushed++;
    await this.store.markPicturePushed(this.projectId, path, local.localRev, revision, local.digest);
    this.settled(path, revision);
  }

  /** A write to this device's picture store: one that fails (no room) is that picture's failure, not the pass's. */
  private async stored<T>(write: () => Promise<T>): Promise<T> {
    try {
      return await write();
    } catch (e) {
      console.error(e);
      throw new PictureProblem('no-room');
    }
  }

  private pulled(path: string, digest: string): void {
    this.result.pulled++;
    this.inStep.add(path);
    this.digests.set(path, digest);
  }

  private settled(path: string, revision: string): void {
    this.inStep.add(path);
    if (this.remote.get(path)?.revision !== revision) this.remote.set(path, { path, revision, modified: new Date().toISOString() });
  }

  /**
   * Reads a picture file; null if it vanished since the listing (then it counts as absent). More
   * than 4,000,000 bytes is PictureTooLargeError, from the provider or here: never stored.
   */
  private async read(path: string): Promise<GotBytes | null> {
    try {
      const got = await this.provider.readBytes(this.ref, path);
      if (got.bytes.byteLength > MAX_PICTURE_BYTES) throw new PictureTooLargeError(path, got.bytes.byteLength);
      this.remote.set(path, { path, revision: got.revision, modified: this.remote.get(path)?.modified ?? '' });
      return got;
    } catch (e) {
      if (!(e instanceof FileMissingError)) throw e;
      this.remote.delete(path);
      return null;
    }
  }
}
