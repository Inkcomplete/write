import type { Table } from 'dexie';
import { InkDb } from './db';
import type { FileRow, SceneIndexRow } from './db';
import { createManifest, parseManifest, serializeManifest } from '../project/manifest';
import { findNode, insertNode, removeNode, sceneIds } from '../project/binder';
import { parseSceneFile, serializeSceneFile } from '../project/sceneFile';
import { countWords } from '../project/wordCount';
import { newId } from '../project/ids';
import type { BinderNode, FolderLevel, Manifest, ProjectKind, SceneMeta, SceneStatus } from '../project/types';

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
}

export class StorageUnavailableError extends Error {
  constructor(message = 'Browser storage is unavailable') {
    super(message);
    this.name = 'StorageUnavailableError';
  }
}

export class NotFoundError extends Error {
  constructor(message = 'Not found') {
    super(message);
    this.name = 'NotFoundError';
  }
}

const MANIFEST_PATH = 'project.json';
const MANUSCRIPT = 'manuscript/';
const manuscriptPath = (id: string) => `${MANUSCRIPT}${id}.md`;
const trashPath = (id: string) => `trash/${id}.md`;
const now = () => new Date().toISOString();

export class ProjectStore {
  readonly db: InkDb;

  constructor(dbName = 'inkcomplete') {
    this.db = new InkDb(dbName);
  }

  /** Runs a transaction; Dexie wraps errors thrown inside it, so unwrap our own NotFoundError. */
  private async tx(mode: 'rw', tables: Table[], fn: () => Promise<void>): Promise<void> {
    try {
      await this.db.transaction(mode, tables, fn);
    } catch (e) {
      const inner = (e as { inner?: unknown }).inner;
      throw inner instanceof NotFoundError ? inner : e;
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
    await this.tx('rw', [db.projects, db.files, db.sceneIndex], async () => {
      await db.files.where('projectId').equals(projectId).delete();
      await db.sceneIndex.where('projectId').equals(projectId).delete();
      await db.projects.delete(projectId);
    });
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

  async listFiles(projectId: string): Promise<{ path: string; text: string }[]> {
    const rows = await this.db.files.where('projectId').equals(projectId).toArray();
    return rows.map(({ path, text }) => ({ path, text }));
  }

  async writeRawFile(projectId: string, path: string, text: string): Promise<void> {
    await this.tx('rw', [this.db.files, this.db.sceneIndex], async () => {
      await this.putFile(projectId, path, text);
    });
  }

  async createScene(projectId: string, parentId: string | null, title: string): Promise<SceneMeta> {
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
    };
    await this.tx('rw', [this.db.projects, this.db.files, this.db.sceneIndex], async () => {
      const m = await this.loadManifest(projectId);
      await this.putFile(projectId, manuscriptPath(meta.id), serializeSceneFile(meta, ''));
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

  async readScene(projectId: string, sceneId: string): Promise<{ meta: SceneMeta; body: string }> {
    const row = await this.db.files.get([projectId, manuscriptPath(sceneId)]);
    if (!row) throw new NotFoundError(`Scene ${sceneId} not found`);
    const parsed = parseSceneFile(row.text);
    if (!parsed.meta.id) parsed.meta.id = sceneId;
    return parsed;
  }

  async writeScene(projectId: string, meta: SceneMeta, body: string): Promise<void> {
    const stamped = { ...meta, updated: now() };
    await this.tx('rw', [this.db.projects, this.db.files, this.db.sceneIndex], async () => {
      // Refuse to resurrect a trashed scene or write into a deleted project.
      if (!(await this.db.projects.get(projectId))) throw new NotFoundError(`Project ${projectId} not found`);
      if (!(await this.db.files.get([projectId, manuscriptPath(meta.id)]))) {
        throw new NotFoundError(`Scene ${meta.id} not found`);
      }
      await this.putFile(projectId, manuscriptPath(meta.id), serializeSceneFile(stamped, body));
      await this.db.projects.update(projectId, { updated: stamped.updated });
    });
  }

  async sceneIndex(projectId: string): Promise<SceneIndexEntry[]> {
    const rows = await this.db.sceneIndex.where('projectId').equals(projectId).toArray();
    return rows.map(({ projectId: _p, ...entry }) => entry);
  }

  async trash(projectId: string, nodeId: string): Promise<void> {
    const { db } = this;
    await this.tx('rw', [db.projects, db.files, db.sceneIndex], async () => {
      const m = await this.loadManifest(projectId);
      const found = findNode(m.binder, nodeId);
      if (!found) return;
      const ids = found.node.type === 'scene' ? [found.node.id] : sceneIds(found.node.children);
      for (const id of ids) {
        const row = await db.files.get([projectId, manuscriptPath(id)]);
        if (row) await this.putFile(projectId, trashPath(id), row.text);
        await db.files.delete([projectId, manuscriptPath(id)]);
        await db.sceneIndex.delete([projectId, id]);
      }
      await this.putManifest(projectId, { ...m, binder: removeNode(m.binder, nodeId).tree });
    });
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

  /** The single write path: marks dirty, bumps localRev, leaves remoteRev alone, refreshes the scene index. */
  private async putFile(projectId: string, path: string, text: string): Promise<void> {
    const prev = await this.db.files.get([projectId, path]);
    const row: FileRow = {
      projectId,
      path,
      text,
      localRev: (prev?.localRev ?? 0) + 1,
      remoteRev: prev?.remoteRev ?? null,
      dirty: true,
    };
    await this.db.files.put(row);
    if (path.startsWith(MANUSCRIPT) && path.endsWith('.md')) {
      const id = path.slice(MANUSCRIPT.length, -3);
      const { meta, body } = parseSceneFile(text);
      const entry: SceneIndexRow = {
        projectId,
        id,
        title: meta.title,
        synopsis: meta.synopsis,
        status: meta.status,
        pov: meta.pov,
        words: countWords(body),
      };
      await this.db.sceneIndex.put(entry);
    }
  }
}
