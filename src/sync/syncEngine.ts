import type { ProjectStore, SyncFile } from '../store/projectStore';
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
import { parseManifest } from '../project/manifest';
import { removeNode, sceneIds } from '../project/binder';
import { mergeManifest } from './mergeManifest';

export interface SyncResult {
  /** Remote writes and removes made by this pass. */
  pushed: number;
  /** Remote changes applied locally: pulled files and remote deletions. */
  pulled: number;
  /** Conflicts recorded in this pass (files other than project.json). */
  conflicts: number;
  /** Sentences from a project.json merge, for the writer. */
  clashes: string[];
  outcome: 'ok' | 'offline' | 'auth' | 'gone';
}

/** The remote book is already on this device (under the same project id). */
export class AlreadyHereError extends Error {
  constructor(readonly projectId: string) {
    super('This book is already on this device');
    this.name = 'AlreadyHereError';
  }
}

const MANIFEST = 'project.json';
const MANUSCRIPT = 'manuscript/';
const sceneIdOf = (path: string): string | null =>
  path.startsWith(MANUSCRIPT) && path.endsWith('.md') ? path.slice(MANUSCRIPT.length, -3) : null;
const manuscriptPath = (id: string) => `${MANUSCRIPT}${id}.md`;

/** Errors that end a pass; the files already handled stay handled. */
function outcomeOf(e: unknown): SyncResult['outcome'] | null {
  if (e instanceof OfflineError) return 'offline';
  if (e instanceof AuthRequiredError) return 'auth';
  if (e instanceof RemoteGoneError) return 'gone';
  return null;
}

/**
 * One reconciliation pass between the local copy of a linked book and its remote folder.
 * Paths are handled one at a time, start to finish; project.json comes last so that a
 * manifest never arrives before the scene files it names. No store transaction is held
 * across a provider call. Never overwrites or deletes text that exists on only one side.
 */
export async function syncOnce(store: ProjectStore, provider: StorageProvider, projectId: string): Promise<SyncResult> {
  const binding = await store.getBinding(projectId);
  if (!binding) throw new Error(`Book ${projectId} is not linked to a storage`);
  const pass = new Pass(store, provider, projectId, binding.ref as ProjectRef);
  try {
    await pass.run();
  } catch (e) {
    const outcome = outcomeOf(e);
    if (!outcome) throw e;
    pass.result.outcome = outcome;
  }
  return pass.result;
}

/** Creates the remote folder, binds the book to it and pushes every file. Throws if the book is already linked. */
export async function linkProject(store: ProjectStore, provider: StorageProvider, projectId: string): Promise<ProjectRef> {
  if (await store.getBinding(projectId)) throw new Error(`Book ${projectId} is already linked to a storage`);
  const manifest = await store.loadManifest(projectId);
  const ref = await provider.createProject(manifest.title);
  // A book linked before still carries the old folder's revisions; against the new, empty
  // folder they would read as remote deletions. Every file is new to this folder.
  const { db } = store;
  await db.transaction('rw', [db.files], async () => {
    await db.files.where('projectId').equals(projectId).modify((row) => {
      row.remoteRev = null;
      row.dirty = true;
    });
  });
  await store.setBinding(projectId, provider.id, ref);
  await syncOnce(store, provider, projectId);
  return ref;
}

/**
 * Downloads a remote book into a new local project under the manifest's own id, every
 * file clean at its remote revision, and binds it. Throws AlreadyHereError if that
 * project exists locally. A failed download leaves nothing behind.
 */
export async function openRemoteProject(store: ProjectStore, provider: StorageProvider, ref: ProjectRef): Promise<string> {
  const listed = await provider.list(ref);
  const head = await provider.read(ref, MANIFEST);
  const { id } = parseManifest(head.text);
  if ((await store.listProjects()).some((p) => p.id === id)) throw new AlreadyHereError(id);
  try {
    for (const { path } of listed.filter((f) => f.path !== MANIFEST).sort(byPath)) {
      let got: { text: string; revision: string };
      try {
        got = await provider.read(ref, path);
      } catch (e) {
        if (e instanceof FileMissingError) continue;
        throw e;
      }
      await store.applyPull(id, path, got.text, got.revision, null);
    }
    await store.applyPull(id, MANIFEST, head.text, head.revision, null);
    await store.setBinding(id, provider.id, ref);
  } catch (e) {
    await store.deleteProject(id);
    throw e;
  }
  return id;
}

