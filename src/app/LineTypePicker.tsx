import { useRef } from 'react';
import type { LineType } from '../screenplay/fountain';
import { TYPE_LABELS } from '../screenplay/lineTypes';
import { KEPT_AS_WRITTEN } from '../editor/ScriptEditor';

type PickableType = keyof typeof TYPE_LABELS;

/** The seven types a line can be given, in the order the picker lists them. */
const TYPES = Object.keys(TYPE_LABELS) as PickableType[];

export interface LineTypeControl {
  /** The type of the line the caret is in; null before an editor has said. */
  type: LineType | null;
  /**
   * Gives the caret's line the type. `toText` is false when the change came from an arrow key (or
   * another key that moves through the choices): focus stays on the picker, so a keyboard user can
   * step through it (ARIA radio group, WCAG 3.2.2); a click, Enter or Space returns focus to the text.
   */
  onChange(type: PickableType, toText: boolean): void;
  /** Focus has left the picker: a run of arrow keys ends there (final re-review R-I1). */
  onLeave(): void;
}

/** Keys that move through a radio group or a closed select without choosing. */
const STEPS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown']);

/**
 * The Line type picker for wide screens: seven radio buttons (the inspector). Below 760 px and on
 * touch screens the select in the scene header replaces it (app.css), because those have no Tab
 * and the inspector is folded away. A raw line is kept exactly as written, so its type cannot be changed.
 */
export function LineTypeGroup({ type, onChange, onLeave }: LineTypeControl) {
  const raw = type === 'raw';
  /** The radio's change comes from an arrow key (browsers check the next radio and fire a click). */
  const stepped = useRef(false);
  return (
    <fieldset
      className="line-type-group"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) onLeave();
      }}
    >
      <legend className="lbl">Line type</legend>
      <ul>
        {TYPES.map((t) => (
          <li key={t}>
            <label>
              <input
                type="radio"
                name="line-type"
                value={t}
                checked={type === t}
                disabled={raw || type === null}
                onKeyDown={(e) => {
                  stepped.current = STEPS.has(e.key);
                  // Enter, and Space on the radio already checked (which no browser reports as a
                  // change), choose and put the cursor back in the text (step-5 recheck R2-M4)
                  if (e.key === 'Enter' || (e.key === ' ' && type === t)) {
                    e.preventDefault();
                    onChange(t, true);
                  }
                }}
                onKeyUp={() => (stepped.current = false)}
                onChange={() => {
                  onChange(t, !stepped.current);
                  stepped.current = false;
                }}
                // a click on the type the line already shows makes it the writer's choice (no change event
                // fires); so does an arrow key onto it, as a step (right after a refused step, R2-M2)
                onClick={() => {
                  if (type === t) onChange(t, !stepped.current);
                }}
              />
              {TYPE_LABELS[t]}
            </label>
          </li>
        ))}
      </ul>
      {raw && <p className="muted">{KEPT_AS_WRITTEN}</p>}
    </fieldset>
  );
}

/** The same picker as one labelled select, for the scene header on narrow and touch screens (F37). */
export function LineTypeSelect({ type, onChange, onLeave }: LineTypeControl) {
  /** A closed select changes on each arrow key: focus stays on it then. */
  const stepped = useRef(false);
  /**
   * The option the last arrow step went to in this run. A refused type leaves the select showing the
   * line's type, so the next arrow goes on from the refused option, not back to it (R2-M3).
   */
  const at = useRef<number | null>(null);
  return (
    <div className="line-type-select">
      <label htmlFor="line-type-select">Line type</label>
      <select
        id="line-type-select"
        value={type ?? ''}
        disabled={type === null || type === 'raw'}
        onKeyDown={(e) => {
          stepped.current = STEPS.has(e.key);
          if ((e.key !== 'ArrowDown' && e.key !== 'ArrowUp') || e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return;
          e.preventDefault();
          const from = at.current ?? TYPES.indexOf(type as PickableType);
          const next = e.key === 'ArrowDown' ? Math.min(from + 1, TYPES.length - 1) : Math.max(from - 1, 0);
          if (next === from) return;
          at.current = next;
          onChange(TYPES[next]!, false);
        }}
        onKeyUp={() => (stepped.current = false)}
        onFocus={() => (at.current = null)}
        onBlur={() => {
          at.current = null;
          onLeave();
        }}
        onChange={(e) => {
          at.current = stepped.current ? TYPES.indexOf(e.target.value as PickableType) : null;
          onChange(e.target.value as PickableType, !stepped.current);
          stepped.current = false;
        }}
      >
        {(type === null || type === 'raw') && (
          <option value="" disabled>
            {type === 'raw' ? KEPT_AS_WRITTEN : ''}
          </option>
        )}
        {TYPES.map((t) => (
          <option key={t} value={t}>
            {TYPE_LABELS[t]}
          </option>
        ))}
      </select>
    </div>
  );
}
