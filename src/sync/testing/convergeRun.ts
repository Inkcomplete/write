// The seeded random run that the syncEngine.converge*.test.ts files repeat over each storage and build.
import { ProjectStore } from '../../store/projectStore';
import { type MemoryBacking } from '../../storage/memoryProvider';
import { AuthRequiredError, OfflineError } from '../../storage/types';
import { moveNode, sceneIds } from '../../project/binder';
import type { BinderNode } from '../../project/types';
import { LABEL_COLOURS } from '../../project/types';
import { labelsOf } from '../../project/manifest';
import type { StorageProvider } from '../../storage/types';
import * as before from './engineBeforePictures';
import { syncOnceBeforeTrash } from './picturePhaseBeforeTrash';
import { filesOfNote, foldNotes, goneOf, isForGood } from '../../notes/fold';
import { parseNoteFile } from '../../notes/noteFile';
import { POSTIT_COLOURS, type NoteEvent, type NoteTarget } from '../../notes/types';
import { isNotePath, isPicturePath, noteIdOf, picturePath, pictureTrashPath } from '../../project/paths';
import { picturesOf } from '../../project/manifest';
import { detailsOf, type DetailKey } from '../../project/details';
import { pictureDigest } from '../../store/picturesDb';
import { parseStats, statsPath, type StatsFile } from '../../goals/stats';
import { isSharePath, isStatsPath, sharePath } from '../../project/paths';
import { hasActiveLink, parseShareFile } from '../../share/shareRecord';
import type { ShareRecord } from '../../share/types';
import { countWords } from './countWords';
import { resolve, TestProvider, type Hooked, type RemotePictures, type RemoteFiles, type ConvergeStorage, TestS3Provider, twoDevicesOn, sorted, row, binderScenes } from './syncHarness';

/** Every folder id in a binder, at any depth. */
function folderIdsOf(nodes: BinderNode[]): string[] {
  return nodes.flatMap((n) => (n.type === 'folder' ? [n.id, ...folderIdsOf(n.children)] : []));
}

/** mulberry32: a small seeded generator, so a failure can be replayed. */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * One seeded run: random edits, creates, trashes and moves on both devices; each sync may get
 * a provider failure at a random call (before or after the change lands) and a store edit in
 * the middle of the pass. Then conflicts are resolved by a fixed rule and both devices sync
 * until quiet. Returns a description of the first broken promise, or null.
 */
export async function convergeRun(...args: Parameters<typeof run>): Promise<string | null> {
  // The record phase logs what it swallows (a record never fails a pass). The failures this run
  // injects are expected there: they are kept out of the test output; anything else is printed.
  const real = console.error;
  const injected = (e: unknown) => (e instanceof OfflineError || e instanceof AuthRequiredError) && (e.message === 'x' || e.message === 'picture');
  console.error = (...a: unknown[]) => {
    if (!injected(a[0])) real(...a);
  };
  try {
    return await run(...args);
  } finally {
    console.error = real;
  }
}

