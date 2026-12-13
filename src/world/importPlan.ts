// Rule the World's Import a document (Task 8; spec "Import a document"): a document's blocks into
// boards and cards, before anything is made (the preview shows this plan). Pure.
//
// The board level is the highest heading level (smallest number) that occurs more than once; the
// card level is the next level present below it; deeper headings stay in a card's text as a bold
// paragraph; a list stays a real list, joined into the card's text as Import a manuscript joins a
// scene's (D9 as revised in Task 11). A heading above the board level (it occurs once) may name the first card or the one
// board; that one, and a document title at the very top, make nothing. Any other heading above the
// board level is kept as a bold paragraph at the start of the next card (with no next card, at the
// end of the last), so no heading of the document is lost.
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
    const paras = blocks.flatMap((b) => (b === top ? [] : paraOf(b)));
    return { boards: [{ name, cards: [{ title: name, body: sceneBody(paras) }] }], shape: 'no-headings' };
  }

  const cardLevel = levels.find((l) => l > boardLevel);
  const above = topHeading(blocks, boardLevel);
  const firstTitle = above ? title(above.text) : fileTitle(fileName);
  type Card = { title: string; paras: Para[] };
  const boards: { name: string; cards: Card[] }[] = [];
  // Cards before the first board heading: they go first on the first board.
  const early: Card[] = [];
  let board: { name: string; cards: Card[] } | null = null;
  let card: Card | null = null;
  // Headings above the board level waiting for the card they go at the start of.
  let pending: string[] = [];
  const startCard = (t: string): Card => {
    const made: Card = { title: t, paras: pending };
    pending = [];
    card = made;
    (board ? board.cards : early).push(made);
    return made;
  };
  const text = (para: Para) => {
    const into = card ?? startCard(board ? board.name : firstTitle);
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
  /** A heading above the board level: nothing if it names something or is the document's title at the very top. */
  const aboveBoards = (b: Heading) => {
    if (b === named || b === blocks[0]) return;
    const bold = boldParagraph(b.text);
    if (bold) pending.push(bold);
  };

  if (cardLevel === undefined) {
    // One level of headings: one board, a card per heading.
    board = { name: firstTitle, cards: [] };
    boards.push(board);
    for (const b of blocks) {
      if (b.kind !== 'h') paraOf(b).forEach(text);
      else if (b.level === boardLevel) startCard(title(b.text));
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
        board = { name: title(b.text), cards: [] };
        boards.push(board);
        card = null;
      } else if (b.level === cardLevel) startCard(title(b.text));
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
  return {
    boards: boards.map((b) => ({ name: b.name, cards: b.cards.map((c) => ({ title: c.title, body: sceneBody(c.paras) })) })),
    shape: cardLevel === undefined ? 'one-level' : 'boards',
  };
}
