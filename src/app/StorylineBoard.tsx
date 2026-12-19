// Plotris · storylines: the storyline board (docs/superpowers/specs/2026-12-19-plotris-storylines-design.md).
// Columns across the top are where in the book things happen; each row is a storyline; each card is a
// happening in a cell (a storyline's row in a column). A happening on several storylines is one card,
// in the row of its home storyline, and every storyline it is on runs its line through it.
//
// It is a table, so a screen reader hears each cell by its storyline and column; every action is a
// button or a menu item, and a drag is never the only way (Move…, Move left/right, Move up/down).
// Changes go through usePlot.act (one store change, the board read again, a sync asked for); what
// happened is said on the status line, with Undo after a happening is removed. Titles and texts are
// saved when the writer is done with a field (HappeningCard, keptEdits), never on each key.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  useDroppable,
  useSensor,
  useSensors,
  type Announcements,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import { SortableContext, horizontalListSortingStrategy, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { boardCollide, boardKeyboardCoordinates, kindOf } from './boardDrag';
import ModuleName from './ModuleName';
import ConfirmDialog from './ConfirmDialog';
import HappeningCard, { type HappeningAction, type StorylineName } from './HappeningCard';
import { ColumnHeader, StorylineHeader, type StorylineAction } from './BoardHeaders';
import StorylineLines from './StorylineLines';
import { catchTyping, type TypedAhead } from './typeAhead';
import { LinkSceneDialog, MergeDialog, MoveDialog, StartStorylineDialog, StorylinesDialog, type Place } from './StorylineDialogs';
import { NoteDialogOn } from './NoteDialog';
import { usePlotrisGame } from './usePlotrisGame';
import { useDismissOutside } from './useMenu';
import { usePlot } from './usePlot';
import { useNoteCounts } from './noteCounts';
import { navigate, notesHref, useRoute } from './router';
import { dropEdit, keptEditFor, settleKeptEdits, useKeptEdits } from './keptEdits';
import { dropNote, useKeptNotes, type KeptNote } from './keptNotes';
import { plural } from './format';
import {
  BOARD_HINT,
  COLOUR_NAMES,
  EMPTY_DO,
  EMPTY_DRY,
  NO_COLUMNS,
  NO_STORYLINES,
  columnRemovalNote,
  namesList,
  problemText,
  storylineRemovalNote,
} from './storylineWords';
import { onText, type BookShape } from '../notes/place';
import type { NoteTarget } from '../notes/types';
import { boardCellKey, cellOf, happeningFor, type PlotHappening, type PlotWaiting } from '../plot/model';
import { columnRemoval, storylineRemoval } from '../plot/ops';
import { happeningNoteTarget, storylineNoteTarget } from '../plot/notes';
import { carriedHappeningId, storylineIdFor } from '../plot/carryOver';
import { findNode, notePageIds, sceneIds } from '../project/binder';
import type { Manifest } from '../project/types';
import type { SceneIndexEntry } from '../store/projectStore';
import type { ProjectStore } from '../store/projectStore';

type Dialog =
  | { type: 'move'; id: string }
  | { type: 'place'; id: string }
  | { type: 'storylines'; id: string }
  | { type: 'merge'; id: string }
  | { type: 'start'; id: string }
  | { type: 'link'; id: string }
  | { type: 'remove-column'; id: string }
  | { type: 'remove-storyline'; id: string }
  | { type: 'discard-note'; note: KeptNote };

interface Said {
  text: string;
  /** Takes back what was said to be done (a happening removed). */
  undo?: () => Promise<void>;
  n: number;
}

const idOf = (id: string) => id.slice(id.indexOf(':') + 1);

/** One cell: the happenings whose home row and column it is, an add field, and its Add button. */
function Cell({
  storylineName,
  columnName,
  cellId,
  ids,
  adding,
  children,
  onStartAdd,
  onAdd,
  onEndAdd,
}: {
  storylineName: string;
  columnName: string;
  cellId: string;
  ids: string[];
  adding: boolean;
  children: React.ReactNode;
  onStartAdd(): void;
  onAdd(title: string): Promise<boolean>;
  onEndAdd(focus: boolean): void;
}) {
  const drop = useDroppable({ id: `cell:${cellId}` });
  const [title, setTitle] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const busy = useRef(false);
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (adding) box.current?.focus();
    else {
      setTitle('');
      setProblem(null);
    }
  }, [adding]);
  const add = async (then: 'more' | 'close') => {
    if (busy.current) return;
    const t = title.trim();
    if (!t) {
      if (then === 'close') onEndAdd(false);
      else setProblem(problemText('title-required'));
      return;
    }
    busy.current = true;
    const ok = await onAdd(t);
    busy.current = false;
    if (!ok) {
      setProblem(`Not added. Your text is still here. ${problemText(usePlot.getState().failure ?? 'failed')}`);
      return;
    }
    setTitle('');
    setProblem(null);
    if (then === 'close') onEndAdd(false);
    else box.current?.focus();
  };
  const label = `Add a happening to “${storylineName}” in “${columnName}”`;
  return (
    <td ref={drop.setNodeRef} className={drop.isOver ? 'sl-cell drop-target' : 'sl-cell'}>
      <SortableContext items={ids.map((i) => `hap:${i}`)} strategy={verticalListSortingStrategy}>
        {ids.length > 0 && <ul className="sl-cards">{children}</ul>}
      </SortableContext>
      {adding ? (
        <div className="sl-add-field">
          <label className="sl-field">
            <span>New happening</span>
            <input
              ref={box}
              value={title}
              maxLength={200}
              aria-describedby={problem ? `sl-add-err-${cellId}` : undefined}
              aria-invalid={problem ? true : undefined}
              onChange={(e) => {
                setTitle(e.target.value);
                setProblem(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void add('more');
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  e.stopPropagation();
                  onEndAdd(true);
                }
              }}
              onBlur={() => void add('close')}
            />
          </label>
          {problem && (
            <p id={`sl-add-err-${cellId}`} role="alert" className="plot-note-error">
              {problem}
            </p>
          )}
          <p className="plot-note-hint">Enter adds it. Escape closes the field.</p>
        </div>
      ) : (
        <button type="button" className="sl-add" data-add-in={cellId} aria-label={label} title={label} onClick={onStartAdd}>
          <span aria-hidden="true">+</span>
        </button>
      )}
    </td>
  );
}

