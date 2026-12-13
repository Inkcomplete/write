// Rule the World's Import a document (Task 8; spec "Import a document"): a document's blocks into
// boards and cards, before anything is made (the preview shows this plan). Pure.
//
// The board level is the highest heading level (smallest number) that occurs more than once; the
// card level is the next level present below it; deeper headings stay in a card's text as a bold
// paragraph. A heading above the board level (it occurs once: a document title) makes nothing, but
// may name the first card or the one board.
import { plainTitle } from '../io/splitManuscript';
import type { RichBlock } from '../io/importRich';

export interface ImportPlan {
  boards: { name: string; cards: { title: string; body: string }[] }[];
  shape: 'boards' | 'one-level' | 'no-headings';
}

/** A title or name is at most this many characters. */
const TITLE_MAX = 200;
const UNTITLED = 'Untitled';

/** Plain text of at most 200 characters; `Untitled` when nothing is left. */
function title(text: string): string {
  const plain = plainTitle(text, UNTITLED);
  return Array.from(plain).slice(0, TITLE_MAX).join('').trim() || UNTITLED;
}

/** A deeper heading inside a card's text: its plain words in bold. */
function boldParagraph(text: string): string | null {
  const plain = plainTitle(text, '');
  return plain ? `**${plain.replace(/[\\*_]/g, '\\$&')}**` : null;
}

/** The file's name without its extension. */
function fileTitle(fileName: string): string {
  const base = fileName.replace(/^.*[\\/]/, '');
  return title(base.includes('.') && !base.startsWith('.') ? base.slice(0, base.lastIndexOf('.')) : base);
}

type Heading = Extract<RichBlock, { kind: 'h' }>;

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
    const paras = blocks.flatMap((b) => (b === top ? [] : b.kind === 'p' ? [b.text] : (boldParagraph(b.text) ?? [])));
    return { boards: [{ name, cards: [{ title: name, body: paras.join('\n\n') }] }], shape: 'no-headings' };
  }

  const cardLevel = levels.find((l) => l > boardLevel);
  const above = topHeading(blocks, boardLevel);
  const firstTitle = above ? title(above.text) : fileTitle(fileName);
  type Card = { title: string; paras: string[] };
  const boards: { name: string; cards: Card[] }[] = [];
  // Cards before the first board heading: they go first on the first board.
  const early: Card[] = [];
  let board: { name: string; cards: Card[] } | null = null;
  let card: Card | null = null;
  const startCard = (t: string) => {
    card = { title: t, paras: [] };
    (board ? board.cards : early).push(card);
    return card;
  };
  const text = (para: string) => (card ?? startCard(board ? board.name : firstTitle)).paras.push(para);

  if (cardLevel === undefined) {
    // One level of headings: one board, a card per heading.
    board = { name: firstTitle, cards: [] };
    boards.push(board);
    for (const b of blocks) {
      if (b.kind === 'p') text(b.text);
      else if (b.level === boardLevel) startCard(title(b.text));
      else if (b.level > boardLevel) {
        const bold = boldParagraph(b.text);
        if (bold) text(bold);
      }
    }
    // Text before the first heading is titled as the board (startCard used firstTitle through board.name).
  } else {
    for (const b of blocks) {
      if (b.kind === 'p') text(b.text);
      else if (b.level < boardLevel) continue;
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
  return {
    boards: boards.map((b) => ({ name: b.name, cards: b.cards.map((c) => ({ title: c.title, body: c.paras.join('\n\n') })) })),
    shape: cardLevel === undefined ? 'one-level' : 'boards',
  };
}
