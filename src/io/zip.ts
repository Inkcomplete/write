import { unzipSync, zipSync, strToU8 } from 'fflate';
import type { ProjectStore } from '../store/projectStore';
import { InvalidProjectError, parseManifest } from '../project/manifest';
import { hasFrontMatter, parseSceneFile, serializeSceneFile } from '../project/sceneFile';
import { isBibleText, parseBibleFile, serializeBibleFile } from '../project/bibleFile';
import { newId } from '../project/ids';
import { cardIdOf, isBiblePath, isCardTextPath, isManuscriptPath, isPicturePath, isPlotRecordPath, isSharePath, isStatsPath, isWorldRecordPath, noteIdOf, pictureExtOf, scenePath, scenePaths, splitBookPath, type BookPath } from '../project/paths';
import { pictureExtOfBytes } from '../project/pictures';
import { MAX_PICTURE_BYTES } from '../storage/types';
import type { BinderNode, SceneMeta } from '../project/types';
import { parseShareFile } from '../share/shareRecord';
import { parseCardFile, serializeCardFile } from '../world/cardFile';
import { parseWorldRecord } from '../world/records';
import { parsePlotRecord } from '../plot/records';

const MANIFEST_PATH = 'project.json';
/** The writer's settings, beside the book (never the API key: no vault file goes in a zip). */
const SETTINGS_PATH = 'settings.json';
const ID_RE = /^[a-z0-9]{12}$/;
const MAX_UNCOMPRESSED_BYTES = 200 * 1024 * 1024;
const MAX_ENTRIES = 20_000;

/** A scene, story bible entry or trash file (.md or .fountain) with an id the app could have made, or null. */
function importable(path: string): BookPath | null {
  const p = splitBookPath(path);
  return p && ID_RE.test(p.id) ? p : null;
}

/** A note event file (notes/<id>.md) with an id the app could have made (preflight F19). */
function importableNote(path: string): boolean {
  const id = noteIdOf(path);
  return id !== null && ID_RE.test(id);
}