const byPath = (a: { path: string }, b: { path: string }) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);

class Pass {
  readonly result: SyncResult = { pushed: 0, pulled: 0, conflicts: 0, clashes: [], outcome: 'ok' };
  /** The remote folder as this pass knows it: the listing, updated by every write, remove and read. */
  private remote = new Map<string, RemoteFile>();
  /** The project.json revision in the listing; a manifest read at another revision may name files the listing lacks. */
  private listedManifestRev: string | null = null;
  /** Scenes that arrived new from remote in this pass: their manifest may still be on its way. */
  private arrived = new Set<string>();
  /** Remote revision of each conflict already recorded and still open. */
  private openConflicts = new Map<string, string>();

  constructor(
    private readonly store: ProjectStore,
    private readonly provider: StorageProvider,
    private readonly projectId: string,
    private readonly ref: ProjectRef,
  ) {}

  async run(): Promise<void> {
    const listed = await this.provider.list(this.ref);
    for (const f of listed) this.remote.set(f.path, f);
    this.listedManifestRev = this.remote.get(MANIFEST)?.revision ?? null;
    const snap = await this.store.syncSnapshot(this.projectId);
    for (const c of await this.store.listConflicts(this.projectId)) this.openConflicts.set(c.path, c.remoteRev);

    const files = new Map(snap.files.map((f) => [f.path, f]));
    const tombstones = new Map(snap.tombstones.map((t) => [t.path, t.remoteRev]));
    const paths = [...new Set([...files.keys(), ...this.remote.keys(), ...tombstones.keys()])]
      .filter((p) => p !== MANIFEST)
      .sort();
    for (const path of paths) await this.handle(path, files.get(path), tombstones.get(path), this.remote.get(path));

    // project.json last, from a fresh snapshot: the pass may have changed it (a scene pulled back).
    const fresh = await this.store.syncSnapshot(this.projectId);
    const manifestTomb = fresh.tombstones.find((t) => t.path === MANIFEST)?.remoteRev;
    await this.handle(MANIFEST, fresh.files.find((f) => f.path === MANIFEST), manifestTomb, this.remote.get(MANIFEST));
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
      if (!remote) return;
      const got = await this.read(path);
      if (!got) return;
      if (path === MANIFEST) return this.pullManifest(got, null);
      if (await this.store.applyPull(this.projectId, path, got.text, got.revision, null)) {
        this.result.pulled++;
        const sceneId = sceneIdOf(path);
        if (sceneId) this.arrived.add(sceneId);
      }
      return;
    }

    if (!remote) {
      if (local.dirty) return this.push(path, local, null);
      if (local.remoteRev !== null && (await this.store.applyRemoteDelete(this.projectId, path, local.localRev))) this.result.pulled++;
      return;
    }

    if (remote.revision === local.remoteRev) {
      if (local.dirty) await this.push(path, local, local.remoteRev);
      return;
    }

