// The words Rule the World says about its cards, shared by the board, the Outline, the panel, the
// dialogs and the status line.
import type { World } from '../world/model';
import type { CardState } from '../world/types';

/** What a card is called on screen: its title, or `Untitled card`. */
export const cardName = (c: { title: string }): string => c.title.trim() || 'Untitled card';
/** `“Devourers”`, or `3 cards`, for a dialog's heading and the status line. */
export const cardsSaid = (world: World, ids: string[]): string =>
  ids.length === 1 ? `“${cardName(world.cards.get(ids[0]!) ?? { title: '' })}”` : `${ids.length.toLocaleString('en-US')} cards`;

export const STATE_LABELS: Record<CardState, string> = { idea: 'Idea', settled: 'Settled', question: 'Open question' };
