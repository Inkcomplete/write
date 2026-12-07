import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { MutableRefObject } from 'react';
import { useProject } from './useProject';
import { dropNote, keepNote, keptNoteFor, problemFor, saveNote, useKeptNotes } from './keptNotes';
import type { Unsaved } from './keptNotes';
import { cellKey, MAX_CELL_LENGTH } from '../project/manifest';
import { PostItCount } from './PostItCount';
import { plural } from './format';

const LIMIT = MAX_CELL_LENGTH.toLocaleString('en-US');
export const BOTH_VERSIONS = 'A note on the plot grid was changed on both devices. It now holds both versions.';

/** The note being typed. The grid keeps it so a page hide cannot lose it. */
export interface CellDraft {
  sceneId: string;
  plotLineId: string;
  projectId: string;
  label: string;
  text: string;
  /** The note as it stood in the book when typing began. */
  base: string;
  /** What the field opened with, and whether that was a kept note (which is saved as it is, untouched or not). */
  opened: string;
  kept: boolean;
}

/** Nothing was typed: saving would write what the book already had (or, worse, an older copy of it). */
export const untouched = (d: Pick<CellDraft, 'text' | 'opened' | 'kept'>) => !d.kept && d.text.trim() === d.opened.trim();

/** The note as it stands in the book now ('' when there is none). */
export const storedNote = (sceneId: string, plotLineId: string) =>
  useProject.getState().manifest?.cells[cellKey(sceneId, plotLineId)] ?? '';

/** What typing and a changed note make together: the one that holds the other, else both, as the merge does. */
export function bothVersions(typed: string, stored: string): string {
  const t = typed.trim();
  if (t.includes(stored)) return t;
  if (stored.includes(t)) return stored;
  return `${stored}\n\n${t}`;
}

/** Whether the book's note changed (to something else) while the writer was typing. */
const changedUnderneath = (typed: string, stored: string, base: string) => stored !== base && stored !== '' && stored !== typed.trim();

/** The text to save when no one can review it (page hide, leaving): both versions if the note changed meanwhile. */
export function textToSave(d: Pick<CellDraft, 'sceneId' | 'plotLineId' | 'text' | 'base'>): string {
  const stored = storedNote(d.sceneId, d.plotLineId);
  return changedUnderneath(d.text, stored, d.base) ? bothVersions(d.text, stored) : d.text;
}

/** One cell at rest: a button that reads as the note (or a quiet dot) and opens the editor. */
const PlotCell = memo(function PlotCell({
  label,
  text,
  row,
  col,
  scene,
  line,
  tabIndex,
  quiet,
  notes = 0,
  onStart,
}: {
  /** "Debt, Low water": the plot line and the scene. */
  label: string;
  text: string;
  row: number;
  col: number;
  scene: string;
  line: string;
  tabIndex: 0 | -1;
  /** "Quiet stretch, 4 scenes" on the first cell of a stretch: part of its name, so it is heard as the arrow keys reach it. */
  quiet?: string;
  /** The open post-it notes on the cell (Task 9): a number in its corner, said after its text. */
  notes?: number;
  onStart(sceneId: string, plotLineId: string): void;
}) {
  const said = text ? text.replace(/\s+/g, ' ') : 'empty';
  // After text that already ends a sentence, no second full stop (“Owes Kell. 1 note”; ruling 9).
  const noteWords = notes > 0 ? `${/[.!?…]\s*$/.test(said) ? ' ' : '. '}${plural(notes, 'note')}` : '';
  return (
    <button
      type="button"
      className={text ? 'plot-cell-btn' : 'plot-cell-btn empty'}
      aria-label={`${label}: ${said}${noteWords}${quiet ? `. ${quiet}` : ''}`}
      data-cell=""
      data-row={row}
      data-col={col}
      data-scene={scene}
      data-line={line}
      tabIndex={tabIndex}
      onClick={() => onStart(scene, line)}
    >
      {text ? <span className="plot-cell-text">{text}</span> : <span aria-hidden="true">·</span>}
      <PostItCount count={notes} />
    </button>
  );
});
export default PlotCell;

/**
 * The multi-line field for one note. Enter, blur, page hide and leaving all save it; Shift+Enter adds
 * a line; Escape cancels. A note that does not save is kept (keptNotes) and stays here with a sentence
 * why, a Discard button, and no Escape. If the book's note changed while typing, both versions are
 * put in the field to check before saving.
 */
