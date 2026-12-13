// Rule the World's Import a document (Task 8; spec "Import a document"): a document's blocks into
// boards and cards, before anything is made (the preview shows this plan). Pure.
//
// The board level is the highest heading level (smallest number) that occurs more than once; the
// card level is the next level present below it; deeper headings stay in a card's text as a bold
// paragraph; a list stays a real list, joined into the card's text as Import a manuscript joins a
// scene's (D9 as revised in Task 11). A heading above the board level (it occurs once) may name the first card or the one
// board; that one, and a document title at the very top (the highest heading of all), make nothing. Any other heading above the
// board level is kept as a bold paragraph at the start of the next card (with no next card, at the
// end of the last), so no heading of the document is lost. A title or name cut to 200 characters
// keeps its words too: the heading in full, bold, at the start of that card's text (for a board's
// name, of the board's first card).
import { plainTitle, sceneBody } from '../io/splitManuscript';
import type { RichBlock } from '../io/importRich';

export interface ImportPlan {
  boards: { name: string; cards: { title: string; body: string }[] }[];
  shape: 'boards' | 'one-level' | 'no-headings';
}

/** A title or name is at most this many characters. */
const TITLE_MAX = 200;
const UNTITLED = 'Untitled';

/**
 * A heading's plain words: plainTitle, which takes away `*` and escapes, and also the `~~` of
 * struck-through text and `_` emphasis markers (an underscore inside a word, or escaped, stays).
 */
