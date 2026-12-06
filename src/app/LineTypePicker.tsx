import type { LineType } from '../screenplay/fountain';
import { TYPE_LABELS } from '../screenplay/lineTypes';
import { KEPT_AS_WRITTEN } from '../editor/ScriptEditor';

type PickableType = keyof typeof TYPE_LABELS;

/** The seven types a line can be given, in the order the picker lists them. */
const TYPES = Object.keys(TYPE_LABELS) as PickableType[];

export interface LineTypeControl {
  /** The type of the line the caret is in; null before an editor has said. */
  type: LineType | null;
  onChange(type: PickableType): void;
}

/**
 * The Line type picker for wide screens: seven radio buttons (the inspector). Below 760 px and on
 * touch screens the select in the scene header replaces it (app.css), because those have no Tab
 * and the inspector is folded away. A raw line is kept exactly as written, so its type cannot be changed.
 */
export function LineTypeGroup({ type, onChange }: LineTypeControl) {
  const raw = type === 'raw';
  return (
    <fieldset className="line-type-group">
      <legend className="lbl">Line type</legend>
      <ul>
        {TYPES.map((t) => (
          <li key={t}>
            <label>
              <input type="radio" name="line-type" value={t} checked={type === t} disabled={raw || type === null} onChange={() => onChange(t)} />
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
export function LineTypeSelect({ type, onChange }: LineTypeControl) {
  return (
    <div className="line-type-select">
      <label htmlFor="line-type-select">Line type</label>
      <select
        id="line-type-select"
        value={type ?? ''}
        disabled={type === null || type === 'raw'}
        onChange={(e) => onChange(e.target.value as PickableType)}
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
