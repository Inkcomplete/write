// What is sent with each request. Pure and deterministic: the same book gives the same bytes
// whatever order its parts arrive in, and nothing here reads a clock, a random source or an id
// that is not the writer's. Any change before the cache breakpoint makes the writer pay for a
// fresh cache, so only what the writer wrote decides the stable part.
import { sceneIds } from '../project/binder';
import type { Manifest, SceneMeta } from '../project/types';
import { CONTEXT_TEXT as T } from './prompts';

export interface ContextScene {
  meta: SceneMeta;
  /** The full text; only the scene being written needs it (and every scene for the whole book). */
  body?: string;
}

export interface BibleEntry {
  name: string;
  aliases: string[];
  text: string;
}

export interface ContextInput {
  /** Only the binder is read: it gives manuscript order, and a trashed scene is not in it. */
  manifest: Pick<Manifest, 'binder'>;
  scenes: ContextScene[];
  currentSceneId: string;
  /** The story bible (step 4); an empty list until then. */
  bible: BibleEntry[];
}

/** Code-point order: the same on every device, unlike a locale-aware comparison. */
const byCodePoint = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const titleOf = (meta: SceneMeta): string => meta.title.trim() || T.untitled;

/** Scenes in manuscript order; scenes not in the binder (trashed) are left out. */
function inOrder(input: ContextInput): { position: number; scene: ContextScene }[] {
  const byId = new Map(input.scenes.map((s) => [s.meta.id, s]));
  return sceneIds(input.manifest.binder).flatMap((id, i) => {
    const scene = byId.get(id);
    return scene ? [{ position: i + 1, scene }] : [];
  });
}

function cardLines(position: number, meta: SceneMeta): string[] {
  const lines = [`## ${T.scene} ${position}: ${titleOf(meta)}`];
  if (meta.synopsis.trim()) lines.push(`${T.synopsis}: ${meta.synopsis.trim()}`);
  const facts = meta.facts.map((f) => f.trim()).filter((f) => f !== '');
  if (facts.length) lines.push(`${T.facts}:`, ...facts.map((f) => `- ${f}`));
  return lines;
}

function bibleBlock(heading: string, entries: BibleEntry[]): string[] {
  if (entries.length === 0) return [];
  const sorted = [...entries].sort(
    (a, b) =>
      byCodePoint(a.name, b.name) || byCodePoint(a.aliases.join('\n'), b.aliases.join('\n')) || byCodePoint(a.text, b.text),
  );
  const parts = sorted.map((e) => {
    const aliases = e.aliases.map((a) => a.trim()).filter((a) => a !== '');
    const head = aliases.length ? `## ${e.name.trim()} (${T.alsoCalled}: ${aliases.join(', ')})` : `## ${e.name.trim()}`;
    return `${head}\n${e.text.trim()}`;
  });
  return [`# ${heading}\n\n${parts.join('\n\n')}`];
}

const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Whether `name` appears in `text` as a whole word (not inside a longer word), ignoring case. */
function mentions(text: string, name: string): boolean {
  const n = name.trim();
  if (!n) return false;
  return new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRegExp(n)}(?![\\p{L}\\p{N}_])`, 'iu').test(text);
}

/**
 * The context for a request about the scene being written. `stable` (story bible entries named
 * in the scene, then every other scene's title, synopsis and facts — never their text) goes
 * before the cache breakpoint; `scene` (its title, synopsis and full text) goes after it.
 */
export function buildContext(input: ContextInput): { stable: string[]; scene: string } {
  const ordered = inOrder(input);
  const current = ordered.find(({ scene }) => scene.meta.id === input.currentSceneId)?.scene;
  if (!current) throw new Error('The scene being written is not in the manuscript.');
  const { meta, body = '' } = current;

  const said = `${meta.title}\n${meta.synopsis}\n${body}`;
  const named = input.bible.filter((e) => [e.name, ...e.aliases].some((n) => mentions(said, n)));

  const cards = ordered.map(({ position, scene }) =>
    scene === current ? T.currentHere : cardLines(position, scene.meta).join('\n'),
  );
  const others = ordered.length > 1 ? [`# ${T.otherScenes}\n\n${cards.join('\n\n')}`] : [];

  const synopsis = meta.synopsis.trim() ? [`${T.synopsis}: ${meta.synopsis.trim()}`] : [];
  const scene = [`# ${T.currentScene}: ${titleOf(meta)}`, ...synopsis, '', body].join('\n');

  return { stable: [...bibleBlock(T.bible, named), ...others], scene };
}

/**
 * What the whole-book check sends, and so what `countTokens` is asked to count: every bible entry
 * as the stable part, then every scene's title, synopsis and full text in manuscript order.
 * `currentSceneId` is not used. Every scene in the manuscript must come with its text.
 */
export function estimateWholeBook(input: ContextInput): { stable: string[]; volatile: string } {
  const scenes = inOrder(input).map(({ position, scene }) => {
    if (scene.body === undefined) throw new Error('The text of every scene is needed.');
    const card = cardLines(position, { ...scene.meta, facts: [] });
    return `${card.join('\n')}\n\n${scene.body}`;
  });
  return { stable: bibleBlock(T.wholeBible, input.bible), volatile: `# ${T.wholeBook}\n\n${scenes.join('\n\n')}` };
}
