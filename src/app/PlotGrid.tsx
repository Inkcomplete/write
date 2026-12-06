import { useEffect, useMemo, useRef, useState } from 'react';
import ConfirmDialog from './ConfirmDialog';
import GapNotes from './GapNotes';
import PlotCell, { CellEditor, LINE_GONE, SCENE_GONE, storedNote } from './PlotCell';
import type { CellDraft } from './PlotCell';
import { bookHref } from './router';
import { plural } from './format';
import { useProject } from './useProject';
import { BEAT_TEMPLATES, beatTemplateOf } from '../project/beats';
import { cellKey, splitCellKey } from '../project/manifest';
import { gapCellKeys, gapStarts, plotGaps, plotRows } from '../project/plotGrid';
import { UNTITLED_SCENE } from '../project/corkboard';
import type { Manifest, PlotLine } from '../project/types';
import type { SceneIndexEntry } from '../store/projectStore';

const BEAT_NONE = '—';

/** A scene's name in labels: untitled scenes are told apart by number, as on the corkboard. */
const nameOf = (title: string, number: string) => (title === UNTITLED_SCENE ? `${UNTITLED_SCENE} ${number}` : title);

function LineHeader({
  line,
  position,
  count,
  menuOpen,
  renaming,
  onToggleMenu,
  onCloseMenu,
  onDismissMenu,
  onStartRename,
  onFinishRename,
  onMove,
  onDelete,
}: {
  line: PlotLine;
  position: number;
  count: number;
  menuOpen: boolean;
  renaming: boolean;
  onToggleMenu(): void;
  /** Closes the menu and puts focus back on its button. */
  onCloseMenu(): void;
  onDismissMenu(): void;
  onStartRename(): void;
  onFinishRename(text: string | null, focusMenu: boolean): void;
  onMove(by: -1 | 1): void;
  onDelete(): void;
}) {
  const menu = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(line.title);
  const done = useRef(false);
  useEffect(() => {
    if (menuOpen) menu.current?.querySelector<HTMLElement>('button:not(:disabled)')?.focus();
  }, [menuOpen]);
  useEffect(() => {
    if (!renaming) return;
    done.current = false;
    setName(line.title);
    input.current?.focus();
    input.current?.select();
    // Only when the rename starts.
  }, [renaming]);
  const stepMenu = (e: React.KeyboardEvent) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    const items = Array.from(menu.current?.querySelectorAll<HTMLElement>('button:not(:disabled)') ?? []);
    const at = items.indexOf(document.activeElement as HTMLElement);
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : at + (e.key === 'ArrowDown' ? 1 : -1);
    items[(next + items.length) % items.length]?.focus();
  };
  const finish = (text: string | null, focusMenu: boolean) => {
    if (done.current) return;
    done.current = true;
    onFinishRename(text, focusMenu);
  };
  return (
    <th
      scope="col"
      className="plot-line-head"
      data-menu-root={line.id}
      onBlur={(e) => {
        if (menuOpen && !e.currentTarget.contains(e.relatedTarget as Node | null)) onDismissMenu();
      }}
      onKeyDown={(e) => {
        if (menuOpen && e.key === 'Escape') {
          e.stopPropagation();
          onCloseMenu();
        }
      }}
    >
      <div className="plot-line-top">
        {renaming ? (
          <input
            ref={input}
            aria-label="Plot line name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                finish(name, true);
              } else if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                finish(null, true);
              }
            }}
            onBlur={() => finish(name, false)}
          />
        ) : (
          <span className="plot-line-title">{line.title}</span>
        )}
        <button
          type="button"
          className="plot-line-menu"
          data-line-menu={line.id}
          aria-label={`Options for plot line “${line.title}”`}
          aria-expanded={menuOpen}
          aria-controls={menuOpen ? `plot-menu-${line.id}` : undefined}
          onClick={onToggleMenu}
        >
          <span aria-hidden="true">⋯</span>
        </button>
      </div>
      {menuOpen && (
        <div
          className="plot-menu"
          id={`plot-menu-${line.id}`}
          role="group"
          aria-label={`Plot line “${line.title}”`}
          ref={menu}
          onKeyDown={stepMenu}
          onMouseDown={(e) => e.preventDefault()}
        >
          <button type="button" onClick={onStartRename}>
            Rename
          </button>
          <button type="button" disabled={position === 0} onClick={() => onMove(-1)}>
            Move left
          </button>
          <button type="button" disabled={position === count - 1} onClick={() => onMove(1)}>
            Move right
          </button>
          <button type="button" onClick={onDelete}>
            Delete plot line
          </button>
        </div>
      )}
    </th>
  );
}

