// What is sent with each request. Pure and deterministic: the same book gives the same bytes
// whatever order its parts arrive in, and nothing here reads a clock, a random source or an id
// that is not the writer's. Any change before the cache breakpoint makes the writer pay for a
// fresh cache, so only what the writer wrote decides the stable part.
import { sceneIds } from '../project/binder';
import { scenePage } from '../project/sceneFile';
import type { Manifest, SceneMeta } from '../project/types';
import { CONTEXT_TEXT as T } from './prompts';
import { BIBLE_LIMITS } from './defaults';
import { estimateTokens } from './estimateTokens';
import { pictureTextForClaude, withoutPictureMarkers } from '../project/pictures';
import { countWords } from '../project/wordCount';
import type { WorldRules } from './worldRules';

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
  /**
   * The world's rules (Rule the World), only when "Check against the world’s rules" is on and the
   * book has a Settled card: the first stable part. Without it nothing returned changes.
   */
  world?: WorldRules;
}

/** What a request with the world's rules carries beside its text: the rules by number, and the cards left out. */
export type WorldSent = Pick<WorldRules, 'rules' | 'leftOut'>;

const worldOf = (input: Pick<ContextInput, 'world'>): { world: WorldSent } | Record<string, never> =>
  input.world ? { world: { rules: input.world.rules, leftOut: input.world.leftOut } } : {};
const worldBlock = (input: Pick<ContextInput, 'world'>): string[] => (input.world ? [input.world.block] : []);

/** Code-point order: the same on every device, unlike a locale-aware comparison. */
const byCodePoint = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** One line: line breaks become single spaces, so a synopsis or fact cannot pass for a heading. */
const oneLine = (text: string): string => text.replace(/\s*[\r\n]+\s*/g, ' ').trim();

/** A scene's title on one line, or the untitled label. */
export const titleOf = (meta: Pick<SceneMeta, 'title'>): string => oneLine(meta.title) || T.untitled;

/** Scenes in manuscript order; scenes not in the binder (trashed) and note pages are left out. */
function inOrder(input: ContextInput): { position: number; scene: ContextScene }[] {
  const byId = new Map(input.scenes.map((s) => [s.meta.id, s]));
  const notes = new Set(input.scenes.filter((s) => scenePage(s.meta) === 'note').map((s) => s.meta.id));
  return sceneIds(input.manifest.binder, notes).flatMap((id, i) => {
    const scene = byId.get(id);
    return scene ? [{ position: i + 1, scene }] : [];
  });
}

function cardLines(position: number, meta: SceneMeta): string[] {
  const lines = [`## ${T.scene} ${position}: ${titleOf(meta)}`];
  if (oneLine(meta.synopsis)) lines.push(`${T.synopsis}: ${oneLine(meta.synopsis)}`);
  const facts = meta.facts.map(oneLine).filter((f) => f !== '');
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
    return `${head}\n${pictureTextForClaude(e.text).trim()}`;
  });
  return [`# ${heading}\n\n${parts.join('\n\n')}`];
}

const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Whether `name` appears in `text` as a whole word (not inside a longer word), ignoring case and
 * the Unicode form either was typed in. `text` must already be NFC.
 */
const straight = (s: string): string => s.replace(/[\u2018\u2019\u02BC]/g, "'");

