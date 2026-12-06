import { useEffect, useId, useRef, useState } from 'react';
import Modal from './Modal';
import { useProject } from './useProject';
import { LABEL_COLOURS } from '../project/types';
import type { Label, LabelColour } from '../project/types';

export const COLOUR_NAMES: Record<LabelColour, string> = {
  teal: 'Teal',
  amber: 'Amber',
  red: 'Red',
  blue: 'Blue',
  violet: 'Violet',
  grey: 'Grey',
};

/** Where focus goes when Manage labels opens again: a new label's name, Add a label, or a label's Delete. */
export type ManagerFocus = { name: string } | { add: true } | { remove: string };

/**
 * One label's name: saved on Enter or when left; an empty name puts the old one back, and so does
 * Escape (which then leaves the dialog open).
 */
function NameField({ label, select }: { label: Label; select: boolean }) {
  const [value, setValue] = useState(label.title);
  const [shown, setShown] = useState(label.title);
  // A rename that arrives from elsewhere (sync) shows, unless the writer is typing a different one.
  if (label.title !== shown) {
    setShown(label.title);
    setValue(label.title);
  }
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (select) ref.current?.select();
  }, [select]);
  const commit = () => {
    const name = value.trim();
    if (!name) setValue(label.title);
    else if (name !== label.title) void useProject.getState().renameLabel(label.id, name);
  };
  return (
    <input
      ref={ref}
      type="text"
      data-label-name={label.id}
      aria-label={`Name of the label “${label.title}”`}
      maxLength={60}
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit();
        else if (e.key === 'Escape' && value !== label.title) {
          // The first Escape takes back the name being typed; the next one closes the dialog.
          e.stopPropagation();
          setValue(label.title);
        }
      }}
    />
  );
}

/** Rename, recolour, add and delete the book's labels. Every change is saved at once. */
export default function LabelManager({
  labels,
  focus,
  onDelete,
  onClose,
}: {
  labels: readonly Label[];
  focus?: ManagerFocus;
  onDelete(label: Label): void;
  onClose(): void;
}) {
  const headingId = useId();
  const root = useRef<HTMLDivElement>(null);
  const [fresh, setFresh] = useState<string | null>(focus && 'name' in focus ? focus.name : null);
  const initial =
    focus && 'add' in focus ? '[data-add-label]' : focus && 'remove' in focus ? `[data-delete-label="${focus.remove}"]` : undefined;
  // A new label's name takes focus once it is on screen, and only then: later saves leave focus be.
  const [selected, setSelected] = useState<string | null>(null);
  useEffect(() => {
    if (!fresh) return;
    const el = root.current?.querySelector<HTMLElement>(`[data-label-name="${fresh}"]`);
    if (!el) return;
    el.focus();
    setSelected(fresh);
    setFresh(null);
  }, [fresh, labels]);

  const add = async () => {
    const id = await useProject.getState().addLabel();
    if (id) setFresh(id);
  };

  return (
    <Modal labelledBy={headingId} onClose={onClose} initialFocus={initial} className="dialog label-manager">
      <div ref={root} style={{ display: 'contents' }}>
        <h2 id={headingId}>Manage labels</h2>
        {labels.length === 0 && <p>No labels yet.</p>}
        <ul className="label-rows">
          {labels.map((l) => (
            <li key={l.id}>
              <span className={`label-swatch label-${l.colour}`} aria-hidden="true" />
              <NameField label={l} select={selected === l.id} />
              <select
                aria-label={`Colour of the label “${l.title}”`}
                value={l.colour}
                onChange={(e) => void useProject.getState().setLabelColour(l.id, e.target.value as LabelColour)}
              >
                {LABEL_COLOURS.map((c) => (
                  <option key={c} value={c}>
                    {COLOUR_NAMES[c]}
                  </option>
                ))}
              </select>
              <button type="button" data-delete-label={l.id} aria-label={`Delete the label “${l.title}”`} onClick={() => onDelete(l)}>
                Delete
              </button>
            </li>
          ))}
        </ul>
        <div className="dialog-actions">
          <button type="button" data-add-label onClick={() => void add()}>
            Add a label
          </button>
          <button type="button" className="btn-primary" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </Modal>
  );
}