export default function PlotGrid({
  projectId,
  manifest,
  index,
}: {
  projectId: string;
  manifest: Manifest;
  index: SceneIndexEntry[];
}) {
  const actions = useProject.getState;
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
  const [announcement, setAnnouncement] = useState('');
  const [notice, setNotice] = useState('');
  const root = useRef<HTMLElement>(null);
  const table = useRef<HTMLTableElement>(null);
  const draft = useRef<CellDraft | null>(null);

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

  // Close an open menu on a click outside it.
  useEffect(() => {
    if (!menu) return;
    const onDown = (e: PointerEvent) => {
      if (!(e.target as Element).closest(`[data-menu-root="${menu}"]`)) setMenu(null);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [menu]);

  // A note being typed is saved when the page is hidden or closed, and when this view is left.
  useEffect(() => {
    const flush = () => {
      const d = draft.current;
      if (!d || useProject.getState().manifest?.id !== projectId) return;
      if (d.text.trim() !== storedNote(d.sceneId, d.plotLineId)) void useProject.getState().setCell(d.sceneId, d.plotLineId, d.text);
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onVisibility);
      flush();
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
    if (title && title !== line.title) {
      await actions().renamePlotLine(line.id, title);
      setAnnouncement(`Renamed the plot line to “${title}”.`);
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
    setAnnouncement(`Deleted the plot line “${line.title}”.`);
  };

  const askDelete = (line: PlotLine) => {
    setMenu(null);
    const notes = noteCount(line.id);
    if (notes === 0) void deleteLine(line);
    else setConfirming({ id: line.id, title: line.title, notes });
  };

  const chooseBeat = async (sceneId: string, value: string) => {
    setNotice('');
    if (!(await actions().setBeat(sceneId, value || null))) setNotice('Could not save that beat. The scene may have been removed.');
  };

  // Arrow keys, Home and End move between the notes when none is being edited.
  const onTableKeyDown = (e: React.KeyboardEvent) => {
    const el = e.target as HTMLElement;
    if (!el.matches('button[data-cell]') || e.altKey || e.ctrlKey || e.metaKey) return;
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

  const cursorHere =
    cursor && rows.some((r) => r.sceneId === cursor.sceneId) && lines.some((p) => p.id === cursor.plotLineId) ? cursor : null;
  const tabStop = (sceneId: string, plotLineId: string, first: boolean): 0 | -1 =>
    cursorHere ? (cursorHere.sceneId === sceneId && cursorHere.plotLineId === plotLineId ? 0 : -1) : first ? 0 : -1;

  // A note being typed whose column or row has gone: kept in a box of its own, never dropped.
  const line = (id: string) => lines.find((p) => p.id === id);
  const orphan =
    editing && (!line(editing.plotLineId) || !rows.some((r) => r.sceneId === editing.sceneId)) ? editing : null;
  const sceneTitleOf = (id: string) => {
    const e = index.find((x) => x.id === id);
    return e?.title || UNTITLED_SCENE;
  };

  const closeEditor = (sceneId: string, plotLineId: string) => (focusCell: boolean) => {
    setEditing(null);
    if (focusCell) focusAfter(`button[data-cell][data-scene="${sceneId}"][data-line="${plotLineId}"]`);
  };

  const showTable = lines.length > 0 || rows.length > 0;
  return (
    <main className={menu ? 'view-pane plot-grid menu-open' : 'view-pane plot-grid'} ref={root}>
      <div className="plot-head">
        <h2>Plot grid</h2>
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
                  <LineHeader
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
                        {r.title}
                        {name !== r.title && <span className="sr-only">, scene {r.number}</span>}
                      </a>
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
                      return (
                        <td key={p.id} className={quiet.has(key) ? 'plot-cell plot-gap' : 'plot-cell'}>
                          {gapLength !== undefined && <span className="sr-only">Quiet stretch, {plural(gapLength, 'scene')}</span>}
                          {here ? (
                            <CellEditor
                              sceneId={r.sceneId}
                              plotLineId={p.id}
                              label={label}
                              initial={r.cells[p.id] ?? ''}
                              draft={draft}
                              onClose={closeEditor(r.sceneId, p.id)}
                            />
                          ) : (
                            <PlotCell
                              label={label}
                              text={r.cells[p.id] ?? ''}
                              row={ri}
                              col={ci}
                              scene={r.sceneId}
                              line={p.id}
                              tabIndex={tabStop(r.sceneId, p.id, ri === 0 && ci === 0)}
                              onStart={() => {
                                setCursor({ sceneId: r.sceneId, plotLineId: p.id });
                                setEditing({ sceneId: r.sceneId, plotLineId: p.id });
                              }}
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
      {orphan && (
        <section className="plot-orphan" aria-label="A note that could not be saved">
          <CellEditor
            key="orphan"
            sceneId={orphan.sceneId}
            plotLineId={orphan.plotLineId}
            label={`${line(orphan.plotLineId)?.title ?? 'Removed plot line'}, ${sceneTitleOf(orphan.sceneId)}`}
            initial=""
            draft={draft}
            reason={line(orphan.plotLineId) ? SCENE_GONE : LINE_GONE}
            onClose={() => setEditing(null)}
          />
          <button
            type="button"
            onClick={() => {
              draft.current = null;
              setEditing(null);
            }}
          >
            Discard this note
          </button>
        </section>
      )}
      {confirming && (
        <ConfirmDialog
          text={`Delete the plot line “${confirming.title}” and its ${confirming.notes} ${confirming.notes === 1 ? 'note' : 'notes'}?`}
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
    </main>
  );
}
