import { useEffect, useRef } from 'react';
import { useDraggable, useDroppable } from '@dnd-kit/core';
import { bookHref } from './router';
import { CompleteMark, LabelPills } from './LabelPills';
import { NoteMark, SketchpadIcon } from './NoteMark';
import { PostItCount } from './PostItCount';
import type { BinderNode, Label } from '../project/types';

const levelLabel = (node: Extract<BinderNode, { type: 'folder' }>) =>
  node.level ? node.level[0]!.toUpperCase() + node.level.slice(1) : 'Folder';

export interface RowContext {
  projectId: string;
  openSceneId: string | null;
  selected: string | null;
  menu: string | null;
  /** Whether the open menu shows its actions or the Move into… destinations. */
  menuMode: 'actions' | 'move';
  renaming: string | null;
  titleOf(node: BinderNode): string;
  select(id: string | null): void;
  toggleMenu(id: string): void;
  closeMenu(id: string): void;
  moveBy(node: BinderNode, parentId: string | null, index: number, delta: number): void;
  showDestinations(): void;
  destinationsFor(node: BinderNode, parentId: string | null): Destination[];
  moveInto(node: BinderNode, parentId: string | null): void;
  /** Whether the row's menu offers Rename: folders, scenes and note pages, but not a screenplay scene (its title is its scene heading). */
  canRename(node: BinderNode): boolean;
  /** The name a Rename field opens with: the title itself, empty when it has none (not “Untitled scene”). */
  renameTitleOf(node: BinderNode): string;
  startRename(id: string): void;
  finishRename(id: string, title: string | null): void;
  trash(node: BinderNode): void;
  /** The book's labels, as shown. */
  labels: readonly Label[];
  /** A row's labels, complete mark and (for a folder) label notes. */
  marksOf(node: BinderNode): Marks;
  /** The label the binder is filtered by (rows without it are dimmed), or null for all. */
  filter: string | null;
  /** Whether a row takes labels and a complete mark: scenes and chapters (sections in 10B). */
  canMark(node: BinderNode): boolean;
  openLabels(node: BinderNode): void;
  setDone(node: BinderNode, done: boolean): void;
  /** A chapter not marked complete whose scenes all are: it offers a one-press mark. */
  offersCompleteHint(node: BinderNode): boolean;
  /** A note page: in the binder, not part of the book. */
  isNote(node: BinderNode): boolean;
  /** Adds a section to a chapter, or a note page to a folder (or the top level, null). */
  addSection(parentId: string): void;
  /** A new scene at the end of a folder (the row's menu). Absent in a screenplay: its folders' menus have no Add scene (owner, 8 Dec). */
  addSceneIn?(parentId: string): void;
  addNote(parentId: string | null): void;
  /** Turns a scene into a note page or back. */
  setPage(node: BinderNode, note: boolean): void;
  /** The open notes on a row: a scene's (whole and on its words) or a folder's own (Task 8). */
  noteCount(node: BinderNode): number;
  /** Opens the add-a-note dialog for the row. */
  addNoteOn(node: BinderNode): void;
  /** Procrastinote, showing only the row's notes. */
  seeNotes(node: BinderNode): void;
  /** `Share this chapter…`: a chapter of a novel (a top-level folder the export offers) only; absent in a screenplay (step 11, F2, F6). */
  canShare?(node: BinderNode): boolean;
  share?(node: BinderNode): void;
}

export interface Marks {
  labels: readonly string[];
  done: boolean;
  notes?: Record<string, string>;
}

/** A Move into… target: a folder, or the top level (id null). */
export interface Destination {
  id: string | null;
  title: string;
  depth: number;
}

export interface Place {
  parentId: string | null;
  index: number;
  folder: boolean;
}