    // Remote changed since this device last saw it.
    if (local.dirty && this.openConflicts.get(path) === remote.revision) return; // already waiting for the writer
    const got = await this.read(path);
    if (!got) return this.handle(path, local, undefined, undefined);
    if (!local.dirty) {
      if (path === MANIFEST) return this.pullManifest(got, local.localRev);
      if (await this.store.applyPull(this.projectId, path, got.text, got.revision, local.localRev)) this.result.pulled++;
      return;
    }
    if (got.text === local.text) {
      // Same text on both sides, for example a write whose response was lost.
      await this.store.markPushed(this.projectId, path, local.localRev, got.revision, local.text);
      return;
    }
    if (path === MANIFEST) return this.mergeIntoManifest(local, got);
    await this.store.recordConflict(this.projectId, path, got.text, got.revision);
    this.result.conflicts++;
  }

  /** A file deleted here that the remote still had at `tomb` when it was deleted. */
  private async handleTombstone(path: string, tomb: string, remote: RemoteFile | undefined): Promise<void> {
    if (!remote) return this.store.clearTombstone(this.projectId, path);
    if (remote.revision === tomb) {
      try {
        await this.provider.remove(this.ref, path, tomb);
      } catch (e) {
        if (e instanceof ConflictError) return; // edited remotely meanwhile: the next pass pulls it back
        throw e;
      }
      this.remote.delete(path);
      this.result.pushed++;
      await this.store.clearTombstone(this.projectId, path);
      return;
    }
    // Edited on another device after this one deleted it: the edit wins.
    const got = await this.read(path);
    if (!got) return this.store.clearTombstone(this.projectId, path);
    const { store, projectId } = this;
    const { db } = store;
    const sceneId = sceneIdOf(path);
    const restored = await db.transaction('rw', [db.projects, db.files, db.sceneIndex, db.tombstones], async () => {
      if (!(await store.applyPull(projectId, path, got.text, got.revision, null))) return false;
      if (sceneId) {
        await store.updateBinder(projectId, (b) => (sceneIds(b).includes(sceneId) ? b : [...b, { id: sceneId, type: 'scene' }]));
      }
      await store.clearTombstone(projectId, path);
      return true;
    });
    if (restored) this.result.pulled++;
  }

  /** Writes a pulled manifest (only if the local one is unchanged since the snapshot), then mends the binder. */
  private async pullManifest(got: { text: string; revision: string }, expectedLocalRev: number | null): Promise<void> {
    parseManifest(got.text); // refuse an unreadable or newer-format manifest before writing anything
    const { store, projectId } = this;
    const { db } = store;
    const pulled = await db.transaction('rw', [db.projects, db.files, db.sceneIndex], async () => {
      if (!(await store.applyPull(projectId, MANIFEST, got.text, got.revision, expectedLocalRev))) return false;
      await this.mendBinder(got.revision);
      return true;
    });
    if (!pulled) return;
    this.result.pulled++;
    await this.pushManifestIfDirty(got.revision);
  }

  /** Both sides changed project.json: merge, save the result as a local edit, push it over the remote revision. */
  private async mergeIntoManifest(local: SyncFile, got: { text: string; revision: string }): Promise<void> {
    const base = local.baseText === null ? null : parseManifest(local.baseText);
    const { merged, clashes } = mergeManifest(base, parseManifest(local.text), parseManifest(got.text));
    const { store, projectId } = this;
    const { db } = store;
    const saved = await db.transaction('rw', [db.projects, db.files], async () => {
      const row = await db.files.get([projectId, MANIFEST]);
      if (row?.localRev !== local.localRev) return false; // edited meanwhile: the next pass merges again
      await store.saveManifest(projectId, merged);
      await this.mendBinder(got.revision);
      return true;
    });
    if (!saved) return;
    this.result.clashes.push(...clashes);
    await this.pushManifestIfDirty(got.revision);
  }

  /**
   * After a manifest change: every local scene file must be in the binder (a scene edited
   * here but dropped from the binder elsewhere is put back at the end), and a binder scene
   * with no file on either side is removed. Scenes that just arrived are left alone, since
   * their manifest may be on its way; pruning only happens when the manifest matches the
   * listing. Runs inside the caller's transaction.
   */
  private async mendBinder(manifestRev: string): Promise<void> {
    const { store, projectId } = this;
    const local = new Set(
      (await store.listFiles(projectId)).map((f) => sceneIdOf(f.path)).filter((id): id is string => id !== null),
    );
    const listingMatches = manifestRev === this.listedManifestRev;
    await store.updateBinder(projectId, (binder) => {
      const named = sceneIds(binder);
      let tree = binder;
      if (listingMatches) {
        for (const id of named) {
          if (!local.has(id) && !this.remote.has(manuscriptPath(id))) tree = removeNode(tree, id).tree;
        }
      }
      const missing = [...local].filter((id) => !named.includes(id) && !this.arrived.has(id)).sort();
      if (missing.length) tree = [...tree, ...missing.map((id) => ({ id, type: 'scene' as const }))];
      return tree;
    });
  }

  private async pushManifestIfDirty(remoteRev: string): Promise<void> {
    const row = (await this.store.syncSnapshot(this.projectId)).files.find((f) => f.path === MANIFEST);
    if (row?.dirty) await this.push(MANIFEST, row, remoteRev);
  }

  private async push(path: string, local: SyncFile, ifRevision: string | null): Promise<void> {
    let revision: string;
    try {
      ({ revision } = await this.provider.write(this.ref, path, local.text, ifRevision));
    } catch (e) {
      if (e instanceof ConflictError) return; // remote changed during the pass: the next pass handles it
      throw e;
    }
    this.remote.set(path, { path, revision, modified: new Date().toISOString() });
    this.result.pushed++;
    await this.store.markPushed(this.projectId, path, local.localRev, revision, local.text);
  }

  /** Reads a remote file; null if it vanished since the listing (then it counts as absent). */
  private async read(path: string): Promise<{ text: string; revision: string } | null> {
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