const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/** Strict UTF-8 decode. A single leading BOM is stripped, since it would stop front matter and JSON from parsing. */
function decodeText(data: Uint8Array): string {
  let text: string;
  try {
    text = utf8.decode(data);
  } catch {
    throw new InvalidProjectError('A file in the zip is not valid UTF-8');
  }
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/**
 * A picture file (images/<id>.<ext> or trash/<id>.<ext>, preflight F24) whose bytes are what its
 * extension says and no more than a picture may hold. Anything else is skipped without a word.
 */
function importablePicture(path: string, bytes: Uint8Array): boolean {
  return bytes.byteLength <= MAX_PICTURE_BYTES && pictureExtOfBytes(bytes) === pictureExtOf(path);
}

/**
 * Zips every file of a project (project.json first). Only path and text are exported, never store
 * bookkeeping. Picture files (images/ and trash/, step 7) follow the text files as they are, stored
 * uncompressed; a book without pictures zips exactly as before. `settings` (the settings JSON) is
 * added as settings.json, so it travels with the book.
 */
export async function exportZip(store: ProjectStore, projectId: string, settings?: string): Promise<Uint8Array> {
  return (await exportZipWithReport(store, projectId, settings)).bytes;
}

/**
 * The book zip of `exportZip`, and whether the book's pictures had to be left out. The text never
 * waits on the picture database (final review I5): when it cannot be read, the zip carries the
 * text alone, and `picturesLeftOut` is true for a book that has held pictures (one that never did
 * zips exactly as before, and nothing is said).
 */
export async function exportZipWithReport(
  store: ProjectStore,
  projectId: string,
  settings?: string,
): Promise<{ bytes: Uint8Array; picturesLeftOut: boolean }> {
  const manifest = await store.loadManifest(projectId); // throws NotFoundError for an unknown project
  const files = (await store.listFiles(projectId)).sort((a, b) =>
    a.path === MANIFEST_PATH ? -1 : b.path === MANIFEST_PATH ? 1 : a.path < b.path ? -1 : a.path > b.path ? 1 : 0,
  );
  const entries: Record<string, Uint8Array | [Uint8Array, { level: 0 }]> = {};
  for (const { path, text } of files) entries[path] = strToU8(text);
  let picturesLeftOut = false;
  try {
    for (const { path, bytes } of await store.pictureFiles(projectId)) entries[path] = [bytes, { level: 0 }];
  } catch (e) {
    console.error(e); // the picture database is out of reach: the text is zipped without the pictures
    picturesLeftOut = manifest.pictures !== undefined || manifest.cover !== undefined;
  }
  if (settings !== undefined) entries[SETTINGS_PATH] = strToU8(settings);
  return { bytes: zipSync(entries), picturesLeftOut };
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

/**
 * The book's files by path, settings.json (null when absent) apart from them, and (with
 * `withPictures`) the picture files, as bytes.
 */
function readZip(
  bytes: Uint8Array,
  withPictures = false,
): { files: Map<string, string>; settings: string | null; pictures: Map<string, Uint8Array> } {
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
    // A word record (step 10, preflight F23): stats/<device id>.json and nothing else under stats/.
    // A share record (step 11, preflight F13): shares/<id>.md and nothing else under shares/.
    // The world (Rule the World): a card's text, a placing or a board, and nothing else under world/.
    // The storyline board (Plotris): a column, a storyline or a happening, and nothing else under plot/.
    if (
      path === MANIFEST_PATH ||
      path === SETTINGS_PATH ||
      importable(path) ||
      importableNote(path) ||
      isStatsPath(path) ||
      isSharePath(path) ||
      isCardTextPath(path) ||
      isWorldRecordPath(path) ||
      isPlotRecordPath(path) ||
      (withPictures && isPicturePath(path))
    ) {
      wanted.set(name, path);
    }
  }

  // Pass 2: inflate only the entries we import.
  let raw: Record<string, Uint8Array>;
  try {
    raw = unzipSync(bytes, { filter: (f) => wanted.has(f.name) });
  } catch {
    throw new InvalidProjectError('Zip file is corrupt');
  }
  const files = new Map<string, string>();
  const pictures = new Map<string, Uint8Array>();
  let settings: string | null = null;
  for (const [name, data] of Object.entries(raw)) {
    const path = wanted.get(name)!;
    if (isPicturePath(path)) {
      if (importablePicture(path, data)) pictures.set(path, data);
    } else if (isStatsPath(path)) {
      try {
        files.set(path, decodeText(data));
      } catch {
        // A record that is not text is counts lost, never a reason to refuse the book.
      }
    } else if (isSharePath(path)) {
      // A share record is input, not truth (F8, F13): only one this app can read, at its own path,
      // is taken; anything else there is skipped, never a reason to refuse the book.
      try {
        const text = decodeText(data);
        if (parseShareFile(path, text)) files.set(path, text);
      } catch {
        // Not text: not a record.
      }
    } else if (isWorldRecordPath(path)) {
      // A placing or a board is input, not truth: only one that reads as a record at its own path
      // (a later build's included) is taken; anything else there is skipped, never a reason to refuse the book.
      try {
        const text = decodeText(data);
        if (parseWorldRecord(path, text) !== null) files.set(path, text);
      } catch {
        // Not text: not a record.
      }
    } else if (isPlotRecordPath(path)) {
      // A record of the storyline board, as a world record: only one that reads as a record at its own path (a later build's included) is taken.
      try {
        const text = decodeText(data);
        if (parsePlotRecord(path, text) !== null) files.set(path, text);
      } catch {
        // Not text: not a record.
      }
    } else if (path !== SETTINGS_PATH) files.set(path, decodeText(data));
    else {
      try {
        settings = decodeText(data);
      } catch {
        // Unreadable settings never stop the book from opening.
      }
    }
  }
  return { files, settings, pictures };
}

/** The settings.json a zip carries, or null. Throws InvalidProjectError if it is not a readable zip. */
export function settingsInZip(bytes: Uint8Array): string | null {
  return readZip(bytes).settings;
}

/** The id the book had where the zip was made, or null if the zip has no readable project.json. */
export function bookIdInZip(bytes: Uint8Array): string | null {
  try {
    const text = readZip(bytes).files.get(MANIFEST_PATH);
    return text === undefined ? null : parseManifest(text).id;
  } catch {
    return null;
  }
}

/** Imports a project zip as a new project and returns its new id. Creates nothing if the zip is invalid. */
export async function importZip(store: ProjectStore, bytes: Uint8Array): Promise<string> {
  const { files, pictures } = readZip(bytes, true);

  const manifestText = files.get(MANIFEST_PATH);
  if (manifestText === undefined) throw new InvalidProjectError('project.json is missing');
  const manifest = parseManifest(manifestText);
  checkBinder(manifest.binder, new Set());

  // Prepare every file before the first write.
  const toWrite: { path: string; text: string }[] = [];
  const binderScenes = new Set(collectSceneIds(manifest.binder));
  for (const [path, text] of files) {
    if (path === MANIFEST_PATH) continue;
    // A note file is kept exactly as it is: the app never rewrites one, readable or not. So is a
    // device's word record: only its own device ever changes it. So is a share record that
    // read as one above: the app changes one only through the store's saveShare.
    // A world record that read as one above is kept as it is too (Rule the World).
    // So is a record of the storyline board.
    if (importableNote(path) || isStatsPath(path) || isSharePath(path) || isWorldRecordPath(path) || isPlotRecordPath(path)) {
      toWrite.push({ path, text });
      continue;
    }
    // A card's text is rewritten only when its front-matter id is not its file's, as an entry is.
    const cardId = cardIdOf(path);
    if (cardId !== null) {
      const { meta, body } = parseCardFile(text);
      toWrite.push({ path, text: meta.id === cardId ? text : serializeCardFile({ ...meta, id: cardId }, body) });
      continue;
    }
    const { area, id: fileId, ext } = importable(path)!;
    // A Fountain file in bible/ is not one the app writes: it is kept as it is. So is a stray one in
    // a novel (not in its binder) with no front matter: the novel never shows it (1A review M6).
    const stray = ext === 'fountain' && manifest.kind !== 'screenplay' && !binderScenes.has(fileId) && !hasFrontMatter(text);
    if ((ext === 'md' || area !== 'bible') && !stray) {
      try {
        // The file name is the id. A story bible entry (in bible/, or one in the trash) is
        // rewritten as an entry, a scene (.md or .fountain) as a scene.
        if (ext === 'md' && (area === 'bible' || (area === 'trash' && isBibleText(text)))) {
          const { meta, body } = parseBibleFile(text);
          toWrite.push({ path, text: meta.id === fileId ? text : serializeBibleFile({ ...meta, id: fileId }, body) });
        } else {
          const { meta, body } = parseSceneFile(text);
          toWrite.push({ path, text: meta.id === fileId ? text : serializeSceneFile({ ...meta, id: fileId }, body) });
        }
      } catch {
        throw new InvalidProjectError(`${path} could not be read`);
      }
    } else {
      toWrite.push({ path, text });
    }
  }
  // A scene and a story bible entry share one pending-save slot per id: never both with the same id.
  const sceneIdsInZip = new Set(collectSceneIds(manifest.binder));
  for (const path of files.keys()) if (isManuscriptPath(path)) sceneIdsInZip.add(importable(path)!.id);
  for (const path of files.keys()) {
    if (isBiblePath(path) && sceneIdsInZip.has(importable(path)!.id)) {
      throw new InvalidProjectError(`${path} has the same id as a scene`);
    }
  }
  // A binder scene with no file gets an empty one of the book's kind, unless it has a file of either kind.
  for (const id of collectSceneIds(manifest.binder)) {
    if (scenePaths(id).some((p) => files.has(p))) continue;
    const path = scenePath(manifest.kind, id);
    const meta: SceneMeta = {
      id, title: '', synopsis: '', status: 'to-write', pov: '', place: '', wordTarget: null,
      updated: new Date().toISOString(), facts: [], factsEdited: [],
    };
    toWrite.push({ path, text: serializeSceneFile(meta, '') });
  }

  const id = newId();
  try {
    // Picture bytes before the list that names them (constraint 1).
    for (const [path, data] of pictures) await store.writePictureFile(id, path, data);
    await store.saveManifest(id, { ...manifest, id });
    for (const { path, text } of toWrite) await store.writeRawFile(id, path, text);
  } catch (e) {
    await store.deleteProject(id).catch(() => undefined);
    throw e;
  }
  return id;
}