/** Where `name` last appears in `text` as a whole word (curly and straight apostrophes alike), or -1. */
function lastMention(text: string, name: string): number {
  const n = straight(name.normalize('NFC').trim());
  if (!n) return -1;
  const re = new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRegExp(n)}(?![\\p{L}\\p{N}_])`, 'giu');
  let at = -1;
  for (const m of text.matchAll(re)) at = m.index;
  return at;
}

/**
 * The named entries that fit BIBLE_LIMITS: those mentioned nearest the end of the scene first
 * (then by name), each whole or not at all. The block is still ordered by `bibleBlock`.
 */
function withinLimit(found: { e: BibleEntry; at: number }[]): BibleEntry[] {
  const ranked = [...found].sort((a, b) => b.at - a.at || byCodePoint(a.e.name, b.e.name) || byCodePoint(a.e.text, b.e.text));
  const kept: BibleEntry[] = [];
  let used = 0;
  for (const { e } of ranked) {
    const cost = estimateTokens([bibleBlock('', [e]).join('')]);
    if (used + cost > BIBLE_LIMITS.maxTokens) continue;
    used += cost;
    kept.push(e);
  }
  return kept;
}

/**
 * The context for a request about the scene being written. `stable` (every other scene's title,
 * synopsis and facts — never their text — then the story bible entries named in the scene) goes
 * before the cache breakpoint; `scene` (its title, synopsis and full text) goes after it. `body` is
 * the scene's text exactly as it is in `scene`: each picture as `[picture: <description>]` (F22).
 * Every text that reaches a request passes through here or estimateWholeBook, and every picture
 * line is turned into its marker here, once.
 */
export function buildContext(input: ContextInput): { stable: string[]; scene: string; body: string; world?: WorldSent } {
  const ordered = inOrder(input);
  const current = ordered.find(({ scene }) => scene.meta.id === input.currentSceneId)?.scene;
  if (!current) throw new Error('The scene being written is not in the manuscript.');
  const { meta } = current;
  const body = pictureTextForClaude(current.body ?? '');

  const said = straight(`${meta.title}\n${meta.synopsis}\n${body}`.normalize('NFC'));
  const named = withinLimit(
    input.bible.flatMap((e) => {
      const at = Math.max(...[e.name, ...e.aliases].map((n) => lastMention(said, n)));
      return at < 0 ? [] : [{ e, at }];
    }),
  );

  const cards = ordered.map(({ position, scene }) =>
    scene === current ? T.currentHere : cardLines(position, scene.meta).join('\n'),
  );
  const others = ordered.length > 1 ? [`# ${T.otherScenes}\n\n${cards.join('\n\n')}`] : [];

  const synopsis = oneLine(meta.synopsis) ? [`${T.synopsis}: ${oneLine(meta.synopsis)}`] : [];
  const scene = [`# ${T.currentScene}: ${titleOf(meta)}`, ...synopsis, '', body].join('\n');

  // The world's rules go first: they change least. The bible block goes last: the names used change
  // as the writer types, the other scenes do not.
  return { stable: [...worldBlock(input), ...others, ...bibleBlock(T.bible, named)], scene, body, ...worldOf(input) };
}

/**
 * What the whole-book check sends, and so what `countTokens` is asked to count: the world's rules
 * (when given) and every bible entry as the stable part, then every scene's title, synopsis and full text in manuscript order.
 * `currentSceneId` is not used. Every scene in the manuscript must come with its text.
 */
export function estimateWholeBook(input: ContextInput): { stable: string[]; volatile: string; world?: WorldSent } {
  const scenes = inOrder(input).map(({ position, scene }) => {
    if (scene.body === undefined) throw new Error('The text of every scene is needed.');
    const card = cardLines(position, { ...scene.meta, facts: [] });
    return `${card.join('\n')}\n\n${pictureTextForClaude(scene.body)}`;
  });
  return {
    stable: [...worldBlock(input), ...bibleBlock(T.wholeBible, input.bible)],
    volatile: `# ${T.wholeBook}\n\n${scenes.join('\n\n')}`,
    ...worldOf(input),
  };
}

/**
 * The scenes as the whole-book check numbers them ("Scene 3"), in manuscript order, so a finding
 * that names a number can be shown with its scene.
 */
export function sceneNumbers(input: Pick<ContextInput, 'manifest' | 'scenes'>): { position: number; id: string; title: string }[] {
  return inOrder({ ...input, currentSceneId: '', bible: [] }).map(({ position, scene }) => ({
    position,
    id: scene.meta.id,
    title: titleOf(scene.meta),
  }));
}

/** The writer's words in a text as sent, for a figure shown to them: a picture's marker is not their words. */
export function countWordsSent(text: string): number {
  return countWords(withoutPictureMarkers(text));
}
