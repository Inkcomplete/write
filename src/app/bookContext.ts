// The context the assistant sends about the scene being written, from the open book: the other
// scenes' cards from the store (unsaved edits first) and this scene with the editor's own text.
import { useProject } from './useProject';
import { pendingBibleSaveFor, pendingSaveExt, pendingSaveFor } from './autosave';
import { getStore } from './store';
import { NotFoundError } from '../store/projectStore';
import { buildContext, titleOf, type BibleEntry, type ContextInput, type WorldSent } from '../assistant/context';
import { buildWorldRules, type WorldRules } from '../assistant/worldRules';
import { buildCardAsk, type CardAskRequest } from '../assistant/worldAsk';
import { buildSelectionCheck, type SelectionCheck } from '../assistant/worldSelection';
import { setWorldNotice } from '../assistant/assistantStore';
import { getVault } from '../vault/vault';
import { readyWorld, useWorld } from './useWorld';
import { pendingCardSaveFor } from './autosave';
import { plural } from './format';
import type { World } from '../world/model';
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

/** The open book's world, once read; read now when the book is open but its world tab never was. */
async function openBookWorld(projectId: string): Promise<World | null> {
  if (useWorld.getState().projectId !== projectId && useProject.getState().manifest?.id === projectId) void useWorld.getState().load(projectId);
  return readyWorld(projectId);
}

/** Reads the open book's world if it is not read yet (its tab may never have been opened). Reads only; sends nothing. */
export function readBookWorld(projectId: string): void {
  void openBookWorld(projectId);
}

/** The world with each card's unsaved title and text in place of what is stored. */
function withUnsaved(projectId: string, world: World): World {
  const cards = new Map(world.cards);
  for (const [id, card] of world.cards) {
    const typed = pendingCardSaveFor(projectId, id);
    if (typed) cards.set(id, { ...card, title: typed.meta.title, body: typed.body });
  }
  return { ...world, cards };
}

/**
 * The world's rules (Rule the World) to send with a request of the open book: null unless a key is
 * saved, the book's assistant is on, "Check against the world’s rules" is on and a Settled card is
 * on a live board. Read fresh for every request, the latest typed text of a card first. Never used
 * by a fix.
 */
export async function loadWorldRules(projectId: string): Promise<WorldRules | null> {
  if (!(await worldRulesAllowed(projectId))) return null;
  const world = await openBookWorld(projectId);
  // Asked again once the world is read: a switch turned off meanwhile wins.
  if (!world || !(await worldRulesAllowed(projectId))) return null;
  return buildWorldRules(withUnsaved(projectId, world));
}

/** Whether the world's rules may go now: a key saved, the book's assistant on and "Check against the world’s rules" on. */
async function worldRulesAllowed(projectId: string): Promise<boolean> {
  if ((await getVault()).state === 'none') return false;
  const settings = getSettings();
  return !settings.perBook[projectId]?.assistantOff && settings.assistant.worldRules === 'on';
}

/** Why Check the selection sends nothing: a gate closed, the world could not be read, or no card is Settled. */
export type SelectionCheckBlock = 'blocked' | 'unreadable' | 'no-settled';

/**
 * Check the selection (Rule the World): the request that checks `passage`, the text highlighted in
 * the open book, against the world's rules, or why it cannot go. The same gates as loadWorldRules,
 * asked again once the world is read; the latest typed title and text of each card first.
 */
export async function loadSelectionCheck(projectId: string, passage: string): Promise<SelectionCheck | SelectionCheckBlock> {
  if (!(await worldRulesAllowed(projectId))) return 'blocked';
  const world = await openBookWorld(projectId);
  // Asked again once the world is read: a switch turned off meanwhile wins.
  if (!(await worldRulesAllowed(projectId))) return 'blocked';
  if (!world) return 'unreadable';
  return buildSelectionCheck(withUnsaved(projectId, world), passage) ?? 'no-settled';
}

