import { unzipSync, zipSync, strFromU8, strToU8 } from 'fflate';
import type { ProjectStore } from '../store/projectStore';
import { InvalidProjectError, parseManifest } from '../project/manifest';
import { parseSceneFile, serializeSceneFile } from '../project/sceneFile';
import { newId } from '../project/ids';
import type { BinderNode, SceneMeta } from '../project/types';

const MANIFEST_PATH = 'project.json';
const ID_RE = /^[a-z0-9]{12}$/;
const IMPORTABLE_RE = /^(manuscript|bible|trash)\/([a-z0-9]{12})\.(md|fountain)$/;
const MAX_UNCOMPRESSED_BYTES = 200 * 1024 * 1024;
const MAX_ENTRIES = 20_000;

/** Zips every file of a project (project.json first). Only path and text are exported, never store bookkeeping. */
export async function exportZip(store: ProjectStore, projectId: string): Promise<Uint8Array> {
  await store.loadManifest(projectId); // throws NotFoundError for an unknown project
  const files = (await store.listFiles(projectId)).sort((a, b) =>
    a.path === MANIFEST_PATH ? -1 : b.path === MANIFEST_PATH ? 1 : a.path < b.path ? -1 : a.path > b.path ? 1 : 0,
  );
  const entries: Record<string, Uint8Array> = {};
  for (const { path, text } of files) entries[path] = strToU8(text);
  return zipSync(entries);
}

function checkBinder(nodes: unknown, seen: Set<string>): asserts nodes is BinderNode[] {
  if (!Array.isArray(nodes)) throw new InvalidProjectError('Invalid binder');
  for (const n of nodes as unknown[]) {
    if (typeof n !== 'object' || n === null) throw new InvalidProjectError('Invalid binder');
    const node = n as Record<string, unknown>;
    if (typeof node.id !== 'string' || !ID_RE.test(node.id)) throw new InvalidProjectError('Invalid binder id');
    if (seen.has(node.id)) throw new InvalidProjectError('Duplicate binder id');
    seen.add(node.id);
    if (node.type === 'folder') {
      if (typeof node.title !== 'string') throw new InvalidProjectError('Invalid binder folder');
      checkBinder(node.children, seen);
    } else if (node.type !== 'scene') {
      throw new InvalidProjectError('Invalid binder node');
    }
  }
}

function collectSceneIds(nodes: BinderNode[], out: string[] = []): string[] {
  for (const n of nodes) {
    if (n.type === 'scene') out.push(n.id);
    else collectSceneIds(n.children, out);
  }
  return out;
}

/** Name of the single top-level directory wrapping every entry, or '' when there is none. */
function wrapperPrefix(names: string[]): string {
  const real = names.filter((n) => !n.endsWith('/') && !n.startsWith('__MACOSX/'));
  if (real.length === 0) return '';
  const first = real[0].split('/')[0];
  return real.every((n) => n.includes('/') && n.split('/')[0] === first) ? `${first}/` : '';
}

function readZip(bytes: Uint8Array): Map<string, string> {
  // Pass 1: read only the zip directory, enforcing limits on declared sizes before anything is inflated.
  const names: string[] = [];
  let total = 0;
  try {
    unzipSync(bytes, {
      filter: (f) => {
        names.push(f.name);
        total += f.originalSize;
        if (names.length > MAX_ENTRIES) throw new InvalidProjectError('Zip has too many entries');
        if (total > MAX_UNCOMPRESSED_BYTES) throw new InvalidProjectError('Zip is too large');
        return false;
      },
    });
  } catch (e) {
    if (e instanceof InvalidProjectError) throw e;
    throw new InvalidProjectError('Not a readable zip file');
  }

  const prefix = wrapperPrefix(names);
  const wanted = new Map<string, string>(); // zip name -> project path
  for (const name of names) {
    if (!name.startsWith(prefix)) continue;
    const path = name.slice(prefix.length);
    if (path === MANIFEST_PATH || IMPORTABLE_RE.test(path)) wanted.set(name, path);
  }

  // Pass 2: inflate only the entries we import.
  let raw: Record<string, Uint8Array>;
  try {
    raw = unzipSync(bytes, { filter: (f) => wanted.has(f.name) });
  } catch {
    throw new InvalidProjectError('Zip file is corrupt');
  }
  const files = new Map<string, string>();
  for (const [name, data] of Object.entries(raw)) files.set(wanted.get(name)!, strFromU8(data));
  return files;
}

/** Imports a project zip as a new project and returns its new id. Creates nothing if the zip is invalid. */
export async function importZip(store: ProjectStore, bytes: Uint8Array): Promise<string> {
  const files = readZip(bytes);

  const manifestText = files.get(MANIFEST_PATH);
  if (manifestText === undefined) throw new InvalidProjectError('project.json is missing');
  const manifest = parseManifest(manifestText);
  checkBinder(manifest.binder, new Set());

  // Prepare every file before the first write.
  const toWrite: { path: string; text: string }[] = [];
  for (const [path, text] of files) {
    if (path === MANIFEST_PATH) continue;
    const m = IMPORTABLE_RE.exec(path)!;
    if (m[3] === 'md') {
      const { meta, body } = parseSceneFile(text);
      toWrite.push({ path, text: meta.id === m[2] ? text : serializeSceneFile({ ...meta, id: m[2] }, body) });
    } else {
      toWrite.push({ path, text });
    }
  }
  for (const id of collectSceneIds(manifest.binder)) {
    const path = `manuscript/${id}.md`;
    if (files.has(path)) continue;
    const meta: SceneMeta = {
      id, title: '', synopsis: '', status: 'to-write', pov: '', place: '', wordTarget: null,
      updated: new Date().toISOString(), facts: [],
    };
    toWrite.push({ path, text: serializeSceneFile(meta, '') });
  }

  const id = newId();
  try {
    await store.saveManifest(id, { ...manifest, id });
    for (const { path, text } of toWrite) await store.writeRawFile(id, path, text);
  } catch (e) {
    await store.deleteProject(id).catch(() => undefined);
    throw e;
  }
  return id;
}