export function CellEditor({
  projectId,
  sceneId,
  plotLineId,
  label,
  initial,
  unsaved,
  keptBase,
  focus,
  draft,
  onDiscard,
  onClose,
  notes = 0,
  onAddNote,
  onSeeNotes,
}: {
  projectId: string;
  sceneId: string;
  plotLineId: string;
  label: string;
  initial: string;
  /** Why a kept note is here, when it is. */
  unsaved?: Unsaved;
  /** For a kept note: what the book held when it was typed. */
  keptBase?: string;
  /** The writer opened this one: it takes focus and counts as the note being typed. */
  focus: boolean;
  draft: MutableRefObject<CellDraft | null>;
  /** Present for a kept note: asks to throw it away. */
  onDiscard?: () => void;
  onClose(focusCell: boolean): void;
  /** The open post-it notes on the cell (Task 9). */
  notes?: number;
  /** Opens the add-a-note dialog on the cell, once the cell is saved and closed. */
  onAddNote?: () => void;
  /** Procrastinote with the cell's notes, once the cell is saved and closed. */
  onSeeNotes?: () => void;
}) {
  const [text, setText] = useState(initial);
  const [limit, setLimit] = useState(Math.max(MAX_CELL_LENGTH, initial.length));
  const [problem, setProblem] = useState<string | null>(unsaved ? problemFor(unsaved) : null);
  const [both, setBoth] = useState(false);
  const textRef = useRef(initial);
  const base = useRef(keptBase ?? storedNote(sceneId, plotLineId));
  const opened = useRef({ opened: initial, kept: !!unsaved });
  const own = useRef<CellDraft | null>(null);
  const settled = useRef(false);
  const saving = useRef(false);
  const typed = useRef(false);
  const box = useRef<HTMLTextAreaElement>(null);

  if (focus && !own.current) {
    const d = draft.current;
    own.current =
      d && d.sceneId === sceneId && d.plotLineId === plotLineId
        ? d
        : { sceneId, plotLineId, projectId, label, text: initial, base: base.current, opened: initial, kept: !!unsaved };
    draft.current = own.current;
  }

  useEffect(() => {
    if (!focus) return;
    const el = box.current!;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, [focus]);
  // Leaving with typed words unsaved (the column went, another cell opened): save them, or keep them.
  useEffect(
    () => () => {
      if (typed.current && !settled.current && !saving.current && !untouched({ text: textRef.current, ...opened.current })) {
        void saveNote(projectId, sceneId, plotLineId, textToSave({ sceneId, plotLineId, text: textRef.current, base: base.current }), label, base.current);
      }
      if (own.current && draft.current === own.current) draft.current = null;
    },
    [],
  );
  // Grows with the text, so a long note is read whole.
  useLayoutEffect(() => {
    const el = box.current!;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight + 2, Math.max(160, window.innerHeight * 0.6))}px`;
  }, [text]);

  /** A kept note follows what is in its field, so a page hide or a reload has the latest words. */
  const updateKept = (next: string) => {
    const cur = keptNoteFor(useKeptNotes.getState().notes, projectId, sceneId, plotLineId);
    if (cur) keepNote({ ...cur, text: next });
  };

  const setBoth_ = (next: string) => {
    textRef.current = next;
    if (own.current) own.current.text = next;
    setText(next);
  };

  const finish = (focusCell: boolean) => {
    settled.current = true;
    if (own.current && draft.current === own.current) draft.current = null;
    onClose(focusCell);
  };

  const save = async (focusCell: boolean): Promise<void> => {
    if (settled.current || saving.current) return;
    const snapshot = textRef.current;
    const stored = storedNote(sceneId, plotLineId);
    if (untouched({ text: snapshot, ...opened.current })) {
      // Nothing typed: leave the book's note (which may have changed since) alone. A note kept from
      // a failed save and typed back to the book's note is not needed any more.
      if (snapshot.trim() === stored) dropNote({ projectId, sceneId, plotLineId });
      finish(focusCell);
      return;
    }
    if (snapshot.trim() === stored) {
      dropNote({ projectId, sceneId, plotLineId });
      finish(focusCell);
      return;
    }
    if (changedUnderneath(snapshot, stored, base.current)) {
      // Another device changed this note while it was open: show both, and let the writer check.
      const merged = bothVersions(snapshot, stored);
      base.current = stored;
      if (own.current) own.current.base = stored;
      setLimit((l) => Math.max(l, merged.length));
      setBoth_(merged);
      setBoth(true);
      return;
    }
    saving.current = true;
    const result = await saveNote(projectId, sceneId, plotLineId, snapshot, label, base.current);
    saving.current = false;
    if (settled.current) return;
    if (result !== 'saved') {
      setProblem(problemFor(result));
      // Words typed while that save ran are kept too.
      if (textRef.current !== snapshot) updateKept(textRef.current);
      return;
    }
    setProblem(null);
    setBoth(false);
    // More was typed while the save ran: keep the field and save that too.
    if (textRef.current.trim() !== snapshot.trim()) await save(focusCell);
    else finish(focusCell);
  };

  // Escape in the field or on its note buttons (ruling 9) closes the cell.
  const onEscape = (e: React.KeyboardEvent) => {
    if (e.key !== 'Escape') return false;
    e.stopPropagation();
    // A note that did not save is not thrown away by a key: Discard asks first.
    if (onDiscard) return true;
    e.preventDefault();
    finish(true);
    return true;
  };
  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (onEscape(e)) return;
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void save(true);
    }
  };

  // The post-it buttons (preflight F10): focus moving to them keeps the cell open; leaving the cell
  // saves it. A click does not take focus from the field, and saves the cell as Enter does first.
  const stayingInside = (e: React.FocusEvent) => {
    const to = e.relatedTarget as Node | null;
    const editor = e.currentTarget.closest('.plot-editor');
    if (!to || !editor) return false;
    return to === box.current || !!editor.querySelector('.plot-editor-notes')?.contains(to);
  };
  const thenDo = (next?: () => void) => async () => {
    await save(false);
    if (settled.current) next?.();
  };

  const long = limit > MAX_CELL_LENGTH;
  const ids = { hint: `${sceneId}-${plotLineId}-hint`, note: `${sceneId}-${plotLineId}-note`, err: `${sceneId}-${plotLineId}-err`, both: `${sceneId}-${plotLineId}-both` };
  return (
    <div className="plot-editor">
      <textarea
        ref={box}
        aria-label={label}
        aria-describedby={[problem && ids.err, both && ids.both, (long || text.length >= limit) && ids.note, ids.hint].filter(Boolean).join(' ')}
        aria-invalid={problem ? true : undefined}
        value={text}
        maxLength={limit}
        rows={3}
        onChange={(e) => {
          typed.current = true;
          setBoth(false);
          textRef.current = e.target.value;
          if (own.current) own.current.text = e.target.value;
          updateKept(e.target.value);
          setText(e.target.value);
        }}
        onKeyDown={onKeyDown}
        onBlur={(e) => {
          if (!stayingInside(e)) void save(false);
        }}
      />
      {problem && (
        <p id={ids.err} role="alert" className="plot-note-error">
          {problem}
        </p>
      )}
      {both && (
        <p id={ids.both} role="status" className="plot-note-hint">
          {BOTH_VERSIONS}
        </p>
      )}
      {long ? (
        <p id={ids.note} className="plot-note-hint">
          This note is longer than {LIMIT} characters because two versions were joined. You can shorten it, but not make it longer.
        </p>
      ) : (
        text.length >= limit && (
          <p id={ids.note} role="status" className="plot-note-hint">
            A note can be up to {LIMIT} characters. Typing stops here.
          </p>
        )
      )}
      <p id={ids.hint} className="plot-note-hint">
        {onDiscard ? 'Enter saves. Shift+Enter adds a line.' : 'Enter saves. Shift+Enter adds a line. Escape cancels.'}
      </p>
      {onDiscard && (
        <button type="button" onClick={onDiscard}>
          Discard this note
        </button>
      )}
      {onAddNote && (
        <div className="plot-editor-notes" onKeyDown={onEscape}>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onBlur={(e) => {
              if (!stayingInside(e)) void save(false);
            }}
            onClick={() => void thenDo(onAddNote)()}
          >
            Add a note on this cell
          </button>
          {notes > 0 && onSeeNotes && (
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onBlur={(e) => {
                if (!stayingInside(e)) void save(false);
              }}
              onClick={() => void thenDo(onSeeNotes)()}
            >
              {`See its notes (${notes.toLocaleString('en-US')})`}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