/**
 * What Check the selection would send for `passage` now, for "What is sent" before pressing: the
 * same builder, on the open book's world as read (the latest typed text of each card first). Null
 * while the world is not read (readBookWorld reads it). Sends nothing.
 */
export function previewSelectionCheck(projectId: string, passage: string): SelectionCheck['sent'] | 'no-settled' | null {
  const state = useWorld.getState();
  if (state.projectId !== projectId || state.loaded !== 'ready') return null;
  return buildSelectionCheck(withUnsaved(projectId, state.world), passage)?.sent ?? 'no-settled';
}

/** Why a card question cannot be asked: no key saved, "Questions about your world" off, or the book's assistant off. */
export type CardAskBlock = 'no-key' | 'switch-off' | 'book-off';

/**
 * A question about a card of the open book (Rule the World, Task 10), or why it cannot be asked.
 * Nothing is read unless a key is saved, "Questions about your world" is on and the book's
 * assistant is on. The world is read fresh, the latest typed title and text of each card first.
 * Null when the card is not live, or the book's world is not loaded or could not be read.
 */
export async function loadCardAsk(projectId: string, cardId: string, question: string): Promise<CardAskRequest | CardAskBlock | null> {
  const blocked = async (): Promise<CardAskBlock | null> => {
    if ((await getVault()).state === 'none') return 'no-key';
    const settings = getSettings();
    if (settings.assistant.worldAsk !== 'on') return 'switch-off';
    if (settings.perBook[projectId]?.assistantOff) return 'book-off';
    return null;
  };
  const before = await blocked();
  if (before) return before;
  const world = await openBookWorld(projectId);
  // Asked again once the world is read: a switch turned off meanwhile wins.
  const after = await blocked();
  if (after) return after;
  if (!world) return null;
  return buildCardAsk(withUnsaved(projectId, world), cardId, question);
}

/** The rules for a request, saying once per book (the panel) when some Settled cards did not fit. */
async function worldFor(projectId: string): Promise<{ world: WorldRules } | Record<string, never>> {
  const world = await loadWorldRules(projectId);
  if (!world) return {};
  const left = world.leftOut.length;
  if (left > 0) {
    setWorldNotice(projectId, `${plural(left, 'settled card')} did not fit and ${left === 1 ? 'was' : 'were'} not sent to Claude. Rule the World shows which.`);
  }
  return { world };
}

export function bookContext(projectId: string, sceneId: string): (body: string) => Promise<ReturnType<typeof buildContext>> {
  return async (body) => {
    const { manifest, scene } = useProject.getState();
    if (!manifest || manifest.id !== projectId) throw new Error('The book is not open.');
    const meta = pendingSaveFor(projectId, sceneId)?.meta ?? (scene?.meta.id === sceneId ? scene.meta : null);
    if (!meta) throw new Error('The scene is not open.');
    const scenes = await loadContextScenes(getStore(), projectId, manifest, { meta, body }, ownScenes(projectId, manifest));
    return buildContext({ manifest, scenes, currentSceneId: sceneId, bible: await loadBible(projectId), ...(await worldFor(projectId)) });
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
export async function askContext(
  projectId: string,
  sceneId: string,
): Promise<{ stable: string[]; scene: string; title: string; body: string; world?: WorldSent }> {
  const latest = await latestScene(projectId, sceneId);
  const { stable, scene, body, world } = await bookContext(projectId, sceneId)(latest.body);
  return { stable, scene, title: titleOf(latest.meta), body, ...(world ? { world } : {}) };
}

/** Every scene of the open book with its full text (unsaved edits first), for the whole-book check. */
export async function wholeBookInput(projectId: string): Promise<ContextInput> {
  const { manifest } = useProject.getState();
  if (!manifest || manifest.id !== projectId) throw new Error('The book is not open.');
  const scenes = await loadContextScenes(getStore(), projectId, manifest, null, { ...ownScenes(projectId, manifest), allText: true });
  return { manifest, scenes, currentSceneId: '', bible: await loadBible(projectId), ...(await worldFor(projectId)) };
}
