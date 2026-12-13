// Ask Claude on a card (Rule the World, Task 10): the request of one question about one card, and
// what the writer is told was sent. Pure: the same world and question give the same bytes.
//
// Sent: the card asked about (its text and its lines, out then in, as sentences), every live card
// one line away in either direction (on any board, in any state, each marked with its state so an
// idea is not taken for a rule) and the world's settled rules (within WORLD_LIMITS, whatever the
// rules switch says: this feature has its own). A card given in full as the card or a neighbour is
// not given again among the rules, and a settled card's line is written only when the card at its
// other end is sent too. Nothing else: a card two lines away (not even its title), a card in the
// trash or on a board in the trash is never sent. A picture goes as its description, never its
// path or caption.
//
// `sent` is built from the very lists the request text is written from, so "What is sent" lists
// exactly what goes.
import { pictureTextForClaude } from '../project/pictures';
import { connectionsOf, isLive, type World, type WorldCard } from '../world/model';
import type { CardState } from '../world/types';
import { WORLD_ASK_TEXT as A, WORLD_TEXT as T } from './prompts';
import { buildWorldRules, byCodePoint, cardTitle, lineSentence, noHeadings, oneLine } from './worldRules';

export const READY_QUESTIONS = ['What does this contradict?', 'What is missing here?', 'What follows from this?'] as const;

export interface CardAskRequest {
  instructions: string;
  stable: string[];
  volatile: string;
  /** What goes, by title: the card, the cards one line away, the settled rules sent, and how many settled cards did not fit. */
  sent: { card: string; neighbours: string[]; settled: string[]; leftOut: number };
}

const STATE_SAID: Record<CardState, string> = { settled: A.settled, idea: A.idea, question: A.openQuestion };

/** A card's text as sent: pictures as their descriptions, no line read as a heading. */
const textOf = (card: WorldCard): string => noHeadings(pictureTextForClaude(card.body).trim());

/**
 * The request of `question` about the card, or null when the card is not live (in the trash, on a
 * board in the trash, or not on a board).
 */
export function buildCardAsk(world: World, cardId: string, question: string): CardAskRequest | null {
  const card = world.cards.get(cardId);
  if (!card || !isLive(world, card)) return null;
  const boardName = (c: WorldCard) => oneLine(world.boards.find((b) => b.id === c.boardId)?.name ?? '') || T.untitledBoard;
  const boardAt = (c: WorldCard) => world.boards.findIndex((b) => b.id === c.boardId);
  // D7: boards in their order, within a board by title (code-point order), then id.
  const d7 = (a: WorldCard, b: WorldCard) => boardAt(a) - boardAt(b) || byCodePoint(cardTitle(a), cardTitle(b)) || byCodePoint(a.id, b.id);
  const section = (c: WorldCard, lines: string[] = []) => {
    const text = textOf(c);
    return [`## ${cardTitle(c)} (${T.board}: ${boardName(c)}; ${STATE_SAID[c.state]})`, ...(text ? [text] : []), ...lines].join('\n');
  };

  const { out, in: into } = connectionsOf(world, cardId);
  const liveOut = out.filter((o) => o.card && o.card.id !== cardId && isLive(world, o.card)).sort((a, b) => d7(a.card, b.card));
  const liveIn = into.filter((i) => i.card && i.card.id !== cardId && isLive(world, i.card)).sort((a, b) => d7(a.card, b.card));
  const lines = [
    ...liveOut.map((o) => lineSentence(cardTitle(card), o.label, cardTitle(o.card), o.card.state)),
    ...liveIn.map((i) => lineSentence(cardTitle(i.card), i.label, cardTitle(card), card.state)),
  ];
  const neighbours = [...new Map([...liveOut, ...liveIn].map((x) => [x.card.id, x.card])).values()].sort(d7);

  // A settled card's line is written only when the card at its other end is sent too: the card, a
  // neighbour or a settled card in the block. Which settled cards fit depends on which lines are
  // written (a dropped line can let a card fit and push out another), so the block is built again,
  // each time naming only the settled cards the build before sent, until that set stops changing:
  // then every line names a card that is sent. Should it not settle within a round per settled card,
  // lines name only the card and its neighbours, which are always sent.
  const given = new Set([cardId, ...neighbours.map((c) => c.id)]);
  const candidates = [...world.cards.values()].filter((c) => c.state === 'settled' && isLive(world, c) && !given.has(c.id)).map((c) => c.id);
  const key = (ids: Iterable<string>) => [...ids].sort(byCodePoint).join(' ');
  let named = new Set(candidates);
  let rules: ReturnType<typeof buildWorldRules> = null;
  let settled = false;
  for (let round = 0; round <= candidates.length && !settled; round++) {
    const allowed = named;
    rules = buildWorldRules(world, given, (to) => given.has(to.id) || allowed.has(to.id));
    named = new Set(rules?.rules.map((r) => r.cardId) ?? []);
    // The same cards sent as were named: every line written names a card that is sent.
    settled = key(named) === key(allowed);
  }
  if (!settled) rules = buildWorldRules(world, given, (to) => given.has(to.id));

  const ask = noHeadings(question.trim());
  const volatile = [
    `# ${A.card}`,
    section(card, lines),
    ...(neighbours.length ? [`# ${A.neighbours}`, ...neighbours.map((c) => section(c))] : []),
    `# ${A.question}\n${ask}`,
  ].join('\n\n');
  return {
    instructions: A.instructions,
    stable: rules ? [rules.block] : [],
    volatile,
    sent: {
      card: cardTitle(card),
      neighbours: neighbours.map(cardTitle),
      settled: rules ? rules.rules.map((r) => r.title) : [],
      leftOut: rules ? rules.leftOut.length : 0,
    },
  };
}