async function run(
  seed: number,
  kind: 'novel' | 'screenplay' = 'novel',
  storage?: ConvergeStorage,
  withPictures = false,
  /**
   * Device B syncs as an older build does and does nothing from the Trash screen: `true` is the
   * engine frozen before step 7 (it knows no pictures); `'step7'` is today's text pass with the
   * picture phase frozen as step 7 shipped it (it knows pictures, and none of the picture trash's rules).
   */
  olderB: boolean | 'step7' = false,
): Promise<string | null> {
  // A scene's file in this run's book: manuscript/<id>.md in a novel, manuscript/<id>.fountain in a screenplay.
  const scenePath = (sceneId: string) => `manuscript/${sceneId}.${kind === 'screenplay' ? 'fountain' : 'md'}`;
  const rand = prng(seed);
  const pick = <T,>(list: T[]): T => list[Math.floor(rand() * list.length)]!;
  const over = storage?.make();
  const memory: MemoryBacking = new Map();
  const { A, B, id, ref, sync: syncNow, remoteFiles: allRemoteFiles } = over
    ? await twoDevicesOn(over.provider, over.remote, 3, kind)
    : await twoDevicesOn(() => new TestProvider(memory), (r) => memory.get(r.id)!.files as RemoteFiles, 3, kind);
  const sync = (d: { store: ProjectStore; provider: StorageProvider }) =>
    olderB && d === B ? (olderB === 'step7' ? syncOnceBeforeTrash(d.store, d.provider, id) : before.syncOnce(d.store, d.provider, id)) : syncNow(d);
  /** The book's text files in the storage (a picture file is never text). */
  const remoteFiles = (): RemoteFiles => {
    const all = allRemoteFiles();
    if (over) return all;
    const paths = () => [...all.keys()].filter((p) => !isPicturePath(p));
    return {
      keys: paths,
      get: (path) => all.get(path),
      delete: (path) => all.delete(path),
      *[Symbol.iterator]() {
        for (const path of paths()) yield [path, all.get(path)!] as [string, { text: string; revision: string }];
      },
    };
  };
  const remotePictures: RemotePictures = over
    ? over.pictures(ref)
    : (() => {
        const files = memory.get(ref.id)!.files;
        return {
          paths: () => [...files.keys()].filter(isPicturePath),
          bytes: (path) => files.get(path)?.bytes,
          revision: (path) => files.get(path)?.revision,
          put: (path, bytes) => void files.set(path, { text: '', bytes: bytes.slice(), revision: crypto.randomUUID(), modified: new Date().toISOString() }),
          delete: (path) => void files.delete(path),
        };
      })();
  type Device = { store: ProjectStore; provider: Hooked };
  const name = (d: Device) => (d === A ? 'A' : 'B');
  /** Bodies written and not yet superseded on their own device or deliberately discarded. */
  const live = new Set(['Opening words of scene 1.', 'Opening words of scene 2.', 'Opening words of scene 3.']);
  const log: string[] = [];
  /**
   * Per story bible entry: which devices edited it, which trashed it, and whether its file was
   * removed from the storage by hand or had a write or removal whose answer was lost.
   */
  const entryOps = new Map<string, { edited: Set<string>; trashed: Set<string>; unclear: boolean }>();
  const opsOf = (entryId: string) => {
    if (!entryOps.has(entryId)) entryOps.set(entryId, { edited: new Set(), trashed: new Set(), unclear: false });
    return entryOps.get(entryId)!;
  };
  const entryOfPath = (path: string | undefined) => (path && /^(?:bible|trash)\/(.+)\.md$/.exec(path)?.[1]) || null;
  /** Plot grid notes written and not yet replaced or removed on the device that wrote them: scene and writer. */
  const liveCells = new Map<string, { scene: string; by: string }>();
  const forgetCells = (text: string | undefined) => {
    for (const t of text?.match(/C\d+_\d+_[AB]/g) ?? []) liveCells.delete(t);
  };
  /**
   * Per plot line: the devices that removed it, those that renamed it or wrote a note in it, and
   * whether a project.json holding it was written with its answer lost (the device then takes its
   * own earlier push for the other device's change, as for story bible entries).
   */
  const lineOps = new Map<string, { removed: Set<string>; touched: Set<string>; unclear: boolean }>();
  const lineOpsOf = (line: string) => {
    if (!lineOps.has(line)) lineOps.set(line, { removed: new Set(), touched: new Set(), unclear: false });
    return lineOps.get(line)!;
  };
  /**
   * Labels and complete marks. Per chapter mark (`folder|label` or `folder|done`) and per scene: the
   * devices that changed it and the last value. Per label: the devices that removed it (with the
   * chapters that carried it there and then) and those that renamed or recoloured it. Per scene
   * file: the devices that wrote it. A project.json or scene file written with its answer lost
   * leaves the marks it holds unclear (the device takes its own earlier push for the other's change).
   */
  const markOps = new Map<string, { by: Set<string>; last: boolean | string }>();
  /** Folders trashed, by the devices that trashed them. */
  const foldersRemoved = new Map<string, Set<string>>();
  /** Per section removed: who removed it, and the marks it carried on that device then. */
  const sectionRemovals = new Map<string, { by: string; done: boolean; labels: Set<string> }[]>();
  /** Per scene: the devices that moved it in the binder. */
  const movers = new Map<string, Set<string>>();
  const movedScene = (sceneId: string, d: Device) => movers.set(sceneId, (movers.get(sceneId) ?? new Set()).add(name(d)));
  /** Marks some device took off (a label unticked, complete unmarked). */
  const offOps = new Set<string>();
  const markOf = (key: string, d: Device, value: boolean | string) => {
    if (value === false) offOps.add(key);
    const ops = markOps.get(key) ?? { by: new Set<string>(), last: false };
    markOps.set(key, { by: ops.by.add(name(d)), last: value });
  };
  const labelRemovals = new Map<string, { by: string; seen: Set<string> }[]>();
  const labelTouched = new Map<string, Set<string>>();
  const sceneWriters = new Map<string, Set<string>>();
  const wroteScene = (sceneId: string, d: Device) => sceneWriters.set(sceneId, (sceneWriters.get(sceneId) ?? new Set()).add(name(d)));
  /** Scenes whose text was edited or that were trashed (anything but a mark, after creation). */
  const textChanged = new Set<string>();
  /** Scene files that were ever in conflict. */
  const conflicted = new Set<string>();
  const noteConflicts = async (d: Device) => {
    for (const c of await d.store.listConflicts(id)) conflicted.add(c.path);
  };
  let manifestUnclear = false;
  const unclearScenes = new Set<string>();
  for (const d of [A, B])
    d.provider.onLost = (path, text) => {
      const scene = /^manuscript\/(.+)\.(?:md|fountain)$/.exec(path)?.[1];
      if (scene) unclearScenes.add(scene);
      if (path !== 'project.json') return;
      log.push(`LOST ${name(d)} project.json`);
      manifestUnclear = true;
      for (const line of JSON.parse(text).plotLines as { id: string }[]) lineOpsOf(line.id).unclear = true;
    };
  /** Per scene: the devices that set or cleared its beat, and the last choice made. */
  const beatOps = new Map<string, { by: Set<string>; last: string | null }>();
  /** Per scene: the devices that trashed it, and the notes the trashing device had for it then. */
  const trashOps = new Map<string, { by: Set<string>; seen: Set<string> }>();
  const clashesSeen: string[] = [];
  let uid = 0;
  const fail = (what: string) => `seed ${seed}: ${what}\n  ${log.slice(-Number(process.env.LOGLINES ?? 25)).join('\n  ')}`;

  /** A label or complete-mark change: on the book's labels, a chapter or a scene. */
  const markOp = async (d: Device, tag: string, scenes: string[]) => {
    const m = await d.store.loadManifest(id);
    const labels = labelsOf(m).map((l) => l.id);
    const folders = m.binder.flatMap((n) => (n.type === 'folder' ? [n] : []));
    const p = rand();
    if (p < 0.08 || !labels.length) {
      const l = await d.store.addLabel(id, `Lab${uid++}`);
      log.push(`${tag}${name(d)} label add ${l.id}`);
    } else if (p < 0.16) {
      const l = pick(labels);
      if (rand() < 0.5) await d.store.renameLabel(id, l, `Lab${uid++}`);
      else await d.store.setLabelColour(id, l, pick([...LABEL_COLOURS]));
      labelTouched.set(l, (labelTouched.get(l) ?? new Set()).add(name(d)));
      log.push(`${tag}${name(d)} label change ${l}`);
    } else if (p < 0.22) {
      const l = pick(labels);
      const seen = new Set(folders.filter((f) => f.labels?.includes(l) || f.labelNotes?.[l]).map((f) => f.id));
      labelRemovals.set(l, [...(labelRemovals.get(l) ?? []), { by: name(d), seen }]);
      await d.store.removeLabel(id, l);
      log.push(`${tag}${name(d)} label remove ${l} seen ${[...seen]}`);
    } else if (p < 0.3 || (!folders.length && p < 0.6)) {
      const f = await d.store.createFolder(id, null, `Ch${uid++}`, 'chapter');
      log.push(`${tag}${name(d)} folder add ${f}`);
    } else if (p < 0.6) {
      const f = pick(folders);
      const q = rand();
      if (q < 0.6) {
        const [l, on] = [pick(labels), rand() < 0.7];
        await d.store.setLabel(id, f.id, l, on);
        markOf(`${f.id}|${l}`, d, on);
        log.push(`${tag}${name(d)} folder label ${f.id} ${l} ${on}`);
      } else if (q < 0.85) {
        const done = rand() < 0.6;
        await d.store.setDone(id, f.id, done);
        markOf(`${f.id}|done`, d, done);
        log.push(`${tag}${name(d)} folder done ${f.id} ${done}`);
      } else {
        const l = pick(labels);
        const text = rand() < 0.2 ? '' : `LN${uid++}${name(d)}`;
        await d.store.setFolderLabelNote(id, f.id, l, text);
        labelTouched.set(l, (labelTouched.get(l) ?? new Set()).add(name(d)));
        log.push(`${tag}${name(d)} folder note ${f.id} ${l} ${text}`);
      }
    } else if (scenes.length) {
      const sceneId = pick(scenes);
      const before = (await d.store.readScene(id, sceneId)).body;
      if (rand() < 0.6) {
        const [l, on] = [pick(labels), rand() < 0.7];
        await d.store.setLabel(id, sceneId, l, on);
        markOf(`${sceneId}|${l}`, d, on);
        log.push(`${tag}${name(d)} scene label ${sceneId} ${l} ${on}`);
      } else {
        const done = rand() < 0.6;
        await d.store.setDone(id, sceneId, done);
        markOf(`${sceneId}|done`, d, done);
        log.push(`${tag}${name(d)} scene done ${sceneId} ${done}`);
      }
      wroteScene(sceneId, d);
      const after = (await d.store.readScene(id, sceneId)).body;
      if (after !== before) throw new Error(`a mark changed the text of ${sceneId}`);
    }
  };

  /** Per scene: the devices that set its page kind (scene or note page) and the last choice. */
  const pageOps = new Map<string, { by: Set<string>; last: boolean }>();
  const sectionsMade = new Set<string>();
  /** Sections: created, scenes moved into and out of them, removed; and scenes turned into note pages and back. */
  const sectionOp = async (d: Device, tag: string, scenes: string[]) => {
    const m = await d.store.loadManifest(id);
    const folders: Extract<BinderNode, { type: 'folder' }>[] = [];
    const walk = (nodes: BinderNode[]) =>
      nodes.forEach((n) => {
        if (n.type === 'folder') {
          folders.push(n);
          walk(n.children);
        }
      });
    walk(m.binder);
    const sections = folders.filter((f) => f.level === 'section');
    const chapters = folders.filter((f) => f.level === 'chapter');
    const p = rand();
    if (p < 0.25 || (!sections.length && p < 0.7)) {
      const parent = pick([null, ...chapters.map((c) => c.id)]);
      const sec = await d.store.createFolder(id, parent, `Sec${uid++}`, 'section');
      sectionsMade.add(sec);
      log.push(`${tag}${name(d)} section add ${sec} in ${parent}`);
    } else if (p < 0.55 && scenes.length) {
      const sceneId = pick(scenes);
      const to = rand() < 0.65 && sections.length ? pick(sections).id : pick([null, ...chapters.map((c) => c.id)]);
      await d.store.updateBinder(id, (b) => moveNode(b, sceneId, to, Math.floor(rand() * 3)));
      movedScene(sceneId, d);
      log.push(`${tag}${name(d)} scene ${sceneId} into ${to}`);
    } else if (p < 0.65 && sections.length) {
      const sec = pick(sections);
      const cells = Object.entries((await d.store.loadManifest(id)).cells);
      for (const sceneId of sceneIds(sec.children)) {
        const ops = trashOps.get(sceneId) ?? { by: new Set<string>(), seen: new Set<string>() };
        // As for a scene trashed alone: the notes the remover had for it then were seen.
        for (const [key, text] of cells) if (key.startsWith(`${sceneId}:`)) for (const t of text.match(/C\d+_\d+_[AB]/g) ?? []) ops.seen.add(t);
        trashOps.set(sceneId, { by: ops.by.add(name(d)), seen: ops.seen });
        wroteScene(sceneId, d);
        textChanged.add(sceneId);
      }
      await d.store.trash(id, sec.id);
      foldersRemoved.set(sec.id, (foldersRemoved.get(sec.id) ?? new Set<string>()).add(name(d)));
      sectionRemovals.set(sec.id, [...(sectionRemovals.get(sec.id) ?? []), { by: name(d), done: sec.done === true, labels: new Set(sec.labels ?? []) }]);
      log.push(`${tag}${name(d)} section remove ${sec.id}`);
    } else if (scenes.length) {
      const sceneId = pick(scenes);
      const note = rand() < 0.6;
      const before = (await d.store.readScene(id, sceneId)).body;
      await d.store.setPageKind(id, sceneId, note ? 'note' : 'text');
      const ops = pageOps.get(sceneId) ?? { by: new Set<string>(), last: false };
      pageOps.set(sceneId, { by: ops.by.add(name(d)), last: note });
      wroteScene(sceneId, d);
      textChanged.add(sceneId); // a page change is a real difference (ruling 10A-1): it may conflict
      if ((await d.store.readScene(id, sceneId)).body !== before) throw new Error(`turning ${sceneId} into a note page changed its text`);
      log.push(`${tag}${name(d)} page ${sceneId} ${note ? 'note' : 'text'}`);
    }
  };

  const randomOp = async (d: Device, tag = '') => {
    const have = new Set((await d.store.listFiles(id)).map((f) => f.path));
    const scenes = (await binderScenes(d, id)).filter((s) => have.has(scenePath(s)));
    const entries = (await d.store.bibleIndex(id)).map((e) => e.id);
    if (rand() < 0.2) return markOp(d, tag, scenes);
    if (rand() < 0.15) return sectionOp(d, tag, scenes);
    if (rand() < 0.25) {
      // The plot grid: plot lines, cells, the beat template and beats, all in project.json.
      const m = await d.store.loadManifest(id);
      const lines = m.plotLines.map((l) => l.id);
      const p = rand();
      if (p < 0.15 || !lines.length) {
        const line = await d.store.addPlotLine(id, `L${uid++}`);
        log.push(`${tag}${name(d)} plot add ${line.id}`);
      } else if (p < 0.25) {
        const line = pick(lines);
        await d.store.renamePlotLine(id, line, `L${uid++}`);
        lineOpsOf(line).touched.add(name(d));
        log.push(`${tag}${name(d)} plot rename ${line}`);
      } else if (p < 0.32) {
        const line = pick(lines);
        const to = Math.floor(rand() * lines.length);
        await d.store.movePlotLine(id, line, to);
        log.push(`${tag}${name(d)} plot move ${line} ${to}`);
      } else if (p < 0.4) {
        const line = pick(lines);
        for (const [key, text] of Object.entries(m.cells)) if (key.endsWith(`:${line}`)) forgetCells(text);
        await d.store.removePlotLine(id, line);
        lineOpsOf(line).removed.add(name(d));
        log.push(`${tag}${name(d)} plot remove ${line}`);
      } else if (p < 0.8 && scenes.length) {
        const [sceneId, line] = [pick(scenes), pick(lines)];
        const key = `${sceneId}:${line}`;
        const old = m.cells[key];
        const text = rand() < 0.15 ? '' : `C${seed}_${uid++}_${name(d)}`;
        await d.store.setCell(id, sceneId, line, text);
        forgetCells(old);
        if (text) {
          liveCells.set(text, { scene: sceneId, by: name(d) });
          lineOpsOf(line).touched.add(name(d));
        }
        log.push(`${tag}${name(d)} cell ${key} ${JSON.stringify(old)} -> ${text}`);
      } else if (p < 0.88) {
        const template = pick([null, 'three-acts', 'save-the-cat', 'heros-journey'] as const);
        await d.store.setBeatTemplate(id, template);
        log.push(`${tag}${name(d)} beat template ${template}`);
      } else if (scenes.length) {
        const sceneId = pick(scenes);
        const beat = pick([null, 'setup', 'midpoint', 'climax']);
        await d.store.setBeat(id, sceneId, beat);
        const ops = beatOps.get(sceneId) ?? { by: new Set<string>(), last: null };
        beatOps.set(sceneId, { by: ops.by.add(name(d)), last: beat });
        log.push(`${tag}${name(d)} beat ${sceneId} ${beat}`);
      }
      return;
    }
    if (rand() < 0.3) {
      // A story bible entry: created, edited or trashed.
      const b = rand();
      if (b < 0.3 || !entries.length) {
        const e = await d.store.createBibleEntry(id, pick(['character', 'place', 'note', 'research'] as const), 'Entry');
        const text = `BN${seed}_${uid++}_${name(d)}.`;
        await d.store.writeBibleEntry(id, e, text);
        live.add(text);
        log.push(`${tag}${name(d)} bible create ${e.id} ${text}`);
      } else if (b < 0.8) {
        const entryId = pick(entries);
        const { meta, body: old } = await d.store.readBibleEntry(id, entryId);
        const text = `BW${seed}_${uid++}_${name(d)}.`;
        await d.store.writeBibleEntry(id, meta, text);
        live.delete(old);
        live.add(text);
        opsOf(entryId).edited.add(name(d));
        log.push(`${tag}${name(d)} bible edit ${entryId} ${old} -> ${text}`);
      } else {
        const entryId = pick(entries);
        await d.store.trashBibleEntry(id, entryId);
        opsOf(entryId).trashed.add(name(d));
        log.push(`${tag}${name(d)} bible trash ${entryId}`);
      }
      return;
    }
    const r = rand();
    if (r < 0.45 && scenes.length) {
      const sceneId = pick(scenes);
      const { meta, body: old } = await d.store.readScene(id, sceneId);
      const text = `W${seed}_${uid++}_${name(d)}.`;
      await d.store.writeScene(id, meta, text);
      wroteScene(sceneId, d);
      textChanged.add(sceneId);
      live.delete(old);
      live.add(text);
      log.push(`${tag}${name(d)} edit ${sceneId} ${old} -> ${text}`);
    } else if (r < 0.6) {
      const s = await d.store.createScene(id, null, 'New');
      const text = `N${seed}_${uid++}_${name(d)}.`;
      await d.store.writeScene(id, s, text);
      wroteScene(s.id, d);
      live.add(text);
      log.push(`${tag}${name(d)} create ${s.id} ${text}`);
    } else if (r < 0.8 && scenes.length > 1) {
      const sceneId = pick(scenes);
      const cellsBefore = Object.entries((await d.store.loadManifest(id)).cells)
        .filter(([key]) => key.startsWith(`${sceneId}:`))
        .map(([, text]) => text)
        .join('\n');
      const ops = trashOps.get(sceneId) ?? { by: new Set<string>(), seen: new Set<string>() };
      ops.by.add(name(d));
      for (const t of cellsBefore.match(/C\d+_\d+_[AB]/g) ?? []) ops.seen.add(t);
      trashOps.set(sceneId, ops);
      await d.store.trash(id, sceneId);
      wroteScene(sceneId, d);
      textChanged.add(sceneId);
      log.push(`${tag}${name(d)} trash ${sceneId}`);
    } else if (scenes.length > 1) {
      const sceneId = pick(scenes);
      await d.store.updateBinder(id, (b) => moveNode(b, sceneId, null, Math.floor(rand() * scenes.length)));
      movedScene(sceneId, d);
      log.push(`${tag}${name(d)} move ${sceneId}`);
    }
  };

  /**
   * Notes (step 5b): events written on either device from their own generator, so the book's
   * random run above is drawn as before. Every note, reply and edit text written is remembered.
   */
  const nrand = prng(seed + 1_000_003);
  const npick = <T,>(list: T[]): T => list[Math.floor(nrand() * list.length)]!;
  const noteTexts = new Set<string>();
  let noteUid = 0;
  let lastAt = '';
  const noteOp = async (d: Device) => {
    const eventId = `n${seed.toString(36).padStart(4, '0')}${(noteUid++).toString(36).padStart(7, '0')}`;
    // Now, or now and then the same instant as the last event (ties are settled by id).
    const at = lastAt && nrand() < 0.15 ? lastAt : new Date(Date.now() + noteUid).toISOString();
    lastAt = at;
    const base = { id: eventId, source: 'writer' as const, at, text: '' };
    const have = new Set((await d.store.listFiles(id)).map((f) => f.path));
    const scenes = (await binderScenes(d, id)).filter((sc) => have.has(scenePath(sc)));
    const target = (): NoteTarget | null => (scenes.length && nrand() < 0.7 ? { kind: 'scene', id: npick(scenes) } : null);
    const notes = foldNotes((await d.store.listNoteFiles(id)).flatMap((f) => parseNoteFile(f.path, f.text) ?? [])).filter((x) => !x.missingNote);
    const p = nrand();
    let event: NoteEvent;
    if (p < 0.25 || !notes.length) {
      event = { ...base, kind: 'note', note: eventId, target: target(), on: '', text: `NOTE${seed}_${eventId}_${name(d)}` };
    } else {
      const note = npick(notes);
      if (p < 0.4) event = { ...base, kind: 'reply', note: note.id, text: `REPLY${seed}_${eventId}_${name(d)}` };
      else if (p < 0.55) {
        const reply = note.replies.length && nrand() < 0.3 ? npick(note.replies) : null;
        const leaves = reply ? reply.leaves : note.leaves;
        event = { ...base, kind: 'edit', note: note.id, ...(reply ? { about: reply.id } : {}), base: leaves, text: `EDIT${seed}_${eventId}_${name(d)}` };
      } else if (p < 0.65) event = { ...base, kind: note.status === 'open' ? 'resolve' : 'reopen', note: note.id };
      else if (p < 0.75) event = { ...base, kind: note.trashed ? 'restore' : 'trash', note: note.id };
      else if (p < 0.9) event = { ...base, kind: 'attach', note: note.id, target: target(), on: '' };
      else event = { ...base, kind: 'colour', note: note.id, colour: npick([...POSTIT_COLOURS]) };
    }
    if (event.kind === 'restore') {
      // The words of the note as this device holds them: owed for as long as no marker names this restore (see the oracle).
      const held = (await d.store.listNoteFiles(id)).flatMap((f) => parseNoteFile(f.path, f.text) ?? []);
      restores.set(event.id, { note: event.note, texts: held.filter((e) => e.note === event.note && e.text !== '').map((e) => e.text) });
    }
    await d.store.addNoteEvent(id, event);
    if (event.text) noteTexts.add(event.text);
    written.set(event.id, event);
    log.push(`${name(d)} note ${event.kind} ${event.note} ${event.id}`);
  };

  /**
   * A note in the trash deleted for good (step 11, preflight section E), from its own generator:
   * on a device on this build, a note that is in the trash, or one moved there for it; also the
   * loose note left of a deleted note (words the deleting device had not seen). What each marker
   * names is remembered for the oracle. Not with a device on the build before pictures: such a
   * device pushes the files back for as long as it runs (src/sync/notesForGoodOlderBuild.test.ts).
   */
  const grand = prng(seed + 8_000_003);
  const forGoodDevices = olderB === true ? [] : [A, B];
  /** Every note event written in this run, by id. */
  const written = new Map<string, NoteEvent>();
  /** Every event id a marker names, and every note deleted for good. */
  const namedIds = new Set<string>();
  const deletedNotes = new Set<string>();
  /** Every note a marker is about (the note of a loose note left of a deleted note included). */
  const markedNotes = new Set<string>();
  /**
   * Each restore of a note written in this run: the note, and the words of it the restoring device
   * held then. When the note is deleted for good by a marker that does not name the restore (the
   * deleting device had not seen it), those words must be kept (fix round 1, I2).
   */
  const restores = new Map<string, { note: string; texts: string[] }>();
  /** Words a device deleted for good on purpose after they were kept: a loose note the engine made, or words left of a deleted note. No longer owed. */
  const keptThenDeleted = new Set<string>();
  const forGoodOp = async (d: Device, tag = '') => {
    const events = async () => (await d.store.listNoteFiles(id)).flatMap((f) => parseNoteFile(f.path, f.text) ?? []);
    let held = await events();
    const can = foldNotes(held).filter((x) => filesOfNote(held, x.id));
    if (!can.length) return;
    const trashed = can.filter((x) => x.trashed);
    const note = trashed.length && grand() < 0.7 ? trashed[Math.floor(grand() * trashed.length)]! : can[Math.floor(grand() * can.length)]!;
    const owner = filesOfNote(held, note.id)!.note;
    if (!note.trashed) {
      // The writer moves it to the trash first: nothing else can be deleted for good.
      const eventId = `g${seed.toString(36).padStart(4, '0')}${(noteUid++).toString(36).padStart(7, '0')}`;
      const event: NoteEvent = { id: eventId, kind: 'trash', note: owner, ...(note.missingNote ? { about: note.id } : {}), source: 'writer', at: new Date(Date.now() + noteUid).toISOString(), text: '' };
      await d.store.addNoteEvent(id, event);
      written.set(event.id, event);
      // Another device's later restore may still win: then it is not in the trash, and stays.
      held = await events();
      if (!foldNotes(held).find((x) => x.id === note.id)?.trashed) return;
    }
    // Now and then the other device restores the same note first, unseen here (fix round 1, I2):
    // the deletion still goes through, and the words that device held must be kept.
    const other = d === A ? B : A;
    if (!note.missingNote && grand() < 0.35) {
      const theirs = (await other.store.listNoteFiles(id)).flatMap((f) => parseNoteFile(f.path, f.text) ?? []);
      if (foldNotes(theirs).find((x) => x.id === note.id && !x.missingNote)?.trashed) {
        const eventId = `g${seed.toString(36).padStart(4, '0')}${(noteUid++).toString(36).padStart(7, '0')}`;
        const event: NoteEvent = { id: eventId, kind: 'restore', note: note.id, source: 'writer', at: new Date(Date.now() + noteUid).toISOString(), text: '' };
        restores.set(event.id, { note: note.id, texts: theirs.filter((e) => e.note === note.id && e.text !== '').map((e) => e.text) });
        await other.store.addNoteEvent(id, event);
        written.set(event.id, event);
        log.push(`${tag}${name(other)} note restore ${note.id} ${event.id} (unseen by ${name(d)})`);
      }
    }
    const before = new Set(held.filter(isForGood).map((e) => e.id));
    await d.store.deleteNoteForGood(id, note.id);
    const marker = (await events()).find((e) => isForGood(e) && !before.has(e.id))!;
    written.set(marker.id, marker);
    for (const gone of goneOf(marker)) {
      namedIds.add(gone);
      const event = held.find((e) => e.id === gone);
      // Deleted on purpose: a loose note the engine kept, or words left of a note already deleted for good.
      if (event && event.text !== '' && (!written.has(gone) || note.noteDeleted)) keptThenDeleted.add(event.text);
    }
    markedNotes.add(marker.note);
    if (!note.missingNote) deletedNotes.add(note.id);
    log.push(`${tag}${name(d)} note for good ${note.id} (${goneOf(marker).length} files) marker ${marker.id}`);
  };

  /**
   * Pictures (step 7): added, trashed and made the cover on either device, and changed in the
   * storage by hand, from their own generator, so the book's random run above is drawn as before.
   * The oracle: no picture's bytes are ever lost or altered. Every picture a device added is, at
   * every moment, in the storage (images/ or trash/) or on a device, byte for byte, unless someone
   * replaced its file by hand after both devices had it in step, or (step 8, constraint 6) a device
   * deleted it for good from the trash, or its trash copy was removed from the storage by hand.
   */
  const prand = prng(seed + 2_000_003);
  const ppick = <T,>(list: T[]): T => list[Math.floor(prand() * list.length)]!;
  /** digest → what it is, for every picture added on a device or put in the storage by hand. */
  const pictureBytes = new Map<string, string>();
  /** Digests whose file was replaced by hand while both devices held it in step: no longer owed. */
  const replacedByHand = new Set<string>();
  /** Digests a device deleted for good from the trash, or whose trash copy was removed from the storage by hand: no longer owed (F4, G7). */
  const deletedPictures = new Set<string>();
  /** Files put in the storage by hand that are no picture (no bytes, or other bytes): path → digest. Left alone. */
  const junk = new Map<string, string>();
  let pictureUid = 0;
  const pictureOf = (ext: 'jpg' | 'png', tag: string): Uint8Array => {
    const head = ext === 'jpg' ? [0xff, 0xd8, 0xff, 0xe0] : [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    const filler = Array.from({ length: 20 + Math.floor(prand() * 300) }, () => Math.floor(prand() * 256));
    return Uint8Array.from([...head, ...new TextEncoder().encode(tag), ...filler]);
  };
  const freshPictureId = () => `h${seed.toString(36).padStart(4, '0')}${(pictureUid++).toString(36).padStart(7, '0')}`;
  const pictureRows = async (d: Device) => new Map((await d.store.pictureSyncSnapshot(id)).files.map((f) => [f.path, f]));
  const pictureOp = async (d: Device, tag = '') => {
    const listed = (await d.store.listPictures(id)).filter((e) => e.here);
    const p = prand();
    if (p < 0.55 || !listed.length) {
      const ext = prand() < 0.7 ? 'jpg' : 'png';
      const what = `PIC${seed}_${pictureUid++}_${name(d)}`;
      const bytes = pictureOf(ext, what);
      pictureBytes.set(await pictureDigest(bytes), what);
      const added = await d.store.addPicture(id, { bytes, ext, width: 4, height: 3 }, what);
      log.push(`${tag}${name(d)} picture add ${added.id}.${ext}`);
    } else if (p < 0.85) {
      const { picture } = ppick(listed);
      await d.store.trashPicture(id, picture.id);
      log.push(`${tag}${name(d)} picture trash ${picture.id}`);
    } else {
      const { picture } = ppick(listed);
      // A picture here whose entry has not arrived (or was merged away) cannot be the cover yet.
      const named = picturesOf(await d.store.loadManifest(id)).some((e) => e.id === picture.id);
      const on = prand() < 0.7 && named;
      await d.store.setCover(id, on ? picture.id : null);
      log.push(`${tag}${name(d)} cover ${on ? picture.id : 'none'}`);
    }
  };
  /** Someone changes the storage by hand. */
  const pictureByHand = async () => {
    const [rowsA, rowsB] = [await pictureRows(A), await pictureRows(B)];
    const inStep = (path: string) =>
      [rowsA, rowsB].every((rows) => {
        const r = rows.get(path);
        return !!r && !r.dirty && r.remoteRev === remotePictures.revision(path);
      });
    const there = remotePictures.paths().filter((path) => !junk.has(path));
    const p = prand();
    if (p < 0.25 && there.length) {
      // The same bytes under a new revision (OneDrive's new eTag, an S3 object written again): not a change.
      const path = ppick(there);
      remotePictures.put(path, remotePictures.bytes(path)!);
      log.push(`HAND same bytes, new revision ${path}`);
    } else if (p < 0.45) {
      // Other bytes over a picture both devices have in step: the new bytes are taken.
      const both = there.filter((path) => path.startsWith('images/') && inStep(path));
      if (!both.length) return;
      const path = ppick(both);
      replacedByHand.add(await pictureDigest(remotePictures.bytes(path)!));
      const what = `HANDPIC${seed}_${pictureUid++}`;
      const bytes = pictureOf(path.endsWith('.png') ? 'png' : 'jpg', what);
      pictureBytes.set(await pictureDigest(bytes), what);
      remotePictures.put(path, bytes);
      log.push(`HAND change ${path}`);
    } else if (p < 0.6) {
      // Other bytes at the path of a picture a device has not pushed yet: changed in two places, both kept.
      const d = prand() < 0.5 ? A : B;
      const waiting = [...(await pictureRows(d)).values()].filter((r) => r.dirty && r.remoteRev === null && remotePictures.bytes(r.path) === undefined);
      if (!waiting.length) return;
      const { path } = ppick(waiting);
      const what = `HANDTWIN${seed}_${pictureUid++}`;
      const bytes = pictureOf(path.endsWith('.png') ? 'png' : 'jpg', what);
      pictureBytes.set(await pictureDigest(bytes), what);
      remotePictures.put(path, bytes);
      log.push(`HAND twin of ${name(d)}'s ${path}`);
    } else if (p < 0.75) {
      // A file that is no picture: a create cut off (no bytes), or other bytes under a picture's name.
      const path = prand() < 0.5 ? picturePath(freshPictureId(), 'jpg') : pictureTrashPath(freshPictureId(), 'png');
      const bytes = prand() < 0.5 ? new Uint8Array(0) : new TextEncoder().encode(`not a picture ${pictureUid++}`);
      junk.set(path, await pictureDigest(bytes));
      remotePictures.put(path, bytes);
      log.push(`HAND junk ${path} (${bytes.length} bytes)`);
    } else {
      // A picture file removed by hand: one both devices hold in step. It is pushed again.
      const both = there.filter(inStep);
      if (!both.length) return;
      const path = ppick(both);
      // Out of images/ it is pushed again; out of the trash it is as good as deleted for good (G7).
      if (path.startsWith('trash/')) deletedPictures.add(await pictureDigest(remotePictures.bytes(path)!));
      remotePictures.delete(path);
      log.push(`HAND remove ${path}`);
    }
  };
  /** The oracle, and that every stored copy is byte for byte what its row says. */
  const picturesSurvive = async (): Promise<string | null> => {
    const held = new Set<string>();
    for (const path of remotePictures.paths()) held.add(await pictureDigest(remotePictures.bytes(path)!));
    for (const d of [A, B]) {
      const rows = await pictureRows(d);
      const stored = await d.store.pictureDb.pictureBytes.where('projectId').equals(id).toArray();
      if (stored.length !== rows.size) return `${name(d)} holds ${stored.length} pictures' bytes for ${rows.size} rows`;
      for (const { path, bytes } of stored) {
        const digest = await pictureDigest(bytes);
        if (rows.get(path)?.digest !== digest) return `${name(d)} ${path}: the bytes are not the row's`;
        if (!pictureBytes.has(digest)) return `${name(d)} ${path} holds bytes nobody made`;
        held.add(digest);
      }
      if ((await d.store.filePaths(id)).some(isPicturePath)) return `${name(d)} has a picture in the files table`;
    }
    for (const [digest, what] of pictureBytes) if (!held.has(digest) && !replacedByHand.has(digest) && !deletedPictures.has(digest)) return `picture lost: ${what}`;
    for (const [path, digest] of junk) {
      const bytes = remotePictures.bytes(path);
      if (!bytes || (await pictureDigest(bytes)) !== digest) return `a file that is no picture was changed or removed: ${path}`;
    }
    return null;
  };

  /**
   * The Trash screen (step 8): a text restored, deleted for good, or the trash emptied, on either
   * device (never on a device of the older build), and a trash file removed from the storage by
   * hand, from their own generator, so the book's random run above is drawn as before. The oracle
   * (constraint 6): every text a device wrote is in a live file, a trash file or a version on a
   * device, unless a device deleted that item for good. In a run with pictures the trash list
   * holds the trashed pictures too, and the same three actions fall on them.
   */
  const trand = prng(seed + 3_000_003);
  /**
   * Book details (step 9, T1): a novel's subtitle, author, copyright notice and ISBN are filled in,
   * changed and emptied on both devices. They have their own generator, so the run above is drawn
   * as before. Remembered per detail: the devices that set it (each with the last value it gave),
   * and the last value given by anyone.
   */
  const drand = prng(seed + 4_000_003);
  const detailOps = new Map<DetailKey, { by: Map<string, string | null>; last: string | null; all: Set<string> }>();
  let detailUid = 0;
  const detailOp = async (d: Device) => {
    const key = (['subtitle', 'author', 'copyright', 'isbn'] as const)[Math.floor(drand() * 4)]!;
    const value = drand() < 0.2 ? '' : `D${seed}_${detailUid++}_${name(d)}${key === 'copyright' ? '\nAll rights reserved.' : ''}`;
    await d.store.setDetail(id, key, value);
    const ops = detailOps.get(key) ?? { by: new Map<string, string | null>(), last: null, all: new Set<string>() };
    detailOps.set(key, { by: ops.by.set(name(d), value || null), last: value || null, all: value ? ops.all.add(value) : ops.all });
    log.push(`${name(d)} detail ${key} ${JSON.stringify(value)}`);
  };
  const tpick = <T,>(list: T[]): T => list[Math.floor(trand() * list.length)]!;
  /** Scenes and entries that were restored from the trash, or whose trash file was deleted for good or by hand. */
  const outOfTrash = new Set<string>();
  /** The texts a trash file holds are no longer owed: the writer deleted them for good. */
  const forgetTexts = (text: string) => {
    for (const t of [...live]) if (text.includes(t)) live.delete(t);
  };
  const trashOp = async (d: Device, tag = '') => {
    const items = await d.store.trashIndex(id);
    if (!items.length) return;
    const texts = new Map((await d.store.listFiles(id)).map((f) => [f.path, f.text]));
    const p = trand();
    const picturesBefore = await pictureRows(d);
    const trashedPictures = new Map([...picturesBefore].filter(([path]) => path.startsWith('trash/')));
    /** The picture's bytes are no longer owed: the writer deleted them for good. */
    const forgetPicture = (path: string) => deletedPictures.add(trashedPictures.get(path)!.digest);
    if (withPictures && p < 0.85 && tpick(items).kind === 'picture') {
      // A picture drawn from the list: restored (same id, or a new one beside a changed picture), or deleted for good.
      const item = tpick(items.filter((i) => i.kind === 'picture'));
      const [digest, lineIds] = [trashedPictures.get(item.path)!.digest, new Set((await d.store.listPictures(id)).map((e) => e.picture.id))];
      if (p < 0.5) {
        const r = await d.store.restoreFromTrash(id, item.path);
        const rows = await pictureRows(d);
        if (r.kind !== 'picture' || rows.has(item.path)) throw new Error(`restoring ${item.path} left it in the trash`);
        if (rows.get(r.restoredTo)?.digest !== digest && r.where !== 'already-there') throw new Error(`restoring ${item.path} did not put its bytes at ${r.restoredTo}`);
        if (r.asNew ? lineIds.has(r.id) : r.id !== item.id) throw new Error(`restoring ${item.path} gave it the id ${r.id}`);
        if (!(await d.store.listPictures(id)).some((e) => e.picture.id === r.id && e.here)) throw new Error(`restoring ${item.path} left ${r.id} out of the pictures`);
        log.push(`${tag}${name(d)} restore ${item.path} -> ${r.restoredTo} (${r.where}${r.asNew ? ', as new' : ''})`);
      } else {
        forgetPicture(item.path);
        await d.store.deleteForGood(id, item.path);
        if ((await pictureRows(d)).has(item.path)) throw new Error(`deleting ${item.path} for good left it in the trash`);
        log.push(`${tag}${name(d)} delete for good ${item.path}`);
      }
    } else if (p < 0.5) {
      const item = tpick(items.filter((i) => i.kind !== 'picture'));
      if (!item) return;
      const r = await d.store.restoreFromTrash(id, item.path);
      for (const one of [r.id, r.restoredTo]) {
        outOfTrash.add(one);
        if (r.kind === 'bible') opsOf(one).unclear = true;
        else {
          wroteScene(one, d);
          textChanged.add(one);
          unclearScenes.add(one);
        }
      }
      if (!texts.has(item.path) || (await d.store.filePaths(id)).includes(item.path)) throw new Error(`restoring ${item.path} left it in the trash`);
      log.push(`${tag}${name(d)} restore ${item.path} -> ${r.restoredTo} (${r.where}${r.asNew ? ', as new' : ''})`);
    } else if (p < 0.85) {
      const item = tpick(items.filter((i) => i.kind !== 'picture'));
      if (!item) return;
      forgetTexts(texts.get(item.path)!);
      outOfTrash.add(item.id);
      await d.store.deleteForGood(id, item.path);
      log.push(`${tag}${name(d)} delete for good ${item.path}`);
    } else {
      for (const item of items) {
        if (item.kind === 'picture') {
          forgetPicture(item.path);
          continue;
        }
        forgetTexts(texts.get(item.path)!);
        outOfTrash.add(item.id);
      }
      const { removed } = await d.store.emptyTrash(id);
      if (removed !== items.length) throw new Error(`emptying the trash removed ${removed} of ${items.length}`);
      if ((await d.store.trashIndex(id)).length) throw new Error('emptying the trash left something in it');
      log.push(`${tag}${name(d)} empty the trash (${removed})`);
    }
    // Nothing from the Trash screen changes a live file; only a restore changes project.json; no live picture is touched.
    const after = new Map((await d.store.listFiles(id)).map((f) => [f.path, f.text]));
    const picturesAfter = await pictureRows(d);
    for (const [path, row] of picturesBefore) {
      if (!path.startsWith('trash/') && picturesAfter.get(path)?.digest !== row.digest) throw new Error(`a Trash screen action changed ${path}`);
    }
    for (const [path, text] of texts) {
      if (path.startsWith('trash/') || (path === 'project.json' && p < 0.5)) continue; // a restore puts the scene in the binder
      if (after.get(path) !== text) throw new Error(`a Trash screen action changed ${path}`);
    }
  };
  const trashDevices = olderB ? [A] : [A, B];
  /**
   * Word records (step 10, T2): each device counts words into its own record, stats/<its id>.json,
   * before and during a pass, and now and then a record is removed from the storage by hand. They
   * have their own generator, so the run above is drawn as before. A device on an older build
   * counts nothing. The oracle: a counter never goes down on a device, no record ever reaches the
   * conflict screen or the history, and at the end both devices and the storage hold, for each
   * device, exactly what it counted.
   */
  const srand = prng(seed + 5_000_003);
  const STAT_DAYS = ['2026-12-01', '2026-12-02', '2026-12-03'] as const;
  const deviceIdOf = (d: Device) => (d === A ? 'devaaaaaaaaa' : 'devbbbbbbbbb');
  const countDevices = olderB ? [A] : [A, B];
  /** Per device id and day: the words it counted in and out. */
  const counted = new Map<string, Record<string, { added: number; removed: number }>>();
  const countOp = async (d: Device, tag = '') => {
    const day = STAT_DAYS[Math.floor(srand() * STAT_DAYS.length)]!;
    const delta = srand() < 0.3 ? -(1 + Math.floor(srand() * 20)) : 1 + Math.floor(srand() * 50);
    if (!(await countWords(d.store, id, deviceIdOf(d), day, delta))) throw new Error(`${name(d)} could not read its own word record`);
    const days = counted.get(deviceIdOf(d)) ?? {};
    const was = days[day] ?? { added: 0, removed: 0 };
    days[day] = delta > 0 ? { added: was.added + delta, removed: was.removed } : { added: was.added, removed: was.removed - delta };
    counted.set(deviceIdOf(d), days);
    log.push(`${tag}${name(d)} count ${day} ${delta}`);
  };
  /** The highest counters each device has held for each record; a later look may not find less. */
  const heldStats = new Map<string, { added: number; removed: number }>();
  const statsWentDown = async (): Promise<string | null> => {
    for (const d of countDevices) {
      for (const f of (await d.store.listFiles(id)).filter((f) => f.path.startsWith('stats/'))) {
        let file: StatsFile;
        try {
          file = parseStats(f.text);
        } catch {
          return `${name(d)} holds a word record it cannot read: ${f.path}`;
        }
        for (const [day, n] of Object.entries(file.days)) {
          const key = `${name(d)}|${f.path}|${day}`;
          const was = heldStats.get(key);
          if (was && (n.added < was.added || n.removed < was.removed)) return `${name(d)} ${f.path} ${day} went down: ${JSON.stringify(was)} -> ${JSON.stringify(n)}`;
          heldStats.set(key, n);
        }
        for (const key of heldStats.keys()) {
          const [who, path, day] = key.split('|') as [string, string, string];
          if (who === name(d) && path === f.path && !file.days[day]) return `${name(d)} ${f.path} lost ${day}`;
        }
      }
    }
    return null;
  };

  /**
   * Share records (step 11, T1; preflight F14, F32): each device shares, and updates, stops, makes
   * a new link for, deletes the copy of, changes the access of and removes from its list the
   * records it holds, before and during a pass; now and then a record is removed from the storage
   * by hand. They have their own generator, so the run above is drawn as before. A device on the
   * build before the word records shares nothing (its engine carries a record as any text file).
   * The devices' clocks agree (one clock for the run). The oracle: no record ever reaches the
   * conflict screen, the history or the trash; no record is ever lost; and at the end both devices
   * and the storage hold, for each share, the record the rules give: the newest link, stopped,
   * deleted or removed only by a device that held that link when it said so.
   */
  const shrand = prng(seed + 7_000_003);
  const shareDevices = olderB === true ? [A] : [A, B];
  let shareClock = 0;
  const shareTime = () => new Date(Date.UTC(2026, 11, 5, 10, 0, 0) + ++shareClock * 1000).toISOString();
  interface ShareOps {
    where: ShareRecord['where'];
    /** Every link made for it: when, and the copy's id. */
    links: { at: string; remoteId: string }[];
    /** Each stop, deletion and removal: the link the device held when it said so (null: none), and when. */
    stops: { held: string | null; at: string }[];
    deletes: { held: string | null; at: string }[];
    removes: { held: string | null; at: string }[];
    access: { at: string; access: ShareRecord['access'] };
    last: string;
  }
  const shareOps = new Map<string, ShareOps>();
  let sharesMade = 0;
  const heldShares = async (d: Device): Promise<ShareRecord[]> =>
    (await d.store.listFiles(id)).flatMap((f) => (isSharePath(f.path) ? (parseShareFile(f.path, f.text) ?? []) : []));
  const shareOp = async (d: Device, tag = '') => {
    const held = await heldShares(d);
    const at = shareTime();
    const p = shrand();
    if (!held.length || (p < 0.2 && sharesMade < 4)) {
      const shareId = `sh${name(d).toLowerCase()}${String(++sharesMade).padStart(9, '0')}`;
      const where: ShareRecord['where'] = shrand() < 0.25 ? 'email' : 'gdocs';
      const linked = where === 'gdocs';
      const remoteId = `fake-share-${shareId}-1`;
      await d.store.saveShare(id, {
        id: shareId,
        what: { kind: 'book' },
        title: 'The Salt Road',
        where,
        access: linked ? 'view' : null,
        link: linked ? `https://docs.google.com/document/d/${remoteId}/edit` : null,
        remoteId: linked ? remoteId : null,
        permissionId: linked ? 'fake-perm-1' : null,
        fileName: 'The Salt Road.docx',
        options: { sceneTitles: true, notes: false, paper: 'a4', cover: false },
        sharedAt: at,
        updatedAt: at,
        linkCreatedAt: linked ? at : null,
        accessChangedAt: linked ? at : null,
        stoppedAt: null,
        copyDeletedAt: null,
        removedAt: null,
      });
      shareOps.set(shareId, { where, links: linked ? [{ at, remoteId }] : [], stops: [], deletes: [], removes: [], access: { at, access: linked ? 'view' : null }, last: at });
      log.push(`${tag}${name(d)} share ${shareId} ${where}`);
      return;
    }
    const r = held[Math.floor(shrand() * held.length)]!;
    const ops = shareOps.get(r.id)!;
    const active = hasActiveLink(r);
    const q = shrand();
    let next: ShareRecord;
    let what: string;
    if (r.where === 'gdocs' && q < 0.2) {
      // A new copy with a new link (D16), whatever became of the old one.
      const remoteId = `fake-share-${r.id}-${ops.links.length + 1}`;
      next = { ...r, link: `https://docs.google.com/document/d/${remoteId}/edit`, remoteId, linkCreatedAt: at, stoppedAt: null, copyDeletedAt: null, removedAt: null };
      ops.links.push({ at, remoteId });
      what = 'relink';
    } else if (active && q < 0.5) {
      next = { ...r, stoppedAt: at };
      ops.stops.push({ held: r.linkCreatedAt, at });
      what = 'stop';
    } else if (active && q < 0.65) {
      next = { ...r, access: r.access === 'view' ? 'comment' : 'view', accessChangedAt: at };
      if (Date.parse(at) > Date.parse(ops.access.at)) ops.access = { at, access: next.access };
      what = 'access';
    } else if (!active && r.where === 'gdocs' && r.copyDeletedAt === null && q < 0.6) {
      next = { ...r, copyDeletedAt: at };
      ops.deletes.push({ held: r.linkCreatedAt, at });
      what = 'delete copy';
    } else if (!active && r.removedAt === null && q < 0.85) {
      // "Remove from this list" is offered only for an entry with no active link (F23).
      next = { ...r, removedAt: at };
      ops.removes.push({ held: r.linkCreatedAt, at });
      what = 'remove';
    } else {
      next = { ...r };
      what = 'update';
    }
    ops.last = at;
    await d.store.saveShare(id, { ...next, updatedAt: at });
    log.push(`${tag}${name(d)} share ${what} ${r.id}`);
  };
  /** What a device holds of the share records must never be less than it held: a record is never deleted. */
  const heldShareIds = new Map<string, Set<string>>();
  const shareLost = async (): Promise<string | null> => {
    for (const d of [A, B]) {
      const paths = new Set((await d.store.filePaths(id)).filter(isSharePath));
      const was = heldShareIds.get(name(d)) ?? new Set<string>();
      for (const path of was) if (!paths.has(path)) return `${name(d)} lost the share record ${path}`;
      heldShareIds.set(name(d), paths);
    }
    return null;
  };

  for (let round = 0; round < 12; round++) {
    for (const d of [A, B]) {
      const ops = Math.floor(rand() * 3);
      for (let i = 0; i < ops; i++) await randomOp(d);
      if (trashDevices.includes(d) && trand() < 0.3) await trashOp(d);
      if (kind === 'novel' && drand() < 0.35) await detailOp(d);
      if (countDevices.includes(d) && srand() < 0.5) await countOp(d);
      if (shareDevices.includes(d) && shrand() < 0.45) await shareOp(d);
      const notes = Math.floor(nrand() * 3);
      for (let i = 0; i < notes; i++) await noteOp(d);
      if (forGoodDevices.includes(d) && grand() < 0.3) await forGoodOp(d);
      if (withPictures) {
        const pictures = Math.floor(prand() * 2.4);
        for (let i = 0; i < pictures; i++) await pictureOp(d);
      }
    }
    if (withPictures && prand() < 0.45) await pictureByHand();
    if (rand() < 0.25) {
      // Both devices mark the same scene before they sync (ruling 10A-1: merged, never a conflict).
      const onBoth = async (d: Device) => {
        const have = new Set((await d.store.listFiles(id)).map((f) => f.path));
        return (await binderScenes(d, id)).filter((sc) => have.has(scenePath(sc)));
      };
      const bScenes = new Set(await onBoth(B));
      const shared = (await onBoth(A)).filter((sc) => bScenes.has(sc));
      if (shared.length) {
        const sceneId = pick(shared);
        for (const d of [A, B]) {
          const labels = labelsOf(await d.store.loadManifest(id)).map((l) => l.id);
          const before = (await d.store.readScene(id, sceneId)).body;
          if (rand() < 0.6 && labels.length) {
            const [l, on] = [pick(labels), rand() < 0.75];
            await d.store.setLabel(id, sceneId, l, on);
            markOf(`${sceneId}|${l}`, d, on);
            log.push(`${name(d)} both scene label ${sceneId} ${l} ${on}`);
          } else {
            const done = rand() < 0.75;
            await d.store.setDone(id, sceneId, done);
            markOf(`${sceneId}|done`, d, done);
            log.push(`${name(d)} both scene done ${sceneId} ${done}`);
          }
          wroteScene(sceneId, d);
          if ((await d.store.readScene(id, sceneId)).body !== before) return fail(`a mark changed the text of ${sceneId}`);
        }
      }
    }
    if (rand() < 0.15) {
      // Someone removes a scene file from the remote folder by hand. Only a file both devices
      // hold unchanged at its remote revision: a change made elsewhere on an older copy (an edit,
      // or a trash) and pushed after the removal cannot be told from a normal one (see the report).
      const inStepOn = async (d: Device, path: string) => {
        const r = await row(d, id, path);
        return !!r && !r.dirty && r.remoteRev === remoteFiles().get(path)!.revision;
      };
      const scenes: string[] = [];
      for (const p of remoteFiles().keys()) if (/^(manuscript|bible)\//.test(p) && (await inStepOn(A, p)) && (await inStepOn(B, p))) scenes.push(p);
      if (scenes.length) {
        const gone = pick(scenes);
        remoteFiles().delete(gone);
        const handScene = /^manuscript\/(.+)\.(?:md|fountain)$/.exec(gone)?.[1];
        if (handScene) unclearScenes.add(handScene);
        const handEntry = entryOfPath(gone);
        if (handEntry) opsOf(handEntry).unclear = true;
        log.push(`HAND remove ${gone}`);
      }
    }
    if (trand() < 0.08) {
      // Someone removes a text file from the storage's trash by hand: one both devices hold in step.
      // Each device takes it out of its own trash and keeps the text as a version (an older build pushes it back).
      const both: string[] = [];
      for (const p of remoteFiles().keys()) {
        if (!/^trash\/.+\.(?:md|fountain)$/.test(p)) continue;
        const rows = [await row(A, id, p), await row(B, id, p)];
        if (rows.every((r) => !!r && !r.dirty && r.remoteRev === remoteFiles().get(p)!.revision)) both.push(p);
      }
      if (both.length) {
        const gone = tpick(both);
        remoteFiles().delete(gone);
        const item = /^trash\/([a-z0-9]+)/.exec(gone)?.[1];
        if (item) outOfTrash.add(item);
        log.push(`HAND remove ${gone}`);
      }
    }
    if (srand() < 0.1) {
      // Someone removes a word record from the storage by hand: a device that holds it puts it back.
      const records = [...remoteFiles().keys()].filter(isStatsPath);
      if (records.length) {
        const gone = records[Math.floor(srand() * records.length)]!;
        remoteFiles().delete(gone);
        log.push(`HAND remove ${gone}`);
      }
    }
    if (shrand() < 0.08) {
      // Someone removes a share record from the storage by hand: a device that holds it puts it back.
      const records = [...remoteFiles().keys()].filter(isSharePath);
      if (records.length) {
        const gone = records[Math.floor(shrand() * records.length)]!;
        remoteFiles().delete(gone);
        log.push(`HAND remove ${gone}`);
      }
    }
    for (const d of rand() < 0.5 ? [A, B] : [B, A]) {
      d.provider.calls = 0;
      const shareAt = shareDevices.includes(d) && shrand() < 0.3 ? 1 + Math.floor(shrand() * 14) : -1;
      const countAt = countDevices.includes(d) && srand() < 0.3 ? 1 + Math.floor(srand() * 12) : -1;
      const trashAt = trashDevices.includes(d) && trand() < 0.15 ? 1 + Math.floor(trand() * 8) : -1;
      const forGoodAt = forGoodDevices.includes(d) && grand() < 0.2 ? 1 + Math.floor(grand() * 14) : -1;
      const failAt = rand() < 0.4 ? 1 + Math.floor(rand() * 8) : -1;
      const failErr = rand() < 0.8 ? new OfflineError('x') : new AuthRequiredError('x');
      const failAfter = rand() < 0.5;
      const editAt = rand() < 0.4 ? 1 + Math.floor(rand() * 8) : -1;
      d.provider.hook = async (op, path) => {
        if (d.provider.calls === editAt) await randomOp(d, 'MID ');
        if (d.provider.calls === countAt) await countOp(d, 'MID ');
        if (d.provider.calls === shareAt) await shareOp(d, 'MID ');
        if (d.provider.calls === trashAt) await trashOp(d, 'MID ');
        if (d.provider.calls === forGoodAt) await forGoodOp(d, 'MID ');
        if (d.provider.calls === failAt) {
          if (failAfter && (op === 'write' || op === 'remove')) {
            d.provider.failAfterNext(failErr);
            const lostScene = path && /^manuscript\/(.+)\.(?:md|fountain)$/.exec(path)?.[1];
            if (lostScene) unclearScenes.add(lostScene);
            // This call lands but its answer is lost: the device cannot tell its own change from another's.
            const lost = entryOfPath(path);
            if (lost) opsOf(lost).unclear = true;
          } else d.provider.failNext(failErr);
        }
      };
      if (withPictures) {
        // The picture phase gets failures of its own: before a call, or after it landed (its answer lost).
        let pictureCalls = 0;
        const pFailAt = prand() < 0.4 ? 1 + Math.floor(prand() * 6) : -1;
        const pFailErr = prand() < 0.8 ? new OfflineError('picture') : new AuthRequiredError('picture');
        const pFailAfter = prand() < 0.5;
        const pEditAt = prand() < 0.3 ? 1 + Math.floor(prand() * 6) : -1;
        const pTrashAt = prand() < 0.25 ? 1 + Math.floor(prand() * 6) : -1;
        d.provider.pictureHook = async (op) => {
          pictureCalls++;
          if (pictureCalls === pEditAt) await pictureOp(d, 'MID ');
          // The Trash screen used while the picture phase is under way (never on a device of the older build).
          if (pictureCalls === pTrashAt && trashDevices.includes(d)) await trashOp(d, 'MID ');
          if (pictureCalls !== pFailAt) return;
          if (pFailAfter && op !== 'readBytes') return pFailErr;
          throw pFailErr;
        };
      }
      const result = await sync(d).catch((e: unknown) => String(e));
      if (typeof result !== 'string') clashesSeen.push(...result.clashes);
      d.provider.hook = null;
      d.provider.pictureHook = null;
      if (withPictures) {
        const lost = await picturesSurvive();
        if (lost) return fail(lost);
      }
      log.push(`${name(d)} sync ${JSON.stringify(result)}`);
      await noteConflicts(d);
      if (typeof result === 'string') return fail(`sync threw ${result}`);
      const down = await statsWentDown();
      if (down) return fail(down);
      const lostShare = await shareLost();
      if (lostShare) return fail(lostShare);
      await disarm(d);
    }
  }

  // Settle: manuscript conflicts keep both texts; story bible and trash conflicts take any choice
  // (the store keeps the side not chosen in the trash).
  let quiet = 0;
  for (let i = 0; i < 30 && quiet < 2; i++) {
    let moved = false;
    for (const d of [A, B]) {
      for (const c of await d.store.listConflicts(id)) {
        conflicted.add(c.path);
        const choice = c.path.startsWith('manuscript/') ? 'both' : pick(['local', 'remote', 'both'] as const);
        log.push(`${name(d)} resolve ${c.path} ${choice}`);
        await resolve(d.store, id, c.path, choice);
        moved = true;
      }
      const r = await sync(d).catch((e: unknown) => String(e));
      if (typeof r !== 'string') clashesSeen.push(...r.clashes);
      log.push(`${name(d)} settle ${JSON.stringify(r)}`);
      if (typeof r === 'string') return fail(`settle threw ${r}`);
      if (r.pushed || r.pulled || r.conflicts) moved = true;
    }
    quiet = moved ? 0 : quiet + 1;
  }
  if (quiet < 2) return fail('never settled');

  for (const d of [A, B]) {
    const snap = await d.store.syncSnapshot(id);
    if (snap.tombstones.length) return fail(`${name(d)} tombstones left: ${JSON.stringify(snap.tombstones)}`);
    if ((await d.store.listConflicts(id)).length) return fail(`${name(d)} conflicts left`);
    const dirty = snap.files.filter((f) => f.dirty).map((f) => f.path);
    if (dirty.length) return fail(`${name(d)} dirty rows left: ${dirty}`);
    const files = snap.files.map((f) => f.path).filter((p) => p.startsWith('manuscript/')).sort();
    const named = (await binderScenes(d, id)).map(scenePath).sort();
    if (JSON.stringify(files) !== JSON.stringify(named)) return fail(`${name(d)} binder ${named} != files ${files}`);
    // A story bible entry, kept or in the trash, keeps the bible shape: never turned into a scene card.
    for (const f of snap.files) {
      if (f.path.startsWith('bible/') && /\nstatus:/.test(f.text)) return fail(`${name(d)} ${f.path} became a scene`);
      if (f.path.startsWith('trash/') && /\ntype: /.test(f.text) && /\nstatus:/.test(f.text)) return fail(`${name(d)} ${f.path}: an entry became a scene`);
    }
  }
  // An entry trashed on one device and never edited stays trashed. Left out: a file removed from the
  // storage by hand (ruling T4-a), and one whose write or removal lost its answer, where the device
  // takes its own earlier push for an edit made elsewhere and keeps it. Also left out: an entry
  // edited before it was trashed. If the other device pulled the newer trash copy in a pass that
  // then failed, its older clean copy no longer matches the trash copy, and the next pass pushes it
  // back (as for scenes): no text is lost, but the entry returns (task-4a-report.md).
  const bibleFiles = new Set((await A.store.listFiles(id)).map((f) => f.path).filter((p) => p.startsWith('bible/')));
  for (const [entryId, ops] of entryOps) {
    const [trasher, ...more] = [...ops.trashed];
    // Since step 8 (carry-forward (a)) the same holds for an entry only its trasher edited: the trash
    // copy counts when it arrived after this device last wrote or pulled the entry, in whichever pass.
    // A device on the older build compares texts only, so there the entry must never have been edited.
    const editedElsewhere = olderB ? ops.edited.size > 0 : [...ops.edited].some((d) => d !== trasher);
    if (trasher && !more.length && !editedElsewhere && !ops.unclear && !outOfTrash.has(entryId) && bibleFiles.has(`bible/${entryId}.md`)) {
      return fail(`entry ${entryId} trashed on ${trasher} and ${olderB ? 'never edited' : 'edited by no other device'} came back`);
    }
  }
  const key = (files: { path: string; text: string }[]) => JSON.stringify(sorted(files));
  const a = key(await A.store.listFiles(id));
  if (key(await B.store.listFiles(id)) !== a) return fail('A and B differ');
  if (key([...remoteFiles()].map(([path, f]) => ({ path, text: f.text }))) !== a) return fail('A and remote differ');
  // Notes: the same note files on both devices, folded alike, and every text written is in some event file.
  const noteFilesOf = async (d: Device) => (await d.store.listNoteFiles(id)).sort((x, y) => x.path.localeCompare(y.path));
  const [notesA, notesB] = [await noteFilesOf(A), await noteFilesOf(B)];
  if (JSON.stringify(notesA.map((f) => f.path)) !== JSON.stringify(notesB.map((f) => f.path))) return fail('A and B hold different note files');
  const fold = (files: { path: string; text: string }[]) => JSON.stringify(foldNotes(files.flatMap((f) => parseNoteFile(f.path, f.text) ?? [])));
  if (fold(notesA) !== fold(notesB)) return fail('A and B fold their notes differently');
  const eventTexts = new Set(notesA.flatMap((f) => parseNoteFile(f.path, f.text)?.text ?? []));
  // Every text written is in some event file, but for the events a marker of a note deleted for good names.
  const namedTexts = new Set([...namedIds].flatMap((gone) => written.get(gone)?.text || []));
  for (const t of noteTexts) if (!eventTexts.has(t) && !namedTexts.has(t)) return fail(`note text lost: ${t}`);
  if (notesA.some((f) => !isNotePath(f.path) || parseNoteFile(f.path, f.text) === null)) return fail('an unreadable note file');
  // A note deleted for good (section E). No file a marker names is left on a device or in the storage.
  const heldNotes = new Set(notesA.flatMap((f) => noteIdOf(f.path) ?? []));
  const storedNotes = new Set([...remoteFiles().keys()].flatMap((p) => noteIdOf(p) ?? []));
  for (const gone of namedIds) {
    if (heldNotes.has(gone)) return fail(`a file of a note deleted for good is still on the devices: ${gone}`);
    if (storedNotes.has(gone)) return fail(`a file of a note deleted for good is still in the storage: ${gone}`);
  }
  // No deleted note is in the fold, and nothing a marker names is shown.
  const eventsA = notesA.flatMap((f) => parseNoteFile(f.path, f.text) ?? []);
  const foldedA = foldNotes(eventsA);
  for (const note of foldedA) if (deletedNotes.has(note.id) || namedIds.has(note.id)) return fail(`a note deleted for good is shown: ${note.id}`);
  // Every event with text that no marker names is still there and still shown: in its own note
  // when that note lives, or as a loose note when its note was deleted for good.
  const shownIds = new Set(foldedA.flatMap((note) => filesOfNote(eventsA, note.id)?.ids ?? [note.id]));
  for (const [eventId, e] of written) {
    if (namedIds.has(eventId)) continue;
    if (isForGood(e)) {
      if (!heldNotes.has(eventId)) return fail(`a marker of a note deleted for good is gone: ${eventId}`);
      continue;
    }
    if (e.text !== '') {
      if (!heldNotes.has(eventId)) return fail(`note text lost, though no marker names it: ${eventId} ${e.text}`);
      if (deletedNotes.has(e.note) && !shownIds.has(eventId)) return fail(`words of a deleted note that no marker names are not shown: ${eventId} ${e.text}`);
      continue;
    }
    // Nothing else is gone: an event without text goes only as a leftover of a note deleted for good.
    if (!heldNotes.has(eventId) && !deletedNotes.has(e.note)) return fail(`a note event went though its note was not deleted for good: ${eventId} (${e.kind} of ${e.note})`);
  }
  // A note restored where the deleting device had not seen it (a restore no marker names, of a note
  // a marker is about): the words the restoring device held are not lost. Each is in some note file
  // still (kept as a loose note, or never named), unless a device then deleted that kept note for good.
  for (const [restoreId, { note, texts }] of restores) {
    if (namedIds.has(restoreId) || !markedNotes.has(note)) continue;
    for (const t of texts) if (!eventTexts.has(t) && !keptThenDeleted.has(t)) return fail(`words of a note restored before it was deleted for good are lost: ${t} (restore ${restoreId} of ${note})`);
  }
  // Constraint 6: a text is in a live file, a trash file or a version on a device (no conflict
  // record is left by now), unless a device deleted that item for good.
  const versions: string[] = [];
  for (const d of [A, B]) for (const v of await d.store.history.db.texts.where('projectId').equals(id).toArray()) versions.push(v.text);
  const kept = [...(await A.store.listFiles(id)).filter((f) => /^(manuscript|bible|trash)\//.test(f.path)).map((f) => f.text), ...versions].join('\n');
  for (const t of live) if (!kept.includes(t)) return fail(`text lost: ${t}`);
  // The plot grid. Every note still live is in its cell, also for a scene in no binder and no file
  // (notes are never dropped with their scene), and every cell's plot line is in the book.
  const manifest = await A.store.loadManifest(id);
  const inBinder = new Set(sceneIds(manifest.binder));
  const paths = new Set((await A.store.listFiles(id)).map((f) => f.path));
  const inTrash = (scene: string) => !inBinder.has(scene) && paths.has(`trash/${scene}.${kind === 'screenplay' ? 'fountain' : 'md'}`);
  const lineIds = new Set(manifest.plotLines.map((l) => l.id));
  for (const key of Object.keys(manifest.cells)) {
    if (!lineIds.has(key.split(':')[1]!)) return fail(`cell ${key} has no plot line`);
  }
  for (const [t, { scene }] of liveCells) {
    if (!Object.entries(manifest.cells).some(([key, text]) => key.startsWith(`${scene}:`) && text.includes(t)))
      return fail(`plot note lost: ${t} (scene ${scene})`);
  }
  // A scene trashed on one device stays trashed when no other device wrote, marked or moved it
  // (carry-forward (a): also when its trash copy and its removal arrive in different passes).
  // Left out, as for entries: a file removed by hand or whose answer was lost, and anything the
  // Trash screen touched; and a book with a device on the older build.
  if (!olderB && !manifestUnclear) {
    for (const [scene, { by }] of trashOps) {
      const [trasher, ...more] = [...by];
      if (more.length || unclearScenes.has(scene) || outOfTrash.has(scene) || !inBinder.has(scene)) continue;
      const others = (set: Set<string> | undefined) => [...(set ?? [])].some((d) => d !== trasher);
      if (others(sceneWriters.get(scene)) || others(movers.get(scene)) || others(pageOps.get(scene)?.by) || others(beatOps.get(scene)?.by)) continue;
      if ([...liveCells.values()].some((c) => c.scene === scene && c.by !== trasher)) continue;
      return fail(`scene ${scene} trashed on ${trasher} and touched by no other device came back`);
    }
  }
  // A note typed for a scene the other device trashed without seeing that note: the writer was told.
  const trashedNote = 'A note on the plot grid belongs to a scene that is now in the trash. The note is kept with the scene.';
  for (const [t, { scene, by }] of liveCells) {
    const ops = trashOps.get(scene);
    if (!inTrash(scene) || !ops || ops.by.has(by) || ops.seen.has(t)) continue;
    if (!clashesSeen.includes(trashedNote)) return fail(`note ${t} for a scene trashed on the other device, and no sentence`);
  }
  // A line removed on one device stays removed unless the other device renamed it or wrote in it (T7-b).
  for (const [line, { removed, touched, unclear }] of lineOps) {
    const stays = [...removed].some((dev) => !touched.has(dev === 'A' ? 'B' : 'A'));
    if (stays && !unclear && lineIds.has(line)) return fail(`plot line ${line} removed on ${[...removed]} came back`);
  }
  // A beat set by one device only, for a scene still in the binder, is that device's last choice.
  const beats = manifest.beats ?? {};
  for (const [scene, { by, last }] of beatOps) {
    if (by.size === 1 && inBinder.has(scene) && (beats[scene] ?? null) !== last) return fail(`beat of ${scene}: ${beats[scene]} != ${last}`);
  }
  // Book details: one set by one device only is that device's last value, removed if it emptied it;
  // one set on both is a value one of them gave, and is there unless a device's last word on it
  // was to empty it (a detail both devices filled in is never lost). A book nobody gave a detail has no key.
  const details = detailsOf(manifest);
  for (const [key, { by, last, all }] of detailOps) {
    const has = details[key] ?? null;
    const emptied = [...by.values()].includes(null);
    const wrong = by.size === 1 ? has !== last : has === null ? !emptied : !all.has(has);
    if (wrong) return fail(`detail ${key}: ${JSON.stringify(has)}, last set to ${JSON.stringify(last)} by ${[...by.keys()]}`);
  }
  if (![...detailOps.values()].some((o) => o.all.size) && Object.hasOwn(manifest, 'details')) return fail('a book that was never given a detail has the details key');
  // Sections and note pages. No scene or folder appears twice in the binder (none is lost: the
  // binder-and-files check above), and a scene whose file only one device wrote keeps that device's
  // last page kind (the text never changes: checked as each change is made).
  const allIds = [...sceneIds(manifest.binder), ...[...folderIdsOf(manifest.binder)]];
  if (new Set(allIds).size !== allIds.length) return fail('a scene or folder is in the binder twice');
  for (const [node, { by, last }] of pageOps) {
    if (by.size !== 1 || !inBinder.has(node) || sceneWriters.get(node)?.size !== 1 || unclearScenes.has(node) || trashOps.has(node)) continue;
    if (((await A.store.readScene(id, node)).meta.page === 'note') !== last) return fail(`page kind of ${node}: not ${last ? 'note' : 'text'}`);
  }
  // Labels and complete marks.
  const labelIds = new Set(labelsOf(manifest).map((l) => l.id));
  const folderById = new Map<string, Extract<BinderNode, { type: 'folder' }>>();
  const walkFolders = (nodes: BinderNode[]) =>
    nodes.forEach((n) => {
      if (n.type === 'folder') {
        folderById.set(n.id, n);
        walkFolders(n.children);
      }
    });
  walkFolders(manifest.binder);
  for (const f of folderById.values()) {
    for (const l of [...(f.labels ?? []), ...Object.keys(f.labelNotes ?? {})])
      if (!labelIds.has(l)) return fail(`chapter ${f.id} carries ${l}, which the book no longer has`);
  }
  const neverRemoved = (l: string) => !labelRemovals.has(l);
  for (const [key, { by, last }] of markOps) {
    if (by.size !== 1) continue;
    const [node, what] = key.split('|') as [string, string];
    const folder = folderById.get(node);
    if (folder) {
      // Left out only when the device that marked the chapter also trashed it; a chapter another
      // device trashed and this one marked is still checked (F44).
      if ([...by].some((d) => foldersRemoved.get(node)?.has(d))) continue;
      // A chapter mark changed on one device only is that device's last choice, unless a label
      // removal took it off (a label removed on the device that did not use it: checked below).
      if (manifestUnclear) continue;
      if (what === 'done') {
        if ((folder.done === true) !== last) return fail(`done of chapter ${node}: ${folder.done} != ${last}`);
      } else if (neverRemoved(what) && (folder.labels ?? []).includes(what) !== last) {
        return fail(`label ${what} on chapter ${node}: ${!last} != ${last}`);
      }
    } else if (inBinder.has(node) && sceneWriters.get(node)?.size === 1 && !unclearScenes.has(node) && !trashOps.has(node)) {
      // A scene whose file only one device wrote keeps that device's marks. Left out: a scene that
      // was trashed, which can come back with an older copy while the newer one (marks and text)
      // is kept in the trash (task-4a-report.md).
      const meta = (await A.store.readScene(id, node)).meta;
      const has = what === 'done' ? meta.done === true : (meta.labels ?? []).includes(what);
      if (has !== last) return fail(`${what} on scene ${node}: ${has} != ${last}`);
    }
  }
  // Marks alone never make a scene conflict (ruling 10A-1), and a scene only marked keeps every
  // mark that no device took off: labels joined, complete if marked and never unmarked.
  for (const scene of sceneWriters.keys()) {
    if (textChanged.has(scene) || unclearScenes.has(scene)) continue;
    if (conflicted.has(scenePath(scene))) return fail(`scene ${scene} was only marked but went to the conflict screen`);
    if (!inBinder.has(scene)) continue;
    const meta = (await A.store.readScene(id, scene)).meta;
    for (const [key, { last }] of markOps) {
      const [node, what] = key.split('|') as [string, string];
      if (node !== scene) continue;
      const everOff = offOps.has(key);
      const has = what === 'done' ? meta.done === true : (meta.labels ?? []).includes(what);
      if (last === true && !everOff && !has) return fail(`${what} on scene ${scene}, only ever set, was lost`);
    }
  }
  // A label removed once, on one device, while the other device (and only it) put it on a chapter
  // the remover did not see it on: the label is kept, and so is its place on that chapter.
  if (!manifestUnclear) {
    for (const [l, removals] of labelRemovals) {
      if (removals.length !== 1) continue;
      const { by: remover, seen } = removals[0]!;
      for (const [key, { by, last }] of markOps) {
        const [node, what] = key.split('|') as [string, string];
        if (what !== l || !folderById.has(node) || [...by].some((d) => foldersRemoved.get(node)?.has(d)) || seen.has(node) || by.size !== 1 || by.has(remover) || last !== true) continue;
        if (!labelIds.has(l)) return fail(`label ${l} removed on ${remover} while used on ${node} by the other device: lost`);
        if (!folderById.get(node)!.labels?.includes(l)) return fail(`label ${l} removed on ${remover}: gone from ${node}`);
      }
    }
    // A label removed on one device and never changed or used on the other stays removed.
    for (const [l, removals] of labelRemovals) {
      const remover = removals[0]!.by;
      const other = remover === 'A' ? 'B' : 'A';
      const usedByOther = [...markOps].some(([key, { by }]) => key.endsWith(`|${l}`) && by.has(other));
      if (removals.every((r) => r.by === remover) && !labelTouched.get(l)?.has(other) && !usedByOther && labelIds.has(l)) {
        return fail(`label ${l} removed on ${remover} came back`);
      }
    }
  }
  // A section removed once, on one device, while the other device (and only it) set a mark on it
  // that the remover did not have then: the section is kept, with the mark (carry-forward (e)).
  if (!manifestUnclear) {
    for (const [key, { by, last }] of markOps) {
      const [node, what] = key.split('|') as [string, string];
      const removals = sectionRemovals.get(node);
      if (!removals || removals.length !== 1 || by.size !== 1 || last !== true) continue;
      const { by: remover, done, labels } = removals[0]!;
      if (by.has(remover) || (what === 'done' ? done : labels.has(what) || !neverRemoved(what))) continue;
      const folder = folderById.get(node);
      if (!folder) return fail(`section ${node} removed on ${remover} while the other device marked it (${what}): gone`);
      if (!(what === 'done' ? folder.done === true : folder.labels?.includes(what))) return fail(`section ${node} removed on ${remover}: kept, without the other device's mark (${what})`);
    }
  }
  if (withPictures) {
    const lost = await picturesSurvive();
    if (lost) return fail(lost);
    if ([...conflicted].some(isPicturePath)) return fail('a picture went to the conflict screen');
    // Both devices and the storage hold the same picture files; nothing waits; the list names the files.
    const there = new Map<string, string>();
    for (const path of remotePictures.paths()) if (!junk.has(path)) there.set(path, await pictureDigest(remotePictures.bytes(path)!));
    const same = (rows: Map<string, { digest: string }>) => rows.size === there.size && [...rows].every(([path, r]) => there.get(path) === r.digest);
    for (const d of [A, B]) {
      const snap = await d.store.pictureSyncSnapshot(id);
      if (snap.tombstones.length) return fail(`${name(d)} picture tombstones left: ${JSON.stringify(snap.tombstones)}`);
      const dirtyPictures = snap.files.filter((f) => f.dirty).map((f) => f.path);
      if (dirtyPictures.length) return fail(`${name(d)} pictures left waiting: ${dirtyPictures}`);
      if (!same(new Map(snap.files.map((f) => [f.path, f])))) return fail(`${name(d)} and the storage hold different pictures: ${snap.files.map((f) => f.path)} / ${[...there.keys()]}`);
      const inImages = snap.files.filter((f) => f.path.startsWith('images/')).map((f) => f.path).sort();
      const m = await d.store.loadManifest(id);
      const listedPaths = picturesOf(m).map((e) => picturePath(e.id, e.ext)).sort();
      if (JSON.stringify(inImages) !== JSON.stringify(listedPaths)) return fail(`${name(d)} picture list ${listedPaths} != files ${inImages}`);
      if (typeof m.cover === 'string' && !picturesOf(m).some((e) => e.id === m.cover)) return fail(`${name(d)} cover names a picture not in the list`);
      // A device on the step 7 build pushes a clean trash copy back after the picture was restored here: the picture can
      // then be live and in the trash at once, the same on both devices and in the storage (F27: accepted, nothing is lost).
      for (const f of olderB === 'step7' ? [] : snap.files) {
        const twin = f.path.startsWith('images/') ? snap.files.find((t) => t.path === f.path.replace('images/', 'trash/')) : undefined;
        if (twin && twin.digest === f.digest) return fail(`${name(d)} ${f.path} is in images/ and in the trash with the same bytes`);
      }
    }
  }
  // Word records: never on the conflict screen, never in the history; no counter went down; and
  // both devices and the storage hold exactly what each device counted.
  if ([...conflicted].some((p) => p.startsWith('stats/'))) return fail('a word record went to the conflict screen');
  const down = await statsWentDown();
  if (down) return fail(down);
  for (const d of countDevices) {
    const kept = JSON.stringify([await d.store.history.db.versions.toArray(), await d.store.history.db.texts.toArray()]);
    if (/deva{9}|devb{9}/.test(kept)) return fail(`${name(d)} keeps a word record in its history`);
  }
  for (const [device, days] of counted) {
    const path = statsPath(device);
    const want = JSON.stringify(Object.entries(days).sort(([a], [b]) => (a < b ? -1 : 1)));
    const daysOf = (text: string | undefined) => {
      try {
        return text === undefined ? 'no file' : JSON.stringify(Object.entries(parseStats(text).days));
      } catch {
        return 'unreadable';
      }
    };
    const inStorage = remoteFiles().get(path)?.text;
    if (daysOf(inStorage) !== want) return fail(`the storage holds ${daysOf(inStorage)} for ${path}; ${device} counted ${want}`);
    for (const d of countDevices) {
      const held = (await row(d, id, path))?.text;
      if (held !== inStorage) return fail(`${name(d)} and the storage hold different copies of ${path}: ${daysOf(held)}`);
    }
  }
  // Share records: never on the conflict screen, in the history or in the trash; none lost; and
  // each is, on both devices and in the storage, the record the rules give.
  if ([...conflicted].some(isSharePath)) return fail('a share record went to the conflict screen');
  const lostShare = await shareLost();
  if (lostShare) return fail(lostShare);
  for (const d of [A, B]) {
    if ((await d.store.db.conflicts.toArray()).some((c) => isSharePath(c.path))) return fail(`${name(d)} holds a conflict for a share record`);
    const kept = JSON.stringify([await d.store.history.db.versions.toArray(), await d.store.history.db.texts.toArray()]);
    if (/fake-share|fake-perm/.test(kept)) return fail(`${name(d)} keeps a share record in its history`);
    if ((await d.store.listFiles(id)).some((f) => !isSharePath(f.path) && /fake-share|fake-perm/.test(f.text))) return fail(`${name(d)} holds a share record’s text outside its own file`);
  }
  for (const [shareId, ops] of shareOps) {
    const path = sharePath(shareId);
    const inStorage = remoteFiles().get(path)?.text;
    if (inStorage === undefined) return fail(`the storage does not hold ${path}`);
    for (const d of [A, B]) {
      if ((await row(d, id, path))?.text !== inStorage) return fail(`${name(d)} and the storage hold different copies of ${path}`);
    }
    const r = parseShareFile(path, inStorage);
    if (!r) return fail(`${path} cannot be read`);
    const newest = ops.links.reduce<{ at: string; remoteId: string } | null>((best, l) => (!best || Date.parse(l.at) > Date.parse(best.at) ? l : best), null);
    const heldNewest = (list: { held: string | null; at: string }[]) => list.filter((x) => x.held === (newest?.at ?? null)).map((x) => x.at).sort()[0] ?? null;
    const want = {
      where: ops.where,
      remoteId: newest?.remoteId ?? null,
      linkCreatedAt: newest?.at ?? null,
      stoppedAt: heldNewest(ops.stops),
      copyDeletedAt: heldNewest(ops.deletes),
      removedAt: heldNewest(ops.removes),
      access: ops.access.access,
      updatedAt: ops.last,
    };
    const got = { where: r.where, remoteId: r.remoteId, linkCreatedAt: r.linkCreatedAt, stoppedAt: r.stoppedAt, copyDeletedAt: r.copyDeletedAt, removedAt: r.removedAt, access: r.access, updatedAt: r.updatedAt };
    if (JSON.stringify(got) !== JSON.stringify(want)) return fail(`share ${shareId} is ${JSON.stringify(got)}; the rules give ${JSON.stringify(want)}`);
    // F14: a record whose newest link is newer than every stop (and every deletion of a copy) is active.
    const after = (list: { at: string }[]) => list.some((x) => newest !== null && Date.parse(x.at) > Date.parse(newest.at));
    if (newest && !after(ops.stops) && !after(ops.deletes) && !hasActiveLink(r)) return fail(`share ${shareId} has a link newer than every stop and does not show as active`);
    // F32: an active link is never out of the list.
    if (hasActiveLink(r) && r.removedAt !== null) return fail(`share ${shareId} is active and removed from the list`);
  }
  const broken = over?.check();
  if (broken) return fail(broken);
  return null;
}

/**
 * Consumes a failNext that was armed but never fired, so it does not leak into the next pass.
 * (An unfired failAfterNext stays armed and hits a later write: one more lost response.)
 */
async function disarm(d: { provider: Hooked }): Promise<void> {
  if (d.provider instanceof TestS3Provider) return d.provider.disarm(); // the same, without listing the bucket
  await d.provider.listProjects().catch(() => undefined);
}
