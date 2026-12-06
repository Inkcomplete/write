import { useId, useRef, useState } from 'react';
import Modal from './Modal';
import ConfirmDialog from './ConfirmDialog';
import LabelManager, { type ManagerFocus } from './LabelManager';
import { useProject } from './useProject';
import type { BinderNode, Label } from '../project/types';
import type { SceneIndexEntry } from '../store/projectStore';

/** The places a label is on: chapters in the binder and scenes in the index (for the delete question). */
export function labelUsage(binder: BinderNode[], index: readonly SceneIndexEntry[], labelId: string): number {
  let n = index.filter((e) => e.labels?.includes(labelId)).length;
  const walk = (nodes: BinderNode[]) =>
    nodes.forEach((x) => {
      if (x.type !== 'folder') return;
      if (x.labels?.includes(labelId)) n++;
      walk(x.children);
    });
  walk(binder);
  return n;
}

/** What the Labels… dialog is about: a chapter (its labels can carry notes) or a scene. */
export interface LabelTarget {
  id: string;
  kind: 'folder' | 'scene';
  title: string;
}

/**
 * The list of labels as checkboxes for one chapter or scene. Each tick is saved at once. A chapter's
 * ticked labels each have a “Note for this label” field, saved when it is left and when the dialog
 * closes (Escape too: typed words are never thrown away).
 */
function LabelPicker({
  target,
  labels,
  applied,
  notes,
  onManage,
  onClose,
  focusManage = false,
}: {
  focusManage?: boolean;
  target: LabelTarget;
  labels: readonly Label[];
  applied: readonly string[];
  notes: Record<string, string>;
  onManage(): void;
  onClose(): void;
}) {
  const headingId = useId();
  const actions = useProject.getState;
  const [typed, setTyped] = useState<Record<string, string>>({});
  // A tick shows at once and stays until its save lands (then the book's value shows; a failed save reverts).
  const [ticking, setTicking] = useState<Record<string, boolean>>({});
  const tick = (labelId: string, on: boolean) => {
    setTicking((t) => ({ ...t, [labelId]: on }));
    void actions()
      .setLabel(target.id, labelId, on)
      .finally(() =>
        setTicking((t) => {
          const { [labelId]: _, ...rest } = t;
          return rest;
        }),
      );
  };
  const saved = useRef(notes);
  saved.current = notes;
  const saveNote = (labelId: string) => {
    const text = typed[labelId];
    if (text !== undefined && text.trim() !== (saved.current[labelId] ?? '')) void actions().setFolderLabelNote(target.id, labelId, text);
  };
  const saveAll = () => Object.keys(typed).forEach(saveNote);
  const close = () => {
    saveAll();
    onClose();
  };
  return (
    <Modal labelledBy={headingId} onClose={close} initialFocus={focusManage ? '[data-manage-labels]' : undefined}>
      <h2 id={headingId}>Labels for “{target.title}”</h2>
      {labels.length === 0 && <p>No labels yet.</p>}
      <ul className="label-choices">
        {labels.map((l) => {
          const on = ticking[l.id] ?? applied.includes(l.id);
          return (
            <li key={l.id}>
              <label className="label-choice">
                <input type="checkbox" checked={on} onChange={(e) => tick(l.id, e.target.checked)} />
                <span className={`label-pill label-${l.colour}`}>{l.title}</span>
              </label>
              {on && target.kind === 'folder' && (
                <label className="label-note">
                  <span>Note for this label</span> <span className="sr-only">“{l.title}”</span>
                  <input
                    type="text"
                    maxLength={200}
                    value={typed[l.id] ?? notes[l.id] ?? ''}
                    onChange={(e) => setTyped((t) => ({ ...t, [l.id]: e.target.value }))}
                    onBlur={() => saveNote(l.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') saveNote(l.id);
                    }}
                  />
                </label>
              )}
            </li>
          );
        })}
      </ul>
      <div className="dialog-actions">
        <button
          type="button"
          data-manage-labels
          onClick={() => {
            saveAll();
            onManage();
          }}
        >
          Manage labels…
        </button>
        <button type="button" className="btn-primary" onClick={close}>
          Done
        </button>
      </div>
    </Modal>
  );
}

type Mode =
  | { kind: 'pick'; focusManage?: boolean }
  | { kind: 'manage'; focus?: ManagerFocus }
  | { kind: 'confirm'; label: Label };

/**
 * The Labels… dialog for a chapter or scene, and Manage labels… (rename, colour, add, delete with a
 * question first). Without a target it opens straight on Manage labels. `usage` counts the places a
 * label is on, for the delete question.
 */
export default function LabelDialogs({
  target,
  labels,
  applied = [],
  notes = {},
  usage,
  onClose,
}: {
  target: LabelTarget | null;
  labels: readonly Label[];
  applied?: readonly string[];
  notes?: Record<string, string>;
  usage(labelId: string): number;
  onClose(): void;
}) {
  const [mode, setMode] = useState<Mode>(target ? { kind: 'pick' } : { kind: 'manage' });
  const leaveManager = () => (target ? setMode({ kind: 'pick', focusManage: true }) : onClose());
  if (mode.kind === 'pick' && target) {
    return (
      <LabelPicker
        target={target}
        labels={labels}
        applied={applied}
        notes={notes}
        focusManage={mode.focusManage}
        onManage={() => setMode({ kind: 'manage' })}
        onClose={onClose}
      />
    );
  }
  if (mode.kind === 'confirm') {
    const n = usage(mode.label.id);
    return (
      <ConfirmDialog
        text={`Delete the label “${mode.label.title}”? It is removed from ${n} ${n === 1 ? 'place' : 'places'}.`}
        confirmLabel="Delete"
        onConfirm={() => {
          void useProject.getState().removeLabel(mode.label.id);
          setMode({ kind: 'manage', focus: { add: true } });
        }}
        onCancel={() => setMode({ kind: 'manage', focus: { remove: mode.label.id } })}
      />
    );
  }
  return (
    <LabelManager
      labels={labels}
      focus={mode.kind === 'manage' ? mode.focus : undefined}
      onDelete={(label) => setMode({ kind: 'confirm', label })}
      onClose={leaveManager}
    />
  );
}