export default function StorylineBoard({ projectId, manifest, index }: { projectId: string; manifest: Manifest; index: SceneIndexEntry[] }) {
  const plot = usePlot((s) => s.plot);
  const loaded = usePlot((s) => (s.projectId === projectId ? s.loaded : 'loading'));
  const keptAll = useKeptEdits((s) => s.edits);
  const kept = useMemo(() => keptAll.filter((e) => e.projectId === projectId), [keptAll, projectId]);
  const oldNotesAll = useKeptNotes((s) => s.notes);
  const oldNotes = useMemo(() => oldNotesAll.filter((n) => n.projectId === projectId), [oldNotesAll, projectId]);
  const counts = useNoteCounts(projectId);
  const root = useRef<HTMLElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const plotris = usePlotrisGame(projectId, root);

  const [menu, setMenu] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  // What was typed while a just-added column or storyline was saving, for its name field (catchTyping).
  const [typedAhead, setTypedAhead] = useState<{ key: string; take: () => TypedAhead } | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [said, setSaid] = useState<Said | null>(null);
  const [alert, setAlert] = useState('');
  const [noteOn, setNoteOn] = useState<{ target: NoteTarget; back: string } | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  useDismissOutside(menu, closeMenu);

  // The old plot grid becomes the board the first time Plotris opens with it (spec "Carrying the old grid over").
  // Until it has, nothing can be added: a board with anything on it is never carried over.
  const carried = useRef(false);
  const [carryFailed, setCarryFailed] = useState(false);
  const hasLines = manifest.plotLines.length > 0;
  const awaitingCarry = hasLines && !plot.exists;
  useEffect(() => {
    if (loaded !== 'ready' || plot.exists || !hasLines || carried.current) return;
    carried.current = true;
    void usePlot
      .getState()
      .carryOver()
      .then(() => {
        const now = usePlot.getState();
        if (now.projectId === projectId && now.loaded === 'ready' && !now.plot.exists) setCarryFailed(true);
      });
  }, [loaded, plot.exists, hasLines, projectId]);

  // Kept words the board holds by now (saved since, or kept by mistake) are forgotten.
  useEffect(() => {
    if (loaded === 'ready') settleKeptEdits(projectId, plot);
  }, [loaded, plot, projectId]);

  // Focus to restore once the board has redrawn.
  const pendingFocus = useRef<string | null>(null);
  useEffect(() => {
    const selector = pendingFocus.current;
    if (!selector) return;
    const el = root.current?.querySelector<HTMLElement>(selector);
    if (el) {
      pendingFocus.current = null;
      el.focus();
    }
  });
  const [, redraw] = useState(0);
  /** Focus goes to `selector` once the board has redrawn after the change now running. */
  const focusAfter = (selector: string) => {
    pendingFocus.current = selector;
    redraw((n) => n + 1);
  };
  const focusNow = (selector: string) => root.current?.querySelector<HTMLElement>(selector)?.focus();

  const say = (text: string, undo?: () => Promise<void>) => setSaid((s) => ({ text, ...(undo ? { undo } : {}), n: (s?.n ?? 0) + 1 }));

  /**
   * One change: what to say when it is made, the reason on the alert line when not. Focus goes where
   * `focus` (or a focusAfter just before) says once the board has redrawn with the change (a card
   * that moved is a new element).
   */
  const run = async <T,>(change: (store: ProjectStore, projectId: string) => Promise<T>, done: (result: T) => string | null, focus?: string): Promise<T | null> => {
    setAlert('');
    // Focus asked for just before the change waits for it: the element may be redrawn elsewhere.
    const want = focus ?? pendingFocus.current;
    pendingFocus.current = null;
    const result = await usePlot.getState().act(change);
    if (result === null) setAlert(problemText(usePlot.getState().failure ?? 'failed'));
    else {
      const text = done(result);
      if (text) say(text);
    }
    if (want) focusAfter(want);
    return result;
  };

  // The book's scenes as a happening may link them: live scenes of the manuscript, note pages aside.
  const book: BookShape = useMemo(() => ({ binder: manifest.binder, index, bible: [], plotLines: [], trashed: new Set() }), [manifest.binder, index]);
  const scenes = useMemo(() => {
    const live = new Set(index.map((e) => e.id));
    const pages = notePageIds(index);
    return sceneIds(manifest.binder)
      .filter((id) => live.has(id) && !pages.has(id))
      .map((id) => ({ id, name: onText({ kind: 'scene', id }, book) }));
  }, [manifest.binder, index, book]);
  const sceneName = (id: string | null): string | null => {
    if (!id || !index.some((e) => e.id === id) || findNode(manifest.binder, id)?.node.type !== 'scene') return null;
    return onText({ kind: 'scene', id }, book);
  };

  const storylineName = (id: string) => plot.storylines.find((s) => s.id === id)?.name ?? '';
  const columnName = (id: string) => plot.columns.find((c) => c.id === id)?.name ?? '';
  const namesOf = (h: PlotHappening): StorylineName[] =>
    h.storylines.flatMap((id) => {
      const s = plot.storylines.find((x) => x.id === id);
      return s ? [{ name: s.name, colour: s.colour }] : [];
    });
  // ---- columns ----
  const addColumn = async () => {
    const typed = catchTyping();
    const id = await run((st, p) => st.addPlotColumn(p, { name: '' }), () => null);
    if (!id) {
      typed();
      return;
    }
    say(`Added the column “${usePlot.getState().plot.columns.find((c) => c.id === id)?.name ?? ''}”.`);
    // The name field takes what was typed meanwhile, and stops the catch, once it is there.
    setTypedAhead({ key: `col:${id}`, take: typed });
    setRenaming(`col:${id}`);
  };
  const finishColumnRename = async (id: string, text: string | null, focusMenu: boolean) => {
    setRenaming(null);
    setTypedAhead(null);
    const before = columnName(id);
    const name = text?.trim() ?? '';
    if (focusMenu) focusAfter(`[data-col-menu="${id}"]`);
    if (text !== null && !name) setAlert(`A column needs a name. It is still “${before}”.`);
    else if (name && name !== before) await run((st, p) => st.renamePlotColumn(p, id, name), () => `Renamed the column to “${name}”.`);
  };
  const moveColumn = async (id: string, to: number, focus: string) => {
    focusAfter(focus);
    await run(
      (st, p) => st.movePlotColumn(p, id, to),
      (moved) => {
        const now = usePlot.getState().plot.columns;
        const at = now.findIndex((c) => c.id === id);
        return moved ? `Moved the column “${now[at]?.name ?? ''}” to place ${at + 1} of ${now.length}.` : `The column “${now[at]?.name ?? ''}” stays where it is.`;
      },
    );
  };
  const askRemoveColumn = (id: string) => {
    const r = columnRemoval(plot, id);
    if (!r.allowed) {
      setAlert(`“${columnName(id)}” is the only column and holds ${plural(r.happenings, 'happening')}, so it cannot be removed. Add another column first, or remove its happenings.`);
      focusNow(`[data-col-menu="${id}"]`);
      return;
    }
    setDialog({ type: 'remove-column', id });
  };
  const removeColumn = async (id: string) => {
    const name = columnName(id);
    setDialog(null);
    focusAfter('[data-add-column]');
    await run(
      (st, p) => st.removePlotColumn(p, id),
      (r) => (r.moved ? `Removed the column “${name}”. Its ${plural(r.moved, 'happening')} ${r.moved === 1 ? 'is' : 'are'} now in “${r.to ? columnName(r.to) || usePlot.getState().plot.columns.find((c) => c.id === r.to)?.name : ''}”.` : `Removed the column “${name}”.`),
    );
  };

  // ---- storylines ----
  const addStoryline = async () => {
    const typed = catchTyping();
    const id = await run((st, p) => st.addStoryline(p, { name: '' }), () => null);
    if (!id) {
      typed();
      return;
    }
    say(`Added the storyline “${usePlot.getState().plot.storylines.find((s) => s.id === id)?.name ?? ''}”.`);
    // The name field takes what was typed meanwhile, and stops the catch, once it is there.
    setTypedAhead({ key: `row:${id}`, take: typed });
    setRenaming(`row:${id}`);
  };
  const finishStorylineRename = async (id: string, text: string | null, focusMenu: boolean) => {
    setRenaming(null);
    setTypedAhead(null);
    const before = storylineName(id);
    const name = text?.trim() ?? '';
    if (focusMenu) focusAfter(`[data-row-menu="${id}"]`);
    if (text !== null && !name) setAlert(`A storyline needs a name. It is still “${before}”.`);
    else if (name && name !== before) await run((st, p) => st.renameStoryline(p, id, name), () => `Renamed the storyline to “${name}”.`);
  };
  const moveStoryline = async (id: string, to: number, focus: string) => {
    focusAfter(focus);
    await run(
      (st, p) => st.moveStoryline(p, id, to),
      (moved) => {
        const now = usePlot.getState().plot.storylines;
        const at = now.findIndex((s) => s.id === id);
        return moved ? `Moved the storyline “${now[at]?.name ?? ''}” to row ${at + 1} of ${now.length}.` : `The storyline “${now[at]?.name ?? ''}” stays where it is.`;
      },
    );
  };
  const onStorylineAction = (id: string, a: StorylineAction) => {
    setMenu(null);
    const at = plot.storylines.findIndex((s) => s.id === id);
    if (a === 'rename') setRenaming(`row:${id}`);
    else if (a === 'up' || a === 'down') void moveStoryline(id, at + (a === 'up' ? -1 : 1), `[data-row-menu="${id}"]`);
    else if (a === 'add-note') {
      const back = `[data-row-menu="${id}"]`;
      focusNow(back);
      setNoteOn({ target: storylineNoteTarget(id), back });
    } else if (a === 'see-notes') navigate(notesHref(projectId, { target: `plotline:${id}` }));
    else if (a === 'remove') setDialog({ type: 'remove-storyline', id });
    else {
      focusAfter(`[data-row-menu="${id}"]`);
      void run((st, p) => st.recolourStoryline(p, id, a.colour), () => `The storyline “${storylineName(id)}” is now ${COLOUR_NAMES[a.colour].toLowerCase()}.`);
    }
  };
  const removeStoryline = async (id: string) => {
    const name = storylineName(id);
    setDialog(null);
    focusAfter('[data-add-storyline]');
    await run(
      (st, p) => st.removeStoryline(p, id),
      (r) => `Removed the storyline “${name}”.${r.removed ? ` ${plural(r.removed, 'happening')} went with it.` : ''}`,
    );
  };

  // ---- happenings ----
  const addHappening = async (storylineId: string, columnId: string, title: string): Promise<boolean> => {
    const id = await usePlot.getState().act((st, p) => st.addHappening(p, { columnId, storylineId, title }));
    if (id === null) return false;
    say(`Added the happening “${title}” to ${storylineName(storylineId)} in “${columnName(columnId)}”.`);
    return true;
  };
  const moveHappening = async (id: string, to: Place, focus: string) => {
    focusAfter(focus);
    const title = plot.happenings.get(id)?.title ?? plot.waiting.find((w) => w.id === id)?.title ?? '';
    await run(
      (st, p) => st.moveHappening(p, id, to),
      (moved) => {
        if (!moved) return `“${title}” is already there.`;
        const h = usePlot.getState().plot.happenings.get(id);
        if (!h) return null;
        const cell = cellOf(usePlot.getState().plot, h.home, h.columnId);
        const name = (sid: string) => usePlot.getState().plot.storylines.find((s) => s.id === sid)?.name ?? '';
        const col = usePlot.getState().plot.columns.find((c) => c.id === h.columnId)?.name ?? '';
        return `Moved “${title}” to ${name(h.home)} in “${col}”, ${cell.findIndex((x) => x.id === id) + 1} of ${cell.length}.`;
      },
    );
  };
  const removeHappening = async (id: string, focus: string) => {
    const title = plot.happenings.get(id)?.title ?? plot.waiting.find((w) => w.id === id)?.title ?? '';
    focusAfter(focus);
    const ok = await run((st, p) => st.removeHappening(p, id), () => null);
    if (!ok) return;
    say(`Removed the happening “${title}”.`, async () => {
      const back = await run((st, p) => st.restoreHappening(p, id), (r) => (r ? `Brought back the happening “${title}”.` : 'That could not be undone.'));
      if (back) focusAfter(`[data-hap-menu="${id}"]`);
    });
  };

  const onHappeningAction = (id: string, a: HappeningAction) => {
    const h = plot.happenings.get(id);
    setMenu(null);
    if (!h) return;
    const back = `[data-hap-menu="${id}"]`;
    switch (a) {
      case 'edit':
        setEditing(id);
        return;
      case 'move':
      case 'storylines':
      case 'merge':
      case 'start':
      case 'link':
        focusNow(back);
        setDialog({ type: a, id });
        return;
      case 'split':
        focusAfter(back);
        void run((st, p) => st.splitHappening(p, id), (ids) => `Split “${h.title}” into ${ids.length + 1} happenings, one on each storyline.`);
        return;
      case 'unlink':
        focusAfter(back);
        void run((st, p) => st.linkHappeningScene(p, id, null), () => `“${h.title}” is no longer linked to a scene.`);
        return;
      case 'add-note': {
        const target = happeningNoteTarget(plot, id);
        focusNow(back);
        if (target) setNoteOn({ target, back });
        return;
      }
      case 'see-notes':
        navigate(notesHref(projectId, { target: `happening:${id}` }));
        return;
      case 'remove': {
        // Focus goes to the next card in the cell, else the one before, else the cell's Add button.
        const cell = cellOf(plot, h.home, h.columnId);
        const at = cell.findIndex((x) => x.id === id);
        const next = cell[at + 1] ?? cell[at - 1];
        void removeHappening(id, next ? `[data-hap-menu="${next.id}"]` : `[data-add-in="${boardCellKey(h.home, h.columnId)}"]`);
        return;
      }
    }
  };

  // ---- drag and drop ----
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), useSensor(KeyboardSensor, { coordinateGetter: boardKeyboardCoordinates }));
  const nameOfDrag = (dragId: string): string => {
    const k = kindOf(dragId);
    const id = idOf(dragId);
    if (k === 'col') return `the column “${columnName(id)}”`;
    if (k === 'row') return `the storyline “${storylineName(id)}”`;
    if (k === 'hap') return `“${plot.happenings.get(id)?.title ?? ''}”`;
    if (k === 'cell') {
      const [s, c] = id.split('|');
      return `${storylineName(s!)} in “${columnName(c!)}”`;
    }
    return '';
  };
  const announcements: Announcements = {
    onDragStart: ({ active }) => `Picked up ${nameOfDrag(String(active.id))}.`,
    onDragOver: ({ active, over }) => (over && over.id !== active.id ? `Over ${nameOfDrag(String(over.id))}.` : undefined),
    onDragEnd: () => undefined, // the status line says where it landed
    onDragCancel: ({ active }) => `Cancelled. ${nameOfDrag(String(active.id)).replace(/^./, (c) => c.toUpperCase())} has not moved.`,
  };
  const onDragStart = ({ active }: DragStartEvent) => {
    setMenu(null);
    setDragging(String(active.id));
  };
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    setDragging(null);
    if (!over) return;
    const a = String(active.id);
    const o = String(over.id);
    const id = idOf(a);
    if (kindOf(a) === 'col' && kindOf(o) === 'col') {
      const to = plot.columns.findIndex((c) => c.id === idOf(o));
      if (to >= 0) void moveColumn(id, to, `[data-col-handle="${id}"]`);
    } else if (kindOf(a) === 'row' && kindOf(o) === 'row') {
      const to = plot.storylines.findIndex((s) => s.id === idOf(o));
      if (to >= 0) void moveStoryline(id, to, `[data-row-handle="${id}"]`);
    } else if (kindOf(a) === 'hap') {
      const h = plot.happenings.get(id);
      if (!h) return;
      let to: Place | null = null;
      if (kindOf(o) === 'hap') {
        const target = plot.happenings.get(idOf(o));
        if (target) to = { columnId: target.columnId, storylineId: target.home, index: Math.max(0, cellOf(plot, target.home, target.columnId).findIndex((x) => x.id === target.id)) };
      } else if (kindOf(o) === 'cell') {
        const [s, c] = idOf(o).split('|') as [string, string];
        to = { columnId: c, storylineId: s, index: cellOf(plot, s, c).filter((x) => x.id !== id).length };
      }
      if (!to) return;
      const same = to.columnId === h.columnId && to.storylineId === h.home && cellOf(plot, h.home, h.columnId).findIndex((x) => x.id === id) === to.index;
      if (same) {
        say(`“${h.title}” stays where it is.`);
        return;
      }
      void moveHappening(id, to, `[data-hap-handle="${id}"]`);
    }
  };

  // ---- addresses: `?happening=`, `?line=` and an old `?cell=` (a note's Go to) focus that place, once ----
  const route = useRoute();
  const q = route.name === 'book' ? route.query : null;
  const wantHappening = q?.get('happening') ?? null;
  const wantLine = q?.get('line') ?? null;
  const wantCell = q?.get('cell') ?? null;
  const focusedFor = useRef<string | null>(null);
  useEffect(() => {
    const want = wantHappening ? `h:${wantHappening}` : wantCell ? `c:${wantCell}` : wantLine ? `l:${wantLine}` : null;
    if (!want || focusedFor.current === want || loaded !== 'ready') return;
    let selector: string | null = null;
    if (wantHappening || wantCell) {
      let hid = wantHappening;
      if (!hid && wantCell) {
        const at = wantCell.indexOf(':');
        if (at > 0) hid = carriedHappeningId(wantCell.slice(0, at), wantCell.slice(at + 1));
      }
      const shown = hid ? happeningFor(plot, hid) : null;
      if (shown) selector = `[data-hap-open="${shown}"]`;
    } else if (wantLine) selector = `[data-row-menu="${storylineIdFor(wantLine)}"]`;
    const el = selector ? root.current?.querySelector<HTMLElement>(selector) : null;
    if (!el) return;
    focusedFor.current = want;
    el.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    el.focus();
  }, [wantHappening, wantLine, wantCell, plot, loaded]);

  // Ctrl+Alt+M (Cmd+Alt+M on a Mac), as in the editor: a note on the focused card or storyline. Never with AltGr, which types.
  const onKeyDown = (e: React.KeyboardEvent) => {
    const el = e.target as HTMLElement;
    if ((e.ctrlKey || e.metaKey) && e.altKey && !e.getModifierState?.('AltGraph') && (e.code === 'KeyM' || e.key.toLowerCase() === 'm') && !el.closest('input, textarea')) {
      const hid = el.closest<HTMLElement>('[data-happening]')?.dataset.happening;
      const sid = el.closest<HTMLElement>('[data-storyline]')?.dataset.storyline;
      const target = hid ? happeningNoteTarget(plot, hid) : sid ? storylineNoteTarget(sid) : null;
      if (target) {
        e.preventDefault();
        // Focus goes back where it was (the note dialog puts it back on what opened it).
        setNoteOn({ target, back: hid ? `[data-hap-open="${hid}"]` : `[data-row-menu="${sid}"]` });
        return;
      }
    }
    plotris.onViewKeyDown(e);
  };

  // ---- what is shown ----
  const emptyBoard = plot.columns.length === 0 && plot.storylines.length === 0;
  const keptGone = kept.filter((e) => !plot.happenings.has(e.id));
  const dialogHappening = dialog && 'id' in dialog ? plot.happenings.get(dialog.id) : undefined;
  const dialogWaiting = dialog?.type === 'place' ? plot.waiting.find((w) => w.id === dialog.id) : undefined;
  const closeDialog = (focus: string) => {
    setDialog(null);
    focusAfter(focus);
  };
  const overlayText = dragging ? nameOfDrag(dragging).replace(/^the (column|storyline) /, '').replace(/^“|”$/g, '') : '';

  return (
    <main className={menu ? 'view-pane storyline-board menu-open' : 'view-pane storyline-board'} ref={root} onKeyDown={onKeyDown}>
      <div className="plot-head">
        <h2>
          <ModuleName module="plot" nameProps={plotris.nameProps} />
        </h2>
        {!awaitingCarry && (
          <div className="plot-tools">
            <button type="button" className="btn-primary" data-add-column="" onClick={() => void addColumn()}>
              Add column
            </button>
            <button type="button" className="btn-primary" data-add-storyline="" onClick={() => void addStoryline()}>
              Add storyline
            </button>
          </div>
        )}
      </div>
      <p className="plot-hint">{BOARD_HINT}</p>
      <div className="sl-said">
        <p role="status" aria-label="Storyline board changes">
          {said?.text}
        </p>
        {said?.undo && (
          <button
            type="button"
            onClick={() => {
              const undo = said.undo!;
              setSaid((s) => (s ? { text: s.text, n: s.n } : s));
              void undo();
            }}
          >
            Undo
          </button>
        )}
      </div>
      {alert && (
        <p role="alert" className="plot-note-error">
          {alert}
        </p>
      )}
      {carryFailed && awaitingCarry && (
        <p role="alert" className="plot-note-error">
          Could not bring the old plot grid onto the board on this device. Reload the page to try again.
        </p>
      )}
      {loaded === 'failed' && (
        <p role="alert" className="plot-note-error">
          Could not read the storyline board on this device. Reload the page to try again.
        </p>
      )}
      {(plot.unreadable > 0 || plot.newer > 0) && (
        <p className="world-notice">
          {plot.newer > 0
            ? `${plural(plot.newer, 'part')} of this board ${plot.newer === 1 ? 'was' : 'were'} made by a newer version of Inkcomplete and ${plot.newer === 1 ? 'is' : 'are'} not shown. Update the app on this device to see ${plot.newer === 1 ? 'it' : 'them'}.`
            : ''}
          {plot.newer > 0 && plot.unreadable > 0 ? ' ' : ''}
          {plot.unreadable > 0 ? `${plural(plot.unreadable, 'part')} of this board could not be read and ${plot.unreadable === 1 ? 'is' : 'are'} not shown.` : ''}
        </p>
      )}
      {loaded === 'ready' && emptyBoard && !awaitingCarry && (
        <>
          <p className="dry-line">{EMPTY_DRY}</p>
          <p className="plot-empty">{EMPTY_DO}</p>
        </>
      )}
      {loaded === 'ready' && !emptyBoard && plot.columns.length === 0 && <p className="plot-empty">{NO_COLUMNS}</p>}
      {loaded === 'ready' && !emptyBoard && plot.storylines.length === 0 && <p className="plot-empty">{NO_STORYLINES}</p>}
      {!emptyBoard && (
        <DndContext
          sensors={sensors}
          collisionDetection={boardCollide}
          onDragStart={onDragStart}
          onDragEnd={onDragEnd}
          onDragCancel={() => setDragging(null)}
          accessibility={{
            announcements,
            screenReaderInstructions: {
              draggable: 'To pick it up, press space or enter. Use the arrow keys to move it, space or enter to drop it, and escape to cancel.',
            },
          }}
        >
          <div className="sl-scroll" ref={scroller}>
            <StorylineLines plot={plot} />
            <table className="sl-table">
              <caption className="sr-only">
                Storyline board. Each row is a storyline and each column is a part of the book. Each cell lists that storyline’s happenings there.
              </caption>
              <thead>
                <tr>
                  <th scope="col" className="sl-corner">
                    Storylines
                  </th>
                  <SortableContext items={plot.columns.map((c) => `col:${c.id}`)} strategy={horizontalListSortingStrategy}>
                    {plot.columns.map((c, i) => (
                      <ColumnHeader
                        key={c.id}
                        column={c}
                        position={i}
                        count={plot.columns.length}
                        menuOpen={menu === `col:${c.id}`}
                        renaming={renaming === `col:${c.id}`}
                        typedAhead={typedAhead?.key === `col:${c.id}` ? typedAhead.take : undefined}
                        onToggleMenu={() => setMenu((m) => (m === `col:${c.id}` ? null : `col:${c.id}`))}
                        onCloseMenu={() => {
                          setMenu(null);
                          focusNow(`[data-col-menu="${c.id}"]`);
                        }}
                        onDismissMenu={() => setMenu(null)}
                        onFinishRename={(text, focusMenu) => void finishColumnRename(c.id, text, focusMenu)}
                        onAction={(a) => {
                          setMenu(null);
                          if (a === 'rename') setRenaming(`col:${c.id}`);
                          else if (a === 'left' || a === 'right') void moveColumn(c.id, i + (a === 'left' ? -1 : 1), `[data-col-menu="${c.id}"]`);
                          else askRemoveColumn(c.id);
                        }}
                      />
                    ))}
                  </SortableContext>
                </tr>
              </thead>
              <tbody>
                <SortableContext items={plot.storylines.map((s) => `row:${s.id}`)} strategy={verticalListSortingStrategy}>
                  {plot.storylines.map((s, si) => (
                    <tr key={s.id}>
                      <StorylineHeader
                        storyline={s}
                        position={si}
                        count={plot.storylines.length}
                        notes={counts.get(`plotline:${s.id}`) ?? 0}
                        menuOpen={menu === `row:${s.id}`}
                        renaming={renaming === `row:${s.id}`}
                        typedAhead={typedAhead?.key === `row:${s.id}` ? typedAhead.take : undefined}
                        onToggleMenu={() => setMenu((m) => (m === `row:${s.id}` ? null : `row:${s.id}`))}
                        onCloseMenu={() => {
                          setMenu(null);
                          focusNow(`[data-row-menu="${s.id}"]`);
                        }}
                        onDismissMenu={() => setMenu(null)}
                        onFinishRename={(text, focusMenu) => void finishStorylineRename(s.id, text, focusMenu)}
                        onAction={(a) => onStorylineAction(s.id, a)}
                      />
                      {plot.columns.map((c) => {
                        const key = boardCellKey(s.id, c.id);
                        const ids = plot.cells.get(key) ?? [];
                        return (
                          <Cell
                            key={c.id}
                            storylineName={s.name}
                            columnName={c.name}
                            cellId={key}
                            ids={ids}
                            adding={adding === key}
                            onStartAdd={() => setAdding(key)}
                            onAdd={(title) => addHappening(s.id, c.id, title)}
                            onEndAdd={(focus) => {
                              setAdding((a) => (a === key ? null : a));
                              if (focus) focusAfter(`[data-add-in="${key}"]`);
                            }}
                          >
                            {ids.map((hid) => {
                              const h = plot.happenings.get(hid)!;
                              return (
                                <HappeningCard
                                  key={hid}
                                  projectId={projectId}
                                  happening={h}
                                  storylines={namesOf(h)}
                                  sceneName={sceneName(h.sceneId)}
                                  notes={counts.get(`happening:${hid}`) ?? 0}
                                  menuOpen={menu === `hap:${hid}`}
                                  editing={editing === hid}
                                  kept={keptEditFor(kept, projectId, hid)}
                                  canMerge={[...plot.happenings.values()].some((o) => o.columnId === h.columnId && o.id !== hid)}
                                  canLink={scenes.length > 0}
                                  onToggleMenu={(id) => setMenu((m) => (m === `hap:${id}` ? null : `hap:${id}`))}
                                  onCloseMenu={(id) => {
                                    setMenu(null);
                                    focusNow(`[data-hap-menu="${id}"]`);
                                  }}
                                  onDismissMenu={closeMenu}
                                  onAction={onHappeningAction}
                                  onSavedField={(id, field) => say(`Saved the ${field} of “${usePlot.getState().plot.happenings.get(id)?.title ?? ''}”.`)}
                                  onDoneEditing={(id, focus) => {
                                    setEditing((e) => (e === id ? null : e));
                                    if (focus) focusAfter(`[data-hap-open="${id}"]`);
                                  }}
                                />
                              );
                            })}
                          </Cell>
                        );
                      })}
                    </tr>
                  ))}
                </SortableContext>
              </tbody>
            </table>
          </div>
          <DragOverlay dropAnimation={null}>{dragging ? <div className="sl-drag-chip">{overlayText}</div> : null}</DragOverlay>
        </DndContext>
      )}
      {plot.waiting.length > 0 && (
        <section className="sl-waiting" aria-labelledby="sl-waiting-title">
          <h3 id="sl-waiting-title">Happenings waiting for a place</h3>
          <p>These happenings are not on the board because their column or storyline is not on this device. Put each one on the board, or remove it.</p>
          <ul>
            {plot.waiting.map((w) => (
              <WaitingItem
                key={w.id}
                w={w}
                canPlace={plot.columns.length > 0 && plot.storylines.length > 0}
                onPlace={() => setDialog({ type: 'place', id: w.id })}
                onRemove={() => void removeHappening(w.id, '[data-add-storyline]')}
              />
            ))}
          </ul>
        </section>
      )}
      {keptGone.length > 0 && (
        <section className="plot-orphan" aria-label="Words that could not be saved">
          {keptGone.map((e) => (
            <div key={e.id} className="plot-orphan-item">
              <textarea readOnly aria-label={`Not saved: ${e.label}`} value={[e.title, e.text].filter((x) => x !== undefined).join('\n\n')} rows={4} />
              <p className="plot-note-error">{`The happening “${e.label}” is no longer on the board, so these words could not be saved.`}</p>
              <p className="plot-note-hint">Select the text and copy it if you want to keep it.</p>
              <button type="button" onClick={() => dropEdit(e)}>
                Discard these words
              </button>
            </div>
          ))}
        </section>
      )}
      {oldNotes.length > 0 && (
        <section className="plot-orphan" aria-label="Plot grid notes that were not saved">
          {oldNotes.map((n) => (
            <div key={`${n.sceneId}:${n.plotLineId}`} className="plot-orphan-item">
              <textarea readOnly aria-label={n.label} value={n.text} rows={Math.min(12, n.text.split('\n').length + 1)} />
              <p className="plot-note-error">This note was typed on the old plot grid and could not be saved.</p>
              <p className="plot-note-hint">Select the text and copy it if you want to keep it.</p>
              <button type="button" onClick={() => setDialog({ type: 'discard-note', note: n })}>
                Discard this note
              </button>
            </div>
          ))}
        </section>
      )}

      {dialog?.type === 'remove-column' && (
        <ConfirmDialog
          text={`Remove the column “${columnName(dialog.id)}”?`}
          note={(() => {
            const r = columnRemoval(plot, dialog.id);
            return columnRemovalNote(r.happenings, r.to ? columnName(r.to) : '');
          })()}
          confirmLabel="Remove column"
          onConfirm={() => void removeColumn(dialog.id)}
          onCancel={() => closeDialog(`[data-col-menu="${dialog.id}"]`)}
        />
      )}
      {dialog?.type === 'remove-storyline' && (
        <ConfirmDialog
          text={`Remove the storyline “${storylineName(dialog.id)}”?`}
          note={(() => {
            const r = storylineRemoval(plot, dialog.id);
            return storylineRemovalNote(r.goWith, r.stay);
          })()}
          confirmLabel="Remove storyline"
          onConfirm={() => void removeStoryline(dialog.id)}
          onCancel={() => closeDialog(`[data-row-menu="${dialog.id}"]`)}
        />
      )}
      {dialog?.type === 'discard-note' && (
        <ConfirmDialog
          text="Discard this note? It cannot be brought back."
          confirmLabel="Discard note"
          onConfirm={() => {
            dropNote(dialog.note);
            closeDialog('[data-add-column]');
          }}
          onCancel={() => setDialog(null)}
        />
      )}
      {dialog?.type === 'move' && dialogHappening && (
        <MoveDialog
          plot={plot}
          happening={dialogHappening}
          heading={`Move “${dialogHappening.title}”`}
          onClose={() => closeDialog(`[data-hap-menu="${dialog.id}"]`)}
          onMove={(to) => {
            setDialog(null);
            void moveHappening(dialog.id, to, `[data-hap-menu="${dialog.id}"]`);
          }}
        />
      )}
      {dialog?.type === 'place' && dialogWaiting && (
        <MoveDialog
          plot={plot}
          happening={{ id: dialogWaiting.id, title: dialogWaiting.title, columnId: dialogWaiting.columnId, home: dialogWaiting.storylines[0] ?? '' }}
          heading={`Put “${dialogWaiting.title}” on the board`}
          onClose={() => closeDialog(`[data-waiting-place="${dialog.id}"]`)}
          onMove={(to) => {
            setDialog(null);
            void moveHappening(dialog.id, to, `[data-hap-menu="${dialog.id}"]`);
          }}
        />
      )}
      {dialog?.type === 'storylines' && dialogHappening && (
        <StorylinesDialog
          plot={plot}
          happening={dialogHappening}
          onClose={() => closeDialog(`[data-hap-menu="${dialog.id}"]`)}
          onSave={(ids) => {
            setDialog(null);
            focusAfter(`[data-hap-menu="${dialog.id}"]`);
            void run(
              (st, p) => st.setHappeningStorylines(p, dialog.id, ids),
              () => `“${dialogHappening.title}” is on ${namesList(ids.map(storylineName))}.`,
            );
          }}
        />
      )}
      {dialog?.type === 'merge' && dialogHappening && (
        <MergeDialog
          plot={plot}
          happening={dialogHappening}
          onClose={() => closeDialog(`[data-hap-menu="${dialog.id}"]`)}
          onMerge={(other) => {
            setDialog(null);
            const otherTitle = plot.happenings.get(other)?.title ?? '';
            focusAfter(`[data-hap-menu="${dialog.id}"]`);
            void run((st, p) => st.mergeHappenings(p, dialog.id, other), () => `Merged “${otherTitle}” into “${dialogHappening.title}”.`);
          }}
        />
      )}
      {dialog?.type === 'start' && dialogHappening && (
        <StartStorylineDialog
          happening={dialogHappening}
          onClose={() => closeDialog(`[data-hap-menu="${dialog.id}"]`)}
          onStart={(name) => {
            setDialog(null);
            focusAfter(`[data-hap-menu="${dialog.id}"]`);
            void run(
              (st, p) => st.startStorylineHere(p, dialog.id, name),
              (sid) => `Started the storyline “${usePlot.getState().plot.storylines.find((s) => s.id === sid)?.name ?? ''}” at “${dialogHappening.title}”.`,
            );
          }}
        />
      )}
      {dialog?.type === 'link' && dialogHappening && (
        <LinkSceneDialog
          title={dialogHappening.title}
          scenes={scenes}
          current={dialogHappening.sceneId}
          onClose={() => closeDialog(`[data-hap-menu="${dialog.id}"]`)}
          onLink={(sceneId) => {
            setDialog(null);
            focusAfter(`[data-hap-menu="${dialog.id}"]`);
            const named = scenes.find((s) => s.id === sceneId)?.name ?? '';
            if (dialogHappening.sceneId === sceneId) say(`“${dialogHappening.title}” is already linked to the scene ${named}.`);
            else void run((st, p) => st.linkHappeningScene(p, dialog.id, sceneId), () => `Linked “${dialogHappening.title}” to the scene ${named}.`);
          }}
        />
      )}
      {noteOn && (
        <NoteDialogOn
          target={noteOn.target}
          onClose={() => {
            focusAfter(noteOn.back);
            setNoteOn(null);
          }}
        />
      )}
      {plotris.dialog}
    </main>
  );
}

/** A happening that cannot be drawn: what it holds, what of its place is missing, and what can be done. */
function WaitingItem({ w, canPlace, onPlace, onRemove }: { w: PlotWaiting; canPlace: boolean; onPlace(): void; onRemove(): void }) {
  const missing =
    w.columnMissing && w.storylinesMissing.length > 0
      ? 'Its column and storyline are not on this device.'
      : w.columnMissing
        ? 'Its column is not on this device.'
        : w.storylinesMissing.length > 1
          ? 'Its storylines are not on this device.'
          : 'Its storyline is not on this device.';
  return (
    <li className="sl-waiting-item">
      <p className="sl-waiting-title">{w.title}</p>
      {w.text && <p className="sl-card-text">{w.text}</p>}
      <p className="plot-note-hint">{missing}</p>
      <div className="sl-waiting-actions">
        <button type="button" data-waiting-place={w.id} disabled={!canPlace} onClick={onPlace}>
          {`Put “${w.title}” on the board…`}
        </button>
        <button type="button" onClick={onRemove}>
          {`Remove “${w.title}”`}
        </button>
      </div>
    </li>
  );
}
