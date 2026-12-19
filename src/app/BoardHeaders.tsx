// The storyline board's headers (Plotris storylines): a column's (its name, renamed in place, a drag
// handle and its menu) and a storyline's (its colour, name, open notes, drag handle and menu). The
// storyline's header is the row header, kept in view when the board scrolls sideways.
import { useEffect, useRef, useState } from 'react';
import { useSortable } from '@dnd-kit/sortable';
import { useMenu } from './useMenu';
import { PostItCount } from './PostItCount';
import { COLOUR_NAMES } from './storylineWords';
import type { PlotColumn, PlotStoryline } from '../plot/model';
import { MAX_PLOT_NAME, STORYLINE_COLOURS, type StorylineColour } from '../plot/types';

/** A name field in place: Enter saves, Escape cancels, leaving saves. */
function RenameField({ label, value, onFinish }: { label: string; value: string; onFinish(text: string | null, focusMenu: boolean): void }) {
  const [name, setName] = useState(value);
  const input = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);
  const finish = (text: string | null, focusMenu: boolean) => {
    if (done.current) return;
    done.current = true;
    onFinish(text, focusMenu);
  };
  return (
    <input
      ref={input}
      aria-label={label}
      value={name}
      maxLength={Math.max(MAX_PLOT_NAME, value.length)}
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
  );
}

interface MenuState {
  menuOpen: boolean;
  renaming: boolean;
  onToggleMenu(): void;
  onCloseMenu(): void;
  onDismissMenu(): void;
  onFinishRename(text: string | null, focusMenu: boolean): void;
}

export function ColumnHeader({
  column,
  position,
  count,
  menuOpen,
  renaming,
  onToggleMenu,
  onCloseMenu,
  onDismissMenu,
  onFinishRename,
  onAction,
}: MenuState & {
  column: PlotColumn;
  position: number;
  count: number;
  onAction(action: 'rename' | 'left' | 'right' | 'remove'): void;
}) {
  const sort = useSortable({ id: `col:${column.id}`, data: { kind: 'column' } });
  const { rootProps, menuProps } = useMenu({ open: menuOpen, onClose: onCloseMenu, onDismiss: onDismissMenu });
  const cls = ['sl-col-head', sort.isOver && !sort.isDragging && 'drop-target', menuOpen && 'menu-open'].filter(Boolean).join(' ');
  return (
    <th scope="col" ref={sort.setNodeRef} className={cls} data-column={column.id} data-menu-root={`col:${column.id}`} {...rootProps}>
      <div className="sl-head-top">
        <button
          type="button"
          className="sl-handle"
          ref={sort.setActivatorNodeRef}
          data-col-handle={column.id}
          aria-label={`Drag the column “${column.name}”`}
          {...sort.attributes}
          {...sort.listeners}
        >
          <span aria-hidden="true">⠿</span>
        </button>
        {renaming ? <RenameField label="Column name" value={column.name} onFinish={onFinishRename} /> : <span className="sl-head-name">{column.name}</span>}
        <button
          type="button"
          className="sl-menu-button"
          data-col-menu={column.id}
          aria-label={`Options for the column “${column.name}”`}
          aria-expanded={menuOpen}
          aria-controls={menuOpen ? `sl-col-menu-${column.id}` : undefined}
          onClick={onToggleMenu}
        >
          <span aria-hidden="true">⋯</span>
        </button>
      </div>
      {menuOpen && (
        <div className="plot-menu sl-menu" id={`sl-col-menu-${column.id}`} role="group" aria-label={`Column “${column.name}”`} {...menuProps}>
          <button type="button" onClick={() => onAction('rename')}>
            Rename
          </button>
          <button type="button" disabled={position === 0} onClick={() => onAction('left')}>
            Move left
          </button>
          <button type="button" disabled={position === count - 1} onClick={() => onAction('right')}>
            Move right
          </button>
          <button type="button" onClick={() => onAction('remove')}>
            Remove column
          </button>
        </div>
      )}
    </th>
  );
}

export type StorylineAction = 'rename' | 'up' | 'down' | 'add-note' | 'see-notes' | 'remove' | { colour: StorylineColour };

export function StorylineHeader({
  storyline,
  position,
  count,
  notes,
  menuOpen,
  renaming,
  onToggleMenu,
  onCloseMenu,
  onDismissMenu,
  onFinishRename,
  onAction,
}: MenuState & {
  storyline: PlotStoryline;
  position: number;
  count: number;
  notes: number;
  onAction(action: StorylineAction): void;
}) {
  const sort = useSortable({ id: `row:${storyline.id}`, data: { kind: 'storyline' } });
  const { rootProps, menuProps } = useMenu({ open: menuOpen, onClose: onCloseMenu, onDismiss: onDismissMenu });
  const cls = ['sl-row-head', `sl-row-${storyline.colour}`, sort.isOver && !sort.isDragging && 'drop-target', menuOpen && 'menu-open'].filter(Boolean).join(' ');
  return (
    <th scope="row" ref={sort.setNodeRef} className={cls} data-storyline={storyline.id} data-menu-root={`row:${storyline.id}`} {...rootProps}>
      <div className="sl-head-top">
        <button
          type="button"
          className="sl-handle"
          ref={sort.setActivatorNodeRef}
          data-row-handle={storyline.id}
          aria-label={`Drag the storyline “${storyline.name}”`}
          {...sort.attributes}
          {...sort.listeners}
        >
          <span aria-hidden="true">⠿</span>
        </button>
        <span className={`sl-swatch sl-c-${storyline.colour}`} aria-hidden="true" />
        {renaming ? <RenameField label="Storyline name" value={storyline.name} onFinish={onFinishRename} /> : <span className="sl-head-name">{storyline.name}</span>}
        <PostItCount count={notes} before=", " />
        <button
          type="button"
          className="sl-menu-button"
          data-row-menu={storyline.id}
          aria-label={`Options for the storyline “${storyline.name}”`}
          aria-expanded={menuOpen}
          aria-controls={menuOpen ? `sl-row-menu-${storyline.id}` : undefined}
          onClick={onToggleMenu}
        >
          <span aria-hidden="true">⋯</span>
        </button>
      </div>
      {menuOpen && (
        <div className="plot-menu sl-menu" id={`sl-row-menu-${storyline.id}`} role="group" aria-label={`Storyline “${storyline.name}”`} {...menuProps}>
          <button type="button" onClick={() => onAction('rename')}>
            Rename
          </button>
          <button type="button" disabled={position === 0} onClick={() => onAction('up')}>
            Move up
          </button>
          <button type="button" disabled={position === count - 1} onClick={() => onAction('down')}>
            Move down
          </button>
          <div className="sl-colours" role="group" aria-label="Colour">
            {STORYLINE_COLOURS.map((c) => (
              <button
                key={c}
                type="button"
                className={`sl-colour sl-c-${c}`}
                aria-label={COLOUR_NAMES[c]}
                title={COLOUR_NAMES[c]}
                aria-pressed={storyline.colour === c}
                onClick={() => onAction({ colour: c })}
              />
            ))}
          </div>
          <button type="button" onClick={() => onAction('add-note')}>
            Add a note…
          </button>
          {notes > 0 && (
            <button type="button" onClick={() => onAction('see-notes')}>
              See its notes
            </button>
          )}
          <button type="button" onClick={() => onAction('remove')}>
            Remove storyline
          </button>
        </div>
      )}
    </th>
  );
}