const count = (n: number, one: string, many: string): string => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`;

/** `Sent with a question: this card, 4 cards one line away and 23 settled cards.`, and the settled cards that did not fit. */
export function sentSummary(sent: CardAskRequest['sent']): string {
  const near = sent.neighbours.length ? `${count(sent.neighbours.length, 'card', 'cards')} one line away` : 'no cards one line away';
  const settled = sent.settled.length ? count(sent.settled.length, 'settled card', 'settled cards') : 'no settled cards';
  const left = sent.leftOut
    ? ` ${count(sent.leftOut, 'settled card does', 'settled cards do')} not fit and ${sent.leftOut === 1 ? 'is' : 'are'} not sent.`
    : '';
  return `Sent with a question: this card, ${near} and ${settled}.${left}`;
}

const TITLE_MAX = 200;

/**
 * Claude's answer as a card's text: every word kept, and nothing in it able to pass for a picture
 * (F22). A marker as pictureTextForClaude writes it, `[picture: A heron]` or `[picture]`, becomes
 * `(picture: A heron)` or `(picture)`; a picture's Markdown `](images/…` and a bare path
 * `images/<id>.jpg` are stored with a backslash, so they read as the same text and never as a link.
 */
function harmlessPictures(text: string): string {
  return text
    .replace(/\[(picture)(?::([^\]\n]*))?\]/gi, (_, word: string, said?: string) => `(${word}${said !== undefined ? `:${said}` : ''})`)
    .replace(/\[(picture)(?=[:\]])/gi, '($1')
    .replace(/\]\((images\/)/gi, ']\\($1')
    .replace(/\b(images|trash)\/([a-z0-9]{12}\.(?:jpg|png))\b/gi, '$1\\/$2');
}

/** The card Keep as a card makes: `Claude on “Devourers”: What does this contradict?` (at most 200 characters), the answer whole, its picture markers made harmless. */
export function keptCard(question: string, cardTitle: string, answer: string): { title: string; body: string } {
  const full = [...`Claude on “${oneLine(cardTitle) || T.untitledCard}”: ${oneLine(question)}`];
  const title = full.length <= TITLE_MAX ? full.join('') : `${full.slice(0, TITLE_MAX - 1).join('').trimEnd()}…`;
  return { title, body: harmlessPictures(answer) };
}
