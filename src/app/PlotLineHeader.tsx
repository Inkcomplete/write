import { useEffect, useRef, useState } from 'react';
import { useMenu } from './useMenu';
import { PostItCount } from './PostItCount';
import type { PlotLine } from '../project/types';

/** A plot line's column header: its name (renamed in place) and the menu of what can be done to it. */
export default function PlotLineHeader({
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
  notes = 0,
  onAddNote,
  onSeeNotes,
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
  /** The open post-it notes on the plot line (Task 9). */
  notes?: number;
  onAddNote?: () => void;
  onSeeNotes?: () => void;
}) {
  const { rootProps, menuProps } = useMenu({ open: menuOpen, onClose: onCloseMenu, onDismiss: onDismissMenu });
  const input = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(line.title);
  const done = useRef(false);
  useEffect(() => {
    if (!renaming) return;
    done.current = false;
    setName(line.title);
    input.current?.focus();
    input.current?.select();
    // Only when the rename starts.
  }, [renaming]);
  const finish = (text: string | null, focusMenu: boolean) => {
    if (done.current) return;
    done.current = true;
    onFinishRename(text, focusMenu);
  };
  return (
    <th scope="col" className="plot-line-head" data-menu-root={line.id} {...rootProps}>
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
        <PostItCount count={notes} before=", " />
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
        <div className="plot-menu" id={`plot-menu-${line.id}`} role="group" aria-label={`Plot line “${line.title}”`} {...menuProps}>
          <button type="button" onClick={onStartRename}>
            Rename
          </button>
          <button type="button" disabled={position === 0} onClick={() => onMove(-1)}>
            Move left
          </button>
          <button type="button" disabled={position === count - 1} onClick={() => onMove(1)}>
            Move right
          </button>
          {onAddNote && (
            <button type="button" onClick={onAddNote}>
              Add a note…
            </button>
          )}
          {notes > 0 && onSeeNotes && (
            <button type="button" onClick={onSeeNotes}>
              See its notes
            </button>
          )}
          <button type="button" onClick={onDelete}>
            Delete plot line
          </button>
        </div>
      )}
    </th>
  );
}