/** A title in place of its link while renaming (binder rows and Sideworld rows): Enter keeps it, Escape does not, leaving keeps it. */
export function RenameField({
  initial,
  label,
  onDone,
  selectAll = false,
}: {
  initial: string;
  label: string;
  onDone(title: string | null): void;
  /** Select the whole name when it opens (a new board or area), so typing replaces it. */
  selectAll?: boolean;
}) {
  const done = useRef(false);
  const finish = (title: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(title);
  };
  return (
    <input
      aria-label={label}
      defaultValue={initial}
      autoFocus
      onFocus={selectAll ? (e) => e.currentTarget.select() : undefined}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          finish(e.currentTarget.value);
        } else if (e.key === 'Escape') {
          e.stopPropagation();
          finish(null);
        }
      }}
      onBlur={(e) => finish(e.currentTarget.value)}
    />
  );
}

function BinderRow({ node, place, count, ctx }: { node: BinderNode; place: Place; count: number; ctx: RowContext }) {
  const title = ctx.titleOf(node);
  const drag = useDraggable({ id: node.id, disabled: ctx.renaming === node.id });
  const drop = useDroppable({ id: node.id, data: place });
  const menuOpen = ctx.menu === node.id;
  const menuId = `menu-${node.id}`;
  const marks = ctx.marksOf(node);
  const dimmed = ctx.filter !== null && !marks.labels.includes(ctx.filter);
  const rowClass = ['binder-row', ctx.isNote(node) && 'sketchpad-row', drop.isOver && !drag.isDragging && 'drop-target', drag.isDragging && 'dragging', dimmed && 'dimmed']
    .filter(Boolean)
    .join(' ');
  // The title with its marks: a check before it (“Complete”), the labels after it, by name.
  const isNote = ctx.isNote(node);
  const notes = ctx.noteCount(node);
  const marked = (
    <>
      <NoteMark note={isNote} />
      <CompleteMark done={marks.done} />
      <span className="row-title">{title}</span>
      {node.type === 'folder' && node.level === 'section' && <span className="row-level"> Section</span>}
      <PostItCount count={notes} before=", " />
      <LabelPills ids={marks.labels} labels={ctx.labels} notes={marks.notes} />
    </>
  );
  const style = drag.transform ? { transform: `translate(${drag.transform.x}px, ${drag.transform.y}px)` } : undefined;

  return (
    <li>
      <div
        className="binder-item"
        data-menu-root={node.id}
        onKeyDown={(e) => {
          if (menuOpen && e.key === 'Escape') {
            e.stopPropagation();
            ctx.closeMenu(node.id);
          }
        }}
      >
        {/* Pointer drag only: keyboard users reorder with the row menu. */}
        <div
          ref={(el) => {
            drag.setNodeRef(el);
            drop.setNodeRef(el);
          }}
          className={rowClass}
          style={style}
          {...drag.listeners}
        >
          {ctx.renaming === node.id ? (
            <RenameField
              initial={ctx.renameTitleOf(node)}
              label={node.type === 'folder' ? `${levelLabel(node)} title` : isNote ? 'Sketchpad title' : 'Scene title'}
              onDone={(t) => ctx.finishRename(node.id, t)}
            />
          ) : node.type === 'scene' ? (
            <a
              href={bookHref(ctx.projectId, node.id)}
              data-row={node.id}
              title={title}
              aria-current={ctx.openSceneId === node.id ? 'page' : undefined}
              onClick={() => ctx.select(null)}
            >
              {marked}
            </a>
          ) : (
            <button
              type="button"
              className="binder-folder"
              data-row={node.id}
              title={title}
              aria-pressed={ctx.selected === node.id}
              onClick={() => ctx.select(ctx.selected === node.id ? null : node.id)}
            >
              {marked}
            </button>
          )}
          <button
            type="button"
            className="row-actions"
            data-actions={node.id}
            aria-label={`Actions for ${title}`}
            aria-expanded={menuOpen}
            aria-controls={menuOpen ? menuId : undefined}
            onClick={() => ctx.toggleMenu(node.id)}
          >
            ⋯
          </button>
        </div>
        {menuOpen && ctx.menuMode === 'move' && (
          <MoveIntoList
            id={menuId}
            title={title}
            destinations={ctx.destinationsFor(node, place.parentId)}
            onChoose={(dest) => ctx.moveInto(node, dest)}
          />
        )}
        {menuOpen && ctx.menuMode === 'actions' && (
          <div id={menuId} className="row-menu">
            <button type="button" disabled={place.index === 0} onClick={() => ctx.moveBy(node, place.parentId, place.index, -1)}>
              Move up
            </button>
            <button
              type="button"
              disabled={place.index === count - 1}
              onClick={() => ctx.moveBy(node, place.parentId, place.index, 1)}
            >
              Move down
            </button>
            <button type="button" onClick={ctx.showDestinations}>
              Move into…
            </button>
            {ctx.canRename(node) && (
              <button type="button" onClick={() => ctx.startRename(node.id)}>
                Rename
              </button>
            )}
            {node.type === 'folder' && node.level === 'chapter' && (
              <button type="button" onClick={() => ctx.addSection(node.id)}>
                Add section
              </button>
            )}
            {node.type === 'folder' && ctx.addSceneIn && (
              <button type="button" onClick={() => ctx.addSceneIn?.(node.id)}>
                Add scene
              </button>
            )}
            {node.type === 'folder' && (
              <button type="button" onClick={() => ctx.addNote(node.id)}>
                <SketchpadIcon />
                Add sketchpad
              </button>
            )}
            {ctx.canMark(node) && (
              <>
                <button type="button" onClick={() => ctx.openLabels(node)}>
                  Labels…
                </button>
                {!isNote && (
                  <button type="button" onClick={() => ctx.setDone(node, !marks.done)}>
                    {marks.done ? 'Mark as not complete' : 'Mark as complete'}
                  </button>
                )}
              </>
            )}
            {node.type === 'scene' && (
              <button type="button" onClick={() => ctx.setPage(node, !isNote)}>
                {isNote ? 'Turn into a scene' : 'Turn into a sketchpad'}
              </button>
            )}
            {ctx.canShare?.(node) && (
              <button type="button" onClick={() => ctx.share?.(node)}>
                Share this chapter…
              </button>
            )}
            <button type="button" onClick={() => ctx.addNoteOn(node)}>
              Add a note…
            </button>
            {notes > 0 && (
              <button type="button" onClick={() => ctx.seeNotes(node)}>
                See its notes
              </button>
            )}
            <button type="button" onClick={() => ctx.trash(node)}>
              Move to trash
            </button>
          </div>
        )}
      </div>
      {node.type === 'folder' && ctx.offersCompleteHint(node) && (
        <button type="button" className="row-hint" onClick={() => ctx.setDone(node, true)}>
          Mark {node.level ?? 'folder'} as complete
        </button>
      )}
      {node.type === 'folder' && <BinderList nodes={node.children} parentId={node.id} ctx={ctx} />}
    </li>
  );
}

