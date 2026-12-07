import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import ConfirmDialog from './ConfirmDialog';
import { NOTE_SAVE_FAILED } from './NoteLive';
import { getNoteDraft, setNoteDraft } from '../notes/drafts';
import { NOTE_MAX_LENGTH, NoteTooLongError, useNotes } from '../notes/useNotes';

export const TOO_LONG_TEXT = 'This note is too long. Shorten it to 10,000 characters or fewer.';
export const DRAFT_BACK_TEXT = 'Your unsaved note is back.';
export const DISCARD_TEXT = 'Discard this note? It cannot be brought back.';

const tooLong = (text: string) => Array.from(text).length > NOTE_MAX_LENGTH;

/**
 * A box to write a note, a reply or an edit in (D21, D22). What is typed is kept on this device under
 * `inkcomplete:note-draft:<projectId>:<draftKey>` at every change and offered back the next time the
 * same box opens; it is removed once the note is saved or the writer discards it. Cancel or Escape
 * asks first when the box holds text the writer has not saved. `children` (the colour group in the
 * add-a-note dialog) sit between the text and the buttons.
 */
export function NoteBox({
  label,
  draftKey,
  initial = '',
  submitLabel,
  onSubmit,
  onCancel,
  children,
}: {
  label: string;
  draftKey: string;
  initial?: string;
  submitLabel: string;
  onSubmit(text: string): Promise<void>;
  onCancel(): void;
  children?: ReactNode;
}) {
  const projectId = useNotes((s) => s.projectId);
  const [start] = useState(() => {
    const draft = projectId ? getNoteDraft(projectId, draftKey) : null;
    return draft !== null && draft !== initial ? { text: draft, back: true } : { text: initial, back: false };
  });
  const [text, setText] = useState(start.text);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const [failed, setFailed] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const id = useId();

  useEffect(() => {
    field.current?.focus();
  }, []);

  const keep = (value: string) => {
    if (projectId) setNoteDraft(projectId, draftKey, value === initial ? '' : value);
  };
  const change = (value: string) => {
    setText(value);
    setFailed(false);
    keep(value);
  };
  const forget = () => {
    if (projectId) setNoteDraft(projectId, draftKey, '');
  };

  const over = tooLong(text);
  // Set at once, so a second click before the box redraws submits nothing (Task 10 review I1).
  const sending = useRef(false);
  const submit = async () => {
    if (busy || sending.current || !text.trim() || over) return;
    sending.current = true;
    setBusy(true);
    try {
      await onSubmit(text);
      forget();
      setBusy(false);
    } catch (e) {
      if (!(e instanceof NoteTooLongError)) console.error(e);
      setFailed(true);
      setBusy(false);
    } finally {
      sending.current = false;
    }
  };

  const cancel = () => {
    if (text.trim() && text !== initial) setAsking(true);
    else {
      forget();
      onCancel();
    }
  };

  const described = [start.back && `${id}-back`, over && `${id}-long`].filter(Boolean).join(' ') || undefined;
  return (
    <div
      className="note-box"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          e.preventDefault();
          cancel();
        }
      }}
    >
      <label htmlFor={`${id}-text`}>{label}</label>
      {start.back && (
        <p id={`${id}-back`} className="note-box-back">
          {DRAFT_BACK_TEXT}
        </p>
      )}
      <textarea
        id={`${id}-text`}
        ref={field}
        rows={3}
        value={text}
        aria-invalid={over || undefined}
        aria-describedby={described}
        onChange={(e) => change(e.target.value)}
      />
      {over && (
        <p id={`${id}-long`} className="error" role="alert">
          {TOO_LONG_TEXT}
        </p>
      )}
      {failed && !over && (
        <p className="error" role="alert">
          {NOTE_SAVE_FAILED}
        </p>
      )}
      {children}
      <div className="note-box-actions">
        <button type="button" className="btn-primary" disabled={busy || !text.trim()} onClick={() => void submit()}>
          {submitLabel}
        </button>
        <button type="button" onClick={cancel}>
          Cancel
        </button>
      </div>
      {asking && (
        // Its own keys stay inside it: the box's Escape and an outer dialog's Tab never see them.
        <div onKeyDown={(e) => e.stopPropagation()}>
          <ConfirmDialog
            text={DISCARD_TEXT}
            confirmLabel="Discard note"
            onConfirm={() => {
              setAsking(false);
              forget();
              onCancel();
            }}
            onCancel={() => {
              setAsking(false);
              field.current?.focus();
            }}
          />
        </div>
      )}
    </div>
  );
}
