// One card on Rule the World's Board (Task 6): its title, its state mark and a plain-text excerpt of
// its text, at most CARD_MAX_H tall; no editor (the side panel has it). It holds no handlers: the
// Board listens on its viewport, so a card re-renders only when its own data or selection changes.
import { memo, useMemo } from 'react';
import { mdToDoc } from '../editor/markdown';
import { CARD_MAX_H, CARD_W } from '../world/layout';
import type { CardState, CardWidth } from '../world/types';
import type { JSONContent } from '@tiptap/core';
import { STATE_LABELS, cardName } from './worldWords';

/** The excerpt shows at most this many characters: more would be cut off by the card's height anyway. */
const EXCERPT = 400;

function textOf(node: JSONContent): string {
  if (node.type === 'text') return node.text ?? '';
  if (node.type === 'picture') return `[Picture: ${String(node.attrs?.description ?? '')}]`;
  if (node.type === 'hardBreak') return ' ';
  return (node.content ?? []).map(textOf).join('');
}

/** A block's lines: a list's items one a line (nested ones after the item they are in), any other block one line. */
function lines(node: JSONContent): string[] {
  if (node.type === 'bulletList' || node.type === 'orderedList' || node.type === 'listItem') return (node.content ?? []).flatMap(lines);
  return [textOf(node)];
}

/** A card's text as plain words: emphasis marks gone, a picture as `[Picture: <description>]`, one paragraph or list item a line. */
export function cardExcerpt(body: string): string {
  if (!body.trim()) return '';
  const text = (mdToDoc(body).content ?? [])
    .flatMap(lines)
    .filter((t) => t.trim() !== '')
    .join('\n');
  const chars = Array.from(text);
  return chars.length <= EXCERPT ? text : `${chars.slice(0, EXCERPT).join('').trimEnd()}…`;
}

export interface WorldBoardCardProps {
  id: string;
  title: string;
  body: string;
  state: CardState;
  width: CardWidth;
  x: number;
  y: number;
  selected: boolean;
  /** Not touched by the one selected card's lines: shown faint. */
  dim?: boolean;
  /** What a screen reader says: `Devourers. Settled. In the area Magic. 3 connections.` */
  name: string;
}

function WorldBoardCard({ id, title, body, state, width, x, y, selected, dim = false, name }: WorldBoardCardProps) {
  const text = useMemo(() => cardExcerpt(body), [body]);
  return (
    <li className={dim ? 'world-card-item dim' : 'world-card-item'} data-world-card-item={id} style={{ transform: `translate(${x}px, ${y}px)`, width: CARD_W[width] }}>
      <div role="button" tabIndex={0} aria-label={name} aria-pressed={selected} data-world-card={id} className={selected ? 'world-card selected' : 'world-card'} style={{ maxHeight: CARD_MAX_H }}>
        <div className="world-card-head">
          <span className="world-card-title">{cardName({ title })}</span>
          {state !== 'idea' && (
            <span className={`world-mark world-mark-${state}`} title={STATE_LABELS[state]}>
              {state === 'settled' ? '✓' : '?'}
            </span>
          )}
        </div>
        {text && <p className="world-card-text">{text}</p>}
      </div>
      {/* Drag from here to another card to draw a line (pointer only: the keyboard has Link to… in the panel). */}
      <span className="world-card-handle" data-world-handle={id} aria-hidden="true" />
    </li>
  );
}

export default memo(WorldBoardCard);
