import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { MutableRefObject } from 'react';
import { useProject } from './useProject';
import type { PlotSaveResult } from './useProject';
import { cellKey, MAX_CELL_LENGTH } from '../project/manifest';

const LIMIT = MAX_CELL_LENGTH.toLocaleString('en-US');

/** The note being typed. The grid keeps it so a page hide, or a column that vanishes, cannot lose it. */
export interface CellDraft {
  sceneId: string;
  plotLineId: string;
  text: string;
  /** What typing may reach: 2,000, or the length of a longer note that a merge joined. */
  limit: number;
}

export const LINE_GONE = 'This plot line was removed on another device, so this note could not be saved. Your text is still here.';
export const SCENE_GONE = 'This scene was removed, so this note could not be saved. Your text is still here.';
const TOO_LONG = `This note is too long to save. Shorten it to ${LIMIT} characters or fewer.`;
const FAILED = 'Could not save this note. Your text is still here. Try again.';

function problemFor(result: PlotSaveResult): string | null {
  if (result === 'line-gone') return LINE_GONE;
  if (result === 'scene-gone') return SCENE_GONE;
  if (result === 'too-long') return TOO_LONG;
  if (result === 'failed') return FAILED;
  return null;
}

/** The note as it stands in the book now ('' when there is none). */
export const storedNote = (sceneId: string, plotLineId: string) =>
  useProject.getState().manifest?.cells[cellKey(sceneId, plotLineId)] ?? '';

/** One cell at rest: a button that reads as the note (or a quiet dot) and opens the editor. */
export default function PlotCell({
  label,
  text,
  row,
  col,
  scene,
  line,
  tabIndex,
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
  onStart(): void;
}) {
  return (
    <button
      type="button"
      className={text ? 'plot-cell-btn' : 'plot-cell-btn empty'}
      aria-label={`${label}: ${text ? text.replace(/\s+/g, ' ') : 'empty'}`}
      data-cell=""
      data-row={row}
      data-col={col}
      data-scene={scene}
      data-line={line}
      tabIndex={tabIndex}
      onClick={onStart}
    >
      {text ? <span className="plot-cell-text">{text}</span> : <span aria-hidden="true">·</span>}
    </button>
  );
}

/**
 * The multi-line field for one note. Enter, blur and the grid's page-hide flush save it; Shift+Enter
 * adds a line; Escape cancels. A save that does not happen leaves the text here with a sentence why.
 */
export function CellEditor({
  sceneId,
  plotLineId,
  label,
  initial,
  draft,
  reason,
  onClose,
}: {
  sceneId: string;
  plotLineId: string;
  label: string;
  initial: string;
  draft: MutableRefObject<CellDraft | null>;
  /** Why the note cannot be saved, when its column or row is already gone. */
  reason?: string;
  onClose(focusCell: boolean): void;
}) {
  const start = useRef<CellDraft | null>(null);
  if (!start.current) {
    const d = draft.current;
    start.current =
      d && d.sceneId === sceneId && d.plotLineId === plotLineId
        ? d
        : { sceneId, plotLineId, text: initial, limit: Math.max(MAX_CELL_LENGTH, initial.length) };
    draft.current = start.current;
  }
  const limit = start.current.limit;
  const [text, setText] = useState(start.current.text);
  const [problem, setProblem] = useState<string | null>(null);
  const textRef = useRef(text);
  const settled = useRef(false);
  const saving = useRef(false);
  const box = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const el = box.current!;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);
  // Grows with the text, so a long note is read whole.
  useLayoutEffect(() => {
    const el = box.current!;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight + 2, Math.max(160, window.innerHeight * 0.6))}px`;
  }, [text]);

  const finish = (focusCell: boolean) => {
    settled.current = true;
    draft.current = null;
    onClose(focusCell);
  };

  const save = async (focusCell: boolean): Promise<void> => {
    if (settled.current || saving.current) return;
    const snapshot = textRef.current;
    if (snapshot.trim() === storedNote(sceneId, plotLineId)) {
      finish(focusCell);
      return;
    }
    saving.current = true;
    const result = await useProject.getState().setCell(sceneId, plotLineId, snapshot);
    saving.current = false;
    if (settled.current) return;
    if (result !== 'saved') {
      setProblem(problemFor(result));
      return;
    }
    setProblem(null);
    // More was typed while the save ran: keep the field and save that too.
    if (textRef.current.trim() !== snapshot.trim()) await save(focusCell);
    else finish(focusCell);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      finish(true);
    } else if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void save(true);
    }
  };

  const long = limit > MAX_CELL_LENGTH;
  const shown = problem ?? reason ?? null;
  const ids = { hint: `${sceneId}-${plotLineId}-hint`, note: `${sceneId}-${plotLineId}-note`, err: `${sceneId}-${plotLineId}-err` };
  return (
    <div className="plot-editor">
      <textarea
        ref={box}
        aria-label={label}
        aria-describedby={[shown && ids.err, (long || text.length >= limit) && ids.note, ids.hint].filter(Boolean).join(' ')}
        aria-invalid={shown ? true : undefined}
        value={text}
        maxLength={limit}
        rows={3}
        onChange={(e) => {
          textRef.current = e.target.value;
          if (draft.current) draft.current.text = e.target.value;
          setText(e.target.value);
        }}
        onKeyDown={onKeyDown}
        onBlur={() => void save(false)}
      />
      {shown && (
        <p id={ids.err} role="alert" className="plot-note-error">
          {shown}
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
        Enter saves. Shift+Enter adds a line. Escape cancels.
      </p>
    </div>
  );
}
