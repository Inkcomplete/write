import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ModuleName from './ModuleName';
import ConfirmDialog from './ConfirmDialog';
import GapNotes from './GapNotes';
import KeptNotes from './KeptNotes';
import PlotCell, { CellEditor, storedNote, textToSave, untouched } from './PlotCell';
import type { CellDraft } from './PlotCell';
import PlotLineHeader from './PlotLineHeader';
import { dropNote, keptNoteFor, saveNote, useKeptNotes } from './keptNotes';
import type { KeptNote } from './keptNotes';
import { useDismissOutside } from './useMenu';
import { bookHref, navigate, notesHref, targetParam, useRoute } from './router';
import { NoteDialogOn } from './NoteDialog';
import { useNoteCounts } from './noteCounts';
import type { NoteTarget } from '../notes/types';
import { plural } from './format';
import { useProject } from './useProject';
import { BEAT_TEMPLATES, beatTemplateOf } from '../project/beats';
import BeatsHelp from './BeatsHelp';
import { usePlotrisGame } from './usePlotrisGame';
import { cellKey, splitCellKey } from '../project/manifest';
import { gapCellKeys, gapStarts, plotGaps, plotRows } from '../project/plotGrid';
import { UNTITLED_SCENE } from '../project/corkboard';
import type { Label, Manifest, PlotLine } from '../project/types';
import { CompleteMark, LabelPills } from './LabelPills';
import type { SceneIndexEntry } from '../store/projectStore';

const BEAT_NONE = '—';

/** A scene's name in labels: untitled scenes are told apart by number, as on the corkboard. */
const nameOf = (title: string, number: string) => (title === UNTITLED_SCENE ? `${UNTITLED_SCENE} ${number}` : title);