function MoveIntoList({
  id,
  title,
  destinations,
  onChoose,
}: {
  id: string;
  title: string;
  destinations: Destination[];
  onChoose(dest: string | null): void;
}) {
  const empty = useRef<HTMLDivElement>(null);
  useEffect(() => empty.current?.focus(), []);
  if (destinations.length === 0) {
    // Nothing to choose: focus the group itself so Escape still reaches the menu.
    return (
      <div ref={empty} id={id} className="row-menu" role="group" aria-label={`Move ${title} into`} tabIndex={-1}>
        <p className="muted">No other places</p>
      </div>
    );
  }
  return (
    <div id={id} className="row-menu" role="group" aria-label={`Move ${title} into`}>
      {destinations.map((d, i) => (
        <button
          key={d.id ?? ''}
          type="button"
          autoFocus={i === 0}
          style={{ paddingLeft: `${0.5 + d.depth}rem` }}
          onClick={() => onChoose(d.id)}
        >
          {d.title}
        </button>
      ))}
    </div>
  );
}

export function BinderList({ nodes, parentId, ctx }: { nodes: BinderNode[]; parentId: string | null; ctx: RowContext }) {
  return (
    <ul className="binder-tree">
      {nodes.map((n, index) => (
        <BinderRow
          key={n.id}
          node={n}
          place={{ parentId, index, folder: n.type === 'folder' }}
          count={nodes.length}
          ctx={ctx}
        />
      ))}
    </ul>
  );
}

