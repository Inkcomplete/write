import type { CardState } from '../world/types';
import { STATE_LABELS } from './worldWords';

/** A lightbulb for an idea (owner, 13 Dec): drawn here, in the text's colour, beside the state's word for screen readers. */
function IdeaIcon() {
  return (
    <svg data-icon="idea" viewBox="0 0 16 16" width="12" height="12" aria-hidden="true" focusable="false">
      <path d="M8 1.6a4.4 4.4 0 0 0-2.6 7.95c.4.3.6.7.6 1.15v.4h4v-.4c0-.45.2-.85.6-1.15A4.4 4.4 0 0 0 8 1.6z" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
      <path d="M6.3 13h3.4M7 14.7h2" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  );
}

/** A card's state as a small round mark: a lightbulb, ✓ or ?. Never colour alone: the shape differs, and the title says the word. */
export function WorldMark({ state }: { state: CardState }) {
  return (
    <span className={`world-mark world-mark-${state}`} title={STATE_LABELS[state]}>
      {state === 'idea' ? <IdeaIcon /> : state === 'settled' ? '✓' : '?'}
    </span>
  );
}