export default function PlotGrid({
  projectId,
  manifest,
  index,
  labels = [],
}: {
  projectId: string;
  manifest: Manifest;
  index: SceneIndexEntry[];
  /** The book's labels, as shown. */
  labels?: readonly Label[];
}) {
  const actions = useProject.getState;
  const closeMenu = useCallback(() => setMenu(null), []);
  const editingRef = useRef<{ sceneId: string; plotLineId: string } | null>(null);
  const lines = manifest.plotLines;
  const rows = useMemo(() => plotRows(manifest, index), [manifest, index]);
  const gaps = useMemo(() => plotGaps(rows, lines), [rows, lines]);
  const quiet = useMemo(() => gapCellKeys(rows, gaps), [rows, gaps]);
  const starts = useMemo(() => gapStarts(gaps), [rows, gaps]);
  const template = beatTemplateOf(manifest.beatTemplate);

  const [editing, setEditing] = useState<{ sceneId: string; plotLineId: string } | null>(null);
  const [cursor, setCursor] = useState<{ sceneId: string; plotLineId: string } | null>(null);
  const [menu, setMenu] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<{ id: string; title: string; notes: number } | null>(null);
  const [discarding, setDiscarding] = useState<KeptNote | null>(null);
  const keptAll = useKeptNotes((st) => st.notes);
  const kept = useMemo(() => keptAll.filter((n) => n.projectId === projectId), [keptAll, projectId]);
  const [announcement, setAnnouncement] = useState('');
  const [notice, setNotice] = useState('');
  const root = useRef<HTMLElement>(null);
  const table = useRef<HTMLTableElement>(null);
  const draft = useRef<CellDraft | null>(null);
  // The hidden game (the Plotris easter egg): opened from the heading's “Plotris” or by typing it.
  const plotris = usePlotrisGame(projectId, root);
  // Post-it notes on cells and plot lines (Task 9); the cell's own text above is a different thing.
  const counts = useNoteCounts(projectId);
  const countOf = (t: NoteTarget) => counts.get(targetParam(t)) ?? 0;
  const [noteOn, setNoteOn] = useState<{ target: NoteTarget; back: string } | null>(null);
  const cellSelector = (sceneId: string, plotLineId: string) => `button[data-cell][data-scene="${sceneId}"][data-line="${plotLineId}"]`;

  // Focus to restore once the grid has redrawn.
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

  useDismissOutside(menu, closeMenu);

  // A note being typed is saved when the page is hidden or closed. (Leaving this view saves it from
  // the field itself, as it unmounts.) A save that fails is kept, never dropped.
  useEffect(() => {
    const flush = () => {
      const d = draft.current;
      if (!d || d.projectId !== projectId || useProject.getState().manifest?.id !== projectId) return;
      if (!untouched(d) && d.text.trim() !== storedNote(d.sceneId, d.plotLineId)) void saveNote(projectId, d.sceneId, d.plotLineId, textToSave(d), d.label, d.base);
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [projectId]);

  const focusAfter = (selector: string) => {
    pendingFocus.current = selector;
  };

  const addLine = async () => {
    setNotice('');
    const id = await actions().addPlotLine();
    if (!id) return;
    setMenu(null);
    setRenaming(id);
    const title = useProject.getState().manifest?.plotLines.find((p) => p.id === id)?.title ?? '';
    setAnnouncement(`Added the plot line “${title}”.`);
  };

  const finishRename = async (line: PlotLine, text: string | null, focusMenu: boolean) => {
    const title = text?.trim() ?? '';
    if (text !== null && !title) {
      setAnnouncement(`A plot line needs a name. It is still “${line.title}”.`);
    } else if (title && title !== line.title) {
      await actions().renamePlotLine(line.id, title);
      // Only said when the book now holds the new name.
      if (useProject.getState().manifest?.plotLines.find((p) => p.id === line.id)?.title === title) {
        setAnnouncement(`Renamed the plot line to “${title}”.`);
      }
    }
    setRenaming(null);
    if (focusMenu) focusAfter(`[data-line-menu="${line.id}"]`);
  };

  const moveLine = async (line: PlotLine, by: -1 | 1) => {
    const at = lines.findIndex((p) => p.id === line.id);
    setMenu(null);
    focusAfter(`[data-line-menu="${line.id}"]`);
    await actions().movePlotLine(line.id, at + by);
    const now = useProject.getState().manifest?.plotLines ?? [];
    const place = now.findIndex((p) => p.id === line.id);
    if (place >= 0) setAnnouncement(`Moved the plot line “${line.title}” to position ${place + 1} of ${now.length}.`);
    else pendingFocus.current = null;
  };

  const noteCount = (id: string) => Object.keys(manifest.cells).filter((k) => splitCellKey(k)?.plotLineId === id).length;

  const deleteLine = async (line: PlotLine) => {
    setConfirming(null);
    setMenu(null);
    focusAfter('[data-add-line]');
    await actions().removePlotLine(line.id);
    if (!useProject.getState().manifest?.plotLines.some((p) => p.id === line.id)) setAnnouncement(`Deleted the plot line “${line.title}”.`);
  };

  const askDelete = (line: PlotLine) => {
    setMenu(null);
    setConfirming({ id: line.id, title: line.title, notes: noteCount(line.id) });
  };

  const chooseBeat = async (sceneId: string, value: string) => {
    setNotice('');
    if (!(await actions().setBeat(sceneId, value || null))) setNotice('Could not save that beat. The scene may have been removed.');
  };

  // Arrow keys, Home and End move between the notes when none is being edited.
  const onTableKeyDown = (e: React.KeyboardEvent) => {
    const el = e.target as HTMLElement;
    if (!el.matches('button[data-cell]')) return;
    // Ctrl+Alt+M (Cmd+Alt+M on a Mac), as in the editor: a post-it note on the focused cell. Never with AltGr, which types (final review M5).
    if ((e.ctrlKey || e.metaKey) && e.altKey && !e.getModifierState?.('AltGraph') && (e.code === 'KeyM' || e.key.toLowerCase() === 'm')) {
      e.preventDefault();
      const sceneId = el.dataset.scene!;
      const plotLineId = el.dataset.line!;
      setNoteOn({ target: { kind: 'cell', scene: sceneId, line: plotLineId }, back: cellSelector(sceneId, plotLineId) });
      return;
    }
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    let r = Number(el.dataset.row);
    let c = Number(el.dataset.col);
    if (e.key === 'ArrowRight') c++;
    else if (e.key === 'ArrowLeft') c--;
    else if (e.key === 'ArrowDown') r++;
    else if (e.key === 'ArrowUp') r--;
    else if (e.key === 'Home') c = 0;
    else if (e.key === 'End') c = lines.length - 1;
    else return;
    e.preventDefault();
    table.current?.querySelector<HTMLElement>(`button[data-cell][data-row="${r}"][data-col="${c}"]`)?.focus();
  };

  // `?cell=<scene>:<line>` and `?line=<id>` (a note's Go to): focus that cell, or that plot line's menu button, once.
  const route = useRoute();
  const wantCell = route.name === 'book' ? route.query.get('cell') : null;
  const wantLine = route.name === 'book' ? route.query.get('line') : null;
  const focusedFor = useRef<string | null>(null);
  useEffect(() => {
    const want = wantCell ? `cell:${wantCell}` : wantLine ? `line:${wantLine}` : null;
    if (!want || focusedFor.current === want) return;
    let el: HTMLElement | null | undefined = null;
    if (wantCell) {
      const at = wantCell.indexOf(':');
      if (at > 0) el = table.current?.querySelector<HTMLElement>(cellSelector(wantCell.slice(0, at), wantCell.slice(at + 1)));
    } else if (wantLine) el = root.current?.querySelector<HTMLElement>(`[data-line-menu="${wantLine}"]`);
    if (!el) return;
    focusedFor.current = want;
    el.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    el.focus();
    // Again only when the address or the grid's rows and lines change, not on every render (ruling 9).
  }, [wantCell, wantLine, rows, lines]);

  const cursorHere =
    cursor && rows.some((r) => r.sceneId === cursor.sceneId) && lines.some((p) => p.id === cursor.plotLineId) ? cursor : null;
  const tabStop = (sceneId: string, plotLineId: string, first: boolean): 0 | -1 =>
    cursorHere ? (cursorHere.sceneId === sceneId && cursorHere.plotLineId === plotLineId ? 0 : -1) : first ? 0 : -1;

  const line = (id: string) => lines.find((p) => p.id === id);
  const rowIds = useMemo(() => new Set(rows.map((r) => r.sceneId)), [rows]);
  // A kept note with no cell to sit in (its plot line or scene is gone) goes in a box under the table.
  const gone = kept.filter((n) => !line(n.plotLineId) || !rowIds.has(n.sceneId));
  editingRef.current = editing;

  const startEdit = useCallback((sceneId: string, plotLineId: string) => {
    setCursor({ sceneId, plotLineId });
    setEditing({ sceneId, plotLineId });
  }, []);

  // Only the editor of this cell closes: a late save of another cell must not close the one now open.
  const closeEditor = (sceneId: string, plotLineId: string) => (focusCell: boolean) => {
    const cur = editingRef.current;
    const mine = !!cur && cur.sceneId === sceneId && cur.plotLineId === plotLineId;
    if (mine) setEditing(null);
    if (mine && focusCell) focusAfter(`button[data-cell][data-scene="${sceneId}"][data-line="${plotLineId}"]`);
  };

  const showTable = lines.length > 0 || rows.length > 0;
  return (
    <main className={menu ? 'view-pane plot-grid menu-open' : 'view-pane plot-grid'} ref={root} onKeyDown={plotris.onViewKeyDown}>
      <div className="plot-head">
        <h2>
          <ModuleName module="plot" nameProps={plotris.nameProps} />
        </h2>
        <div className="plot-tools">
          <label className="plot-template">
            <span>Beat template</span>
            <select
              value={template?.id ?? ''}
              onChange={(e) => void actions().setBeatTemplate((e.target.value || null) as (typeof BEAT_TEMPLATES)[number]['id'] | null)}
            >
              <option value="">None</option>
              {BEAT_TEMPLATES.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.title}
                </option>
              ))}
            </select>
          </label>
          <BeatsHelp chosen={template?.id ?? null} />
          <button type="button" className="btn-primary" data-add-line="" onClick={() => void addLine()}>
            Add plot line
          </button>
        </div>
      </div>
      <p className="plot-hint">Rows are scenes. Columns are plot lines. Empty cells show where a thread goes quiet.</p>
      <p role="status" aria-label="Plot grid changes" className="sr-only">
        {announcement}
      </p>
      {notice && (
        <p role="alert" className="plot-note-error">
          {notice}
        </p>
      )}
      {(rows.length === 0 || lines.length === 0) && (
        <p className="dry-line">Nothing to fit together yet. No plot holes either.</p>
      )}
      {rows.length === 0 && <p className="plot-empty">No scenes yet.</p>}
      {lines.length === 0 && (
        <p className="plot-empty">
          No plot lines yet. Add one for each thread you want to follow, such as a debt, a romance or a secret.
        </p>
      )}
      {showTable && (
        <div className="plot-scroll">
          <table className="plot-table" ref={table} onKeyDown={onTableKeyDown} onFocus={(e) => {
            const t = e.target as HTMLElement;
            if (t.matches('button[data-cell]')) setCursor({ sceneId: t.dataset.scene!, plotLineId: t.dataset.line! });
          }}>
            <caption className="sr-only">
              Plot grid. Each row is a scene and each column is a plot line. Press Enter on a note to edit it. Enter saves,
              Shift+Enter adds a line, and Escape cancels. Use the arrow keys to move between notes.
            </caption>
            <thead>
              <tr>
                <th scope="col" className="plot-scene-head">
                  Scene
                </th>
                {template && (
                  <th scope="col" className="plot-beat-head">
                    Beat
                  </th>
                )}
                {lines.map((p, i) => (
                  <PlotLineHeader
                    key={p.id}
                    line={p}
                    position={i}
                    count={lines.length}
                    menuOpen={menu === p.id}
                    renaming={renaming === p.id}
                    onToggleMenu={() => setMenu((m) => (m === p.id ? null : p.id))}
                    onCloseMenu={() => {
                      setMenu(null);
                      root.current?.querySelector<HTMLElement>(`[data-line-menu="${p.id}"]`)?.focus();
                    }}
                    onDismissMenu={() => setMenu(null)}
                    onStartRename={() => {
                      setMenu(null);
                      setRenaming(p.id);
                    }}
                    onFinishRename={(text, focusMenu) => void finishRename(p, text, focusMenu)}
                    onMove={(by) => void moveLine(p, by)}
                    onDelete={() => askDelete(p)}
                    notes={countOf({ kind: 'plotline', id: p.id })}
                    onAddNote={() => {
                      const back = `[data-line-menu="${p.id}"]`;
                      root.current?.querySelector<HTMLElement>(back)?.focus();
                      setMenu(null);
                      setNoteOn({ target: { kind: 'plotline', id: p.id }, back });
                    }}
                    onSeeNotes={() => {
                      setMenu(null);
                      navigate(notesHref(projectId, { target: targetParam({ kind: 'plotline', id: p.id }) }));
                    }}
                  />
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, ri) => {
                const name = nameOf(r.title, r.number);
                return (
                  <tr key={r.sceneId}>
                    <th scope="row" className="plot-scene">
                      <span className="plot-num">{r.number}</span>{' '}
                      <a href={bookHref(projectId, r.sceneId)}>
                        <CompleteMark done={r.done} />
                        {r.title}
                        {name !== r.title && <span className="sr-only">, scene {r.number}</span>}
                      </a>
                      <LabelPills ids={r.labels} labels={labels} />
                    </th>
                    {template && (
                      <td className="plot-beat">
                        <select
                          aria-label={`Beat for ${name}`}
                          value={template.beats.some((b) => b.id === r.beatId) ? r.beatId! : ''}
                          onChange={(e) => void chooseBeat(r.sceneId, e.target.value)}
                        >
                          <option value="">{BEAT_NONE}</option>
                          {template.beats.map((b) => (
                            <option key={b.id} value={b.id}>
                              {b.title}
                            </option>
                          ))}
                        </select>
                      </td>
                    )}
                    {lines.map((p, ci) => {
                      const label = `${p.title}, ${name}`;
                      const here = editing?.sceneId === r.sceneId && editing.plotLineId === p.id;
                      const key = cellKey(r.sceneId, p.id);
                      const gapLength = starts.get(key);
                      const quietWords = gapLength === undefined ? undefined : `Quiet stretch, ${plural(gapLength, 'scene')}`;
                      const keptHere = keptNoteFor(kept, projectId, r.sceneId, p.id);
                      const cellTarget: NoteTarget = { kind: 'cell', scene: r.sceneId, line: p.id };
                      const cellNotes = countOf(cellTarget);
                      return (
                        <td key={p.id} className={quiet.has(key) ? 'plot-cell plot-gap' : 'plot-cell'}>
                          {here || keptHere ? (
                            <>
                              {quietWords && <span className="sr-only">{quietWords}</span>}
                              <CellEditor
                                projectId={projectId}
                                sceneId={r.sceneId}
                                plotLineId={p.id}
                                label={label}
                                initial={keptHere?.text ?? r.cells[p.id] ?? ''}
                                unsaved={keptHere?.result}
                                keptBase={keptHere?.base}
                                focus={here}
                                draft={draft}
                                onDiscard={keptHere ? () => setDiscarding(keptHere) : undefined}
                                onClose={closeEditor(r.sceneId, p.id)}
                                notes={cellNotes}
                                onAddNote={() => setNoteOn({ target: cellTarget, back: cellSelector(r.sceneId, p.id) })}
                                onSeeNotes={() => navigate(notesHref(projectId, { target: targetParam(cellTarget) }))}
                              />
                            </>
                          ) : (
                            <PlotCell
                              label={label}
                              text={r.cells[p.id] ?? ''}
                              row={ri}
                              col={ci}
                              scene={r.sceneId}
                              line={p.id}
                              tabIndex={tabStop(r.sceneId, p.id, ri === 0 && ci === 0)}
                              quiet={quietWords}
                              notes={cellNotes}
                              onStart={startEdit}
                            />
                          )}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <GapNotes projectId={projectId} rows={rows} gaps={gaps} />
      <KeptNotes
        notes={gone}
        lineGone={(n) => !line(n.plotLineId)}
        onDiscard={setDiscarding}
      />
      {confirming && (
        <ConfirmDialog
          text={
            confirming.notes === 0
              ? `Delete the plot line “${confirming.title}”?`
              : `Delete the plot line “${confirming.title}” and its ${plural(confirming.notes, 'note')}?`
          }
          confirmLabel="Delete plot line"
          onConfirm={() => {
            const l = line(confirming.id);
            if (l) void deleteLine(l);
            else setConfirming(null);
          }}
          onCancel={() => {
            focusAfter(`[data-line-menu="${confirming.id}"]`);
            setConfirming(null);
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
      {discarding && (
        <ConfirmDialog
          text="Discard this note? It cannot be brought back."
          confirmLabel="Discard note"
          onConfirm={() => {
            dropNote(discarding);
            setDiscarding(null);
            focusAfter('[data-add-line]');
          }}
          onCancel={() => setDiscarding(null)}
        />
      )}
      {plotris.dialog}
    </main>
  );
}
