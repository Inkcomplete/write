// The scene's own tools for writing (step 10, preflight F1): `Focus` now, and the promise (T7)
// before it. In the line above the text of a scene or note page, prose and script alike; never in
// the header (step 6b). A story bible entry has none (F27).
import type { ReactNode } from 'react';
import { focusKeys } from './WordictSettings';

export default function WritingTools({ onFocus, promise = null }: { onFocus(): void; promise?: ReactNode }) {
  return (
    <span className="writing-tools">
      {promise}
      <button
        type="button"
        className="focus-button"
        aria-keyshortcuts="Control+Alt+F Meta+Alt+F"
        title={`Focus mode (${focusKeys()})`}
        onClick={onFocus}
      >
        Focus
      </button>
    </span>
  );
}
