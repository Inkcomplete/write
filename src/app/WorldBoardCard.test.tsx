// Rule the World: the plain-text excerpt a card shows on the Board.
import { describe, expect, it } from 'vitest';
import { cardExcerpt } from './WorldBoardCard';

describe('cardExcerpt', () => {
  it('shows each list item on a line of its own, its marks gone (a list imported or made in the card)', () => {
    expect(cardExcerpt('They eat salt.\n\n<!-- list -->\n\n- Hunger\n\n    - ~~Thirst~~\n\n- <u>Silence</u>\n\nAfter.')).toBe('They eat salt.\nHunger\nThirst\nSilence\nAfter.');
  });
});