function plainWords(text: string, fallback: string): string {
  const marks = text.replace(/\\[!-/:-@[-`{-~]|~~|(?<![\p{L}\p{N}])_+|_+(?![\p{L}\p{N}])/gu, (m) => (m.startsWith('\\') ? m : ''));
  return plainTitle(marks.replace(/\s+/g, ' '), fallback);
}

/** Plain text of at most 200 characters; `Untitled` when nothing is left. */
function title(text: string): string {
  const plain = plainWords(text, UNTITLED);
  return Array.from(plain).slice(0, TITLE_MAX).join('').trim() || UNTITLED;
}

/** A heading whose title is cut to 200 characters: its full plain words in bold, to go at the start of a card's text; null when not cut. */
function cutWords(text: string): string | null {
  return Array.from(plainWords(text, UNTITLED)).length > TITLE_MAX ? boldParagraph(text) : null;
}

/** A deeper heading inside a card's text: its plain words in bold. */
function boldParagraph(text: string): string | null {
  const plain = plainWords(text, '');
  return plain ? `**${plain.replace(/[\\*_]/g, '\\$&')}**` : null;
}

/** The file's name without its extension. */
function fileTitle(fileName: string): string {
  const base = fileName.replace(/^.*[\\/]/, '');
  return title(base.includes('.') && !base.startsWith('.') ? base.slice(0, base.lastIndexOf('.')) : base);
}

type Heading = Extract<RichBlock, { kind: 'h' }>;
/** A card's text before it is joined: paragraphs and lists. */
type Para = Parameters<typeof sceneBody>[0][number];
/** A block's text in a card: a paragraph's or a list's own, a heading's as a bold paragraph (none when it has no words). */
function paraOf(b: RichBlock): Para[] {
  if (b.kind === 'p') return [b.text];
  if (b.kind === 'list') return [b.items];
  const bold = boldParagraph(b.text);
  return bold ? [bold] : [];
}

/** The highest heading of a level in `levels` (smallest number), first in the document; undefined when none. */
function topHeading(blocks: RichBlock[], below: number): Heading | undefined {
  let best: Heading | undefined;
  for (const b of blocks) if (b.kind === 'h' && b.level < below && (!best || b.level < best.level)) best = b;
  return best;
}

export function planWorldImport(blocks: RichBlock[], fileName: string): ImportPlan {
  if (blocks.length === 0) return { boards: [], shape: 'no-headings' };
  const counts = new Map<number, number>();
  for (const b of blocks) if (b.kind === 'h') counts.set(b.level, (counts.get(b.level) ?? 0) + 1);
  const levels = [...counts.keys()].sort((a, b) => a - b);
  const boardLevel = levels.find((l) => counts.get(l)! > 1);

  if (boardLevel === undefined) {
    // No level repeats: one board, one card, all the text.
    const top = topHeading(blocks, 7);
    const name = top ? title(top.text) : fileTitle(fileName);
    const lead = top ? cutWords(top.text) : null;
    const paras = [...(lead ? [lead] : []), ...blocks.flatMap((b) => (b === top ? [] : paraOf(b)))];
    return { boards: [{ name, cards: [{ title: name, body: sceneBody(paras) }] }], shape: 'no-headings' };
  }

  const cardLevel = levels.find((l) => l > boardLevel);
  const above = topHeading(blocks, boardLevel);
  const firstTitle = above ? title(above.text) : fileTitle(fileName);
  type Card = { title: string; paras: Para[] };
  // `lead`: the board's name was cut, its full words go at the start of its first card.
  type Board = { name: string; cards: Card[]; lead: string | null };
  const boards: Board[] = [];
  // Cards before the first board heading: they go first on the first board.
  const early: Card[] = [];
  let board: Board | null = null;
  let card: Card | null = null;
  // Headings above the board level waiting for the card they go at the start of.
  let pending: string[] = [];
  /** A card titled from a heading's `text`: when its title is cut, the heading's full words start its text. */
  const startCard = (t: string, text?: string): Card => {
    const lead = text === undefined ? null : cutWords(text);
    const made: Card = { title: t, paras: [...(lead ? [lead] : []), ...pending] };
    pending = [];
    card = made;
    (board ? board.cards : early).push(made);
    return made;
  };
  const text = (para: Para) => {
    const into = card ?? (board ? startCard(board.name) : startCard(firstTitle, above?.text));
    into.paras.push(...pending, para);
    pending = [];
  };
  // The heading above the board level that names something: the one board (one level of headings),
  // or the first card, when text comes before the first card or board heading.
  const firstAt = blocks.findIndex((b) => b.kind === 'h' && b.level >= boardLevel && (cardLevel === undefined || b.level <= cardLevel));
  const named =
    above && (cardLevel === undefined || blocks.slice(0, firstAt < 0 ? blocks.length : firstAt).some((b) => b.kind !== 'h' || b.level > cardLevel))
      ? above
      : undefined;
  /**
   * A heading above the board level: nothing if it names something or is the document's single top
   * title (first in the document and the highest heading of all); any other is kept.
   */
  const aboveBoards = (b: Heading) => {
    if (b === named || (b === blocks[0] && b === above)) return;
    const bold = boldParagraph(b.text);
    if (bold) pending.push(bold);
  };

  if (cardLevel === undefined) {
    // One level of headings: one board, a card per heading.
    board = { name: firstTitle, cards: [], lead: above ? cutWords(above.text) : null };
    boards.push(board);
    for (const b of blocks) {
      if (b.kind !== 'h') paraOf(b).forEach(text);
      else if (b.level === boardLevel) startCard(title(b.text), b.text);
      else if (b.level < boardLevel) aboveBoards(b);
      else if (b.level > boardLevel) {
        const bold = boldParagraph(b.text);
        if (bold) text(bold);
      }
    }
    // Text before the first heading is titled as the board (startCard used firstTitle through board.name).
  } else {
    for (const b of blocks) {
      if (b.kind !== 'h') paraOf(b).forEach(text);
      else if (b.level < boardLevel) aboveBoards(b);
      else if (b.level === boardLevel) {
        board = { name: title(b.text), cards: [], lead: cutWords(b.text) };
        boards.push(board);
        card = null;
      } else if (b.level === cardLevel) startCard(title(b.text), b.text);
      else {
        const bold = boldParagraph(b.text);
        if (bold) text(bold);
      }
    }
    boards[0]!.cards.unshift(...early);
  }
  // Headings above the board level with no card after them: at the end of the last card.
  if (pending.length) {
    const last = boards.at(-1)!;
    const end = last.cards.at(-1) ?? (last.cards.push({ title: last.name, paras: [] }), last.cards.at(-1)!);
    end.paras.push(...pending);
  }
  // A board name that was cut: its full words at the start of its first card (one named as the board when it has none).
  for (const b of boards) {
    if (!b.lead) continue;
    const first = b.cards[0] ?? (b.cards.push({ title: b.name, paras: [] }), b.cards[0]!);
    first.paras.unshift(b.lead);
  }
  return {
    boards: boards.map((b) => ({ name: b.name, cards: b.cards.map((c) => ({ title: c.title, body: sceneBody(c.paras) })) })),
    shape: cardLevel === undefined ? 'one-level' : 'boards',
  };
}
