// The world's rules (Rule the World, Task 9): the Settled cards on live boards, as Claude reads them
// with notes, questions, continuations and the whole-book check when "Check against the world’s
// rules" is on. Pure and deterministic: the same world gives the same bytes, and moving a card on a
// board changes nothing (plan D7), so tidying a board never costs a fresh cache.
//
// Only a Settled live card is a rule. An idea's or an open question's text is never written here:
// a line from a rule to such a card names it by title with its state said beside it. A line to a
// card that is not live (in the trash, on a board in the trash) is not written. A picture goes as
// its description, never its path or caption.
import { pictureTextForClaude } from '../project/pictures';
import { isLive, type World, type WorldCard } from '../world/model';
import type { CardState } from '../world/types';
import { WORLD_LIMITS } from './defaults';
import { estimateTokens } from './estimateTokens';
import { WORLD_TEXT as T } from './prompts';
import { plural } from '../project/plural';

export interface WorldRuleRef {
  /** Its number in the block, `[n]`. */
  number: number;
  cardId: string;
  title: string;
}

export interface WorldRules {
  block: string;
  /** The cards sent, by number. */
  rules: WorldRuleRef[];
  /** Settled live cards that did not fit WORLD_LIMITS, in the order of D7. */
  leftOut: { cardId: string; title: string }[];
  /** The block's size, by the app's own estimate. */
  tokens: number;
}

/** Code-point order: the same on every device. */
export const byCodePoint = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** One line: line breaks (vertical tab and form feed too, as noHeadings counts them) become single spaces, so a title cannot pass for a heading of its own. */
export const oneLine = (text: string): string => text.replace(/\s*[\r\n\u000B\u000C\u0085\u2028\u2029]+\s*/g, ' ').trim();

/**
 * A line of text that starts with `#` (after any spaces) gets a backslash before it, so it cannot
 * pass for a heading of the request. Every line break counts, NEL, vertical tab, form feed and the
 * Unicode separators too, not only those `^` with the `m` flag knows.
 */
export const noHeadings = (text: string): string => text.replace(/(^|[\n\r\u000B\u000C\u0085\u2028\u2029])([ \t]*)#/g, '$1$2\\#');

export const cardTitle = (c: Pick<WorldCard, 'title'>): string => oneLine(c.title) || T.untitledCard;

/**
 * A line as a plain sentence: "Devourers feeds The Emptiness (an idea, not settled)." A sentence
 * whose first title starts with `#` gets a backslash before it, so it cannot pass for a heading.
 */
export function lineSentence(from: string, label: string, to: string, toState: CardState): string {
  const said = oneLine(label) || T.linked;
  const state = toState === 'idea' ? T.idea : toState === 'question' ? T.question : '';
  const sentence = `${oneLine(from)} ${said} ${oneLine(to)}${state}.`;
  return sentence.startsWith('#') ? `\\${sentence}` : sentence;
}

/**
 * The world's rules, or null when no Settled card is on a live board. D7: boards in their order,
 * within a board by title (code-point order, then id), each card whole or not at all; one that does
 * not fit is skipped and the next tried. Numbers count the cards sent. `except`: cards given
 * elsewhere in the request (a card question gives the card and its neighbours whole), left out here.
 * `lineTo`: when given, a card's line is written only when its other card passes (a card question
 * names only cards it sends); otherwise every line to a live card is.
 */
export function buildWorldRules(world: World, except: ReadonlySet<string> = new Set(), lineTo?: (card: WorldCard) => boolean): WorldRules | null {
  const settled: { card: WorldCard; board: string }[] = [];
  for (const b of world.boards) {
    const on = [...world.cards.values()].filter((c) => c.boardId === b.id && c.state === 'settled' && isLive(world, c) && !except.has(c.id));
    on.sort((x, y) => byCodePoint(cardTitle(x), cardTitle(y)) || byCodePoint(x.id, y.id));
    for (const card of on) settled.push({ card, board: oneLine(b.name) || T.untitledBoard });
  }
  if (settled.length === 0) return null;

  const head = `# ${T.heading}`;
  const section = (number: number, { card, board }: { card: WorldCard; board: string }): string => {
    const title = cardTitle(card);
    const text = noHeadings(pictureTextForClaude(card.body).trim());
    // world.lines holds only lines between live cards; checked again here all the same.
    const lines = world.lines.flatMap((l) => {
      const to = l.from === card.id ? world.cards.get(l.to) : undefined;
      return to && isLive(world, to) && (!lineTo || lineTo(to)) ? [lineSentence(title, l.label, cardTitle(to), to.state)] : [];
    });
    return [`## [${number}] ${title} (${T.board}: ${board})`, ...(text ? [text] : []), ...lines].join('\n');
  };

  const kept: string[] = [];
  const rules: WorldRuleRef[] = [];
  const leftOut: WorldRules['leftOut'] = [];
  let used = estimateTokens([head]);
  for (const s of settled) {
    const part = section(rules.length + 1, s);
    const cost = estimateTokens([`\n\n${part}`]);
    if (used + cost > WORLD_LIMITS.maxTokens) {
      leftOut.push({ cardId: s.card.id, title: cardTitle(s.card) });
      continue;
    }
    used += cost;
    kept.push(part);
    rules.push({ number: rules.length + 1, cardId: s.card.id, title: cardTitle(s.card) });
  }
  const block = [head, ...kept].join('\n\n');
  return { block, rules, leftOut, tokens: estimateTokens([block]) };
}

const n = (x: number): string => x.toLocaleString('en-GB');
/** Tokens to the nearest 100, never below 100. */
const about = (tokens: number): string => n(Math.max(100, Math.round(tokens / 100) * 100));

/**
 * What the world view says Claude reads. `why`: `on` (the switch and the book's assistant are on),
 * `switch-off` ("Check against the world’s rules" is off), `book-off` (the assistant is off for
 * this book), `unreadable` (the world's files could not be read).
 */
export function worldReadsText(rules: WorldRules | null, why: 'on' | 'switch-off' | 'book-off' | 'unreadable'): string {
  if (why === 'unreadable') return 'Claude cannot read your boards just now.';
  if (why === 'book-off') return 'Claude reads nothing from your boards: the assistant is off for this book.';
  if (why === 'switch-off') return 'Claude reads nothing from your boards. To change that, switch on “Check against the world’s rules” in Settings.';
  if (!rules) return 'Claude reads nothing yet: no card is marked Settled.';
  const total = rules.rules.length + rules.leftOut.length;
  if (rules.leftOut.length > 0) {
    return `Claude reads ${n(rules.rules.length)} of ${plural(total, 'settled card')}, about ${about(rules.tokens)} tokens. The rest do not fit.`;
  }
  return `Claude reads ${plural(rules.rules.length, 'settled card')}, about ${about(rules.tokens)} tokens`;
}
