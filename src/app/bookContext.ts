// The context the assistant sends about the scene being written, from the open book: the other
// scenes' cards from the store (unsaved edits first) and this scene with the editor's own text.
import { useProject } from './useProject';
import { pendingBibleSaveFor, pendingSaveExt, pendingSaveFor } from './autosave';
import { getStore } from './store';
import { NotFoundError } from '../store/projectStore';
import { buildContext, titleOf, type BibleEntry, type ContextInput } from '../assistant/context';
import { getSettings } from '../settings/settings';
import type { BibleMeta, Manifest, SceneMeta } from '../project/types';
import { sceneExt } from '../project/paths';
import { loadContextScenes } from '../assistant/contextScenes';

/**
 * The story bible as the assistant gets it: each entry's title, other names and latest text
 * (unsaved edits first, then the store), read fresh for every request. Nothing is read, so
 * nothing can be sent, while the book's assistant is off.
 */
async function loadBible(projectId: string): Promise<BibleEntry[]> {
  if (getSettings().perBook[projectId]?.assistantOff) return [];
  const entries: BibleEntry[] = [];
  for (const { id } of useProject.getState().bible) {
    const latest = pendingBibleSaveFor(projectId, id) ?? (await readOrNull(projectId, id));
    if (latest) entries.push({ name: latest.meta.title, aliases: latest.meta.aliases, text: latest.body });
  }
  return entries;
}

async function readOrNull(projectId: string, id: string): Promise<{ meta: BibleMeta; body: string } | null> {
  try {
    return await getStore().readBibleEntry(projectId, id);
  } catch (e) {
    if (e instanceof NotFoundError) return null;
    throw e;
  }
}

/**
 * What the typo fixer must never change: every title and other name in the story bible, and each
 * word of them (the fixer compares one word at a time). From the in-memory index, so it is
 * synchronous.
 */
export function bibleNames(bible: readonly Pick<BibleMeta, 'title' | 'aliases'>[]): string[] {
  const names = new Set<string>();
  for (const name of bible.flatMap((b) => [b.title, ...b.aliases])) {
    const whole = name.trim();
    if (!whole) continue;
    names.add(whole);
    // Of a longer name, only its capitalised words of four letters or more ("The Salt Road":
    // Salt, Road), so "the", "of" and "and" in a title do not stop their own typos being fixed.
    for (const word of whole.split(/[^\p{L}\p{N}'’]+/u)) {
      if (word.length > 3 && /^\p{Lu}/u.test(word)) names.add(word);
    }
  }
  return [...names];
}

/** The names the typo fixer protects now: the index, with entries that have an unsaved edit as edited. */
export function currentBibleNames(projectId: string): string[] {
  return bibleNames(
    useProject.getState().bible.map((b) => pendingBibleSaveFor(projectId, b.id)?.meta ?? b),
  );
}

/**
 * Where the context reads the book's scenes from: unsaved edits first, then the store; only files
 * of the book's own kind (`.md` in a novel, `.fountain` in a screenplay), so a stray file of the
 * other kind is never sent.
 */
function ownScenes(projectId: string, manifest: Pick<Manifest, 'kind'>) {
  const ext = sceneExt(manifest.kind);
  return {
    ext,
    unsaved: (id: string) => {
      const save = pendingSaveFor(projectId, id);
      return save && { ...save, ext: pendingSaveExt(projectId, id)! };
    },
  };
}

export function bookContext(projectId: string, sceneId: string): (body: string) => Promise<ReturnType<typeof buildContext>> {
  return async (body) => {
    const { manifest, scene } = useProject.getState();
    if (!manifest || manifest.id !== projectId) throw new Error('The book is not open.');
    const meta = pendingSaveFor(projectId, sceneId)?.meta ?? (scene?.meta.id === sceneId ? scene.meta : null);
    if (!meta) throw new Error('The scene is not open.');
    const scenes = await loadContextScenes(getStore(), projectId, manifest, { meta, body }, ownScenes(projectId, manifest));
    return buildContext({ manifest, scenes, currentSceneId: sceneId, bible: await loadBible(projectId) });
  };
}

/** The scene's latest text and card: unsaved edits first, then the store. */
async function latestScene(projectId: string, sceneId: string): Promise<{ meta: SceneMeta; body: string }> {
  return pendingSaveFor(projectId, sceneId) ?? (await getStore().readScene(projectId, sceneId));
}

/**
 * The context of a question about scene `sceneId`, with its latest text, and its title. `body` is
 * that text exactly as it goes in `scene` (each picture as its marker, F22), so the writer's notes
 * are placed against what is sent (F18).
 */
export async function askContext(projectId: string, sceneId: string): Promise<{ stable: string[]; scene: string; title: string; body: string }> {
  const latest = await latestScene(projectId, sceneId);
  const { stable, scene, body } = await bookContext(projectId, sceneId)(latest.body);
  return { stable, scene, title: titleOf(latest.meta), body };
}

/** Every scene of the open book with its full text (unsaved edits first), for the whole-book check. */
export async function wholeBookInput(projectId: string): Promise<ContextInput> {
  const { manifest } = useProject.getState();
  if (!manifest || manifest.id !== projectId) throw new Error('The book is not open.');
  const scenes = await loadContextScenes(getStore(), projectId, manifest, null, { ...ownScenes(projectId, manifest), allText: true });
  return { manifest, scenes, currentSceneId: '', bible: await loadBible(projectId) };
}
