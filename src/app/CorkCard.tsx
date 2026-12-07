import { useMenu } from './useMenu';
import { useSortable } from '@dnd-kit/sortable';
import { bookHref, notesHref, noteTargetHref } from './router';
import { PostItCount } from './PostItCount';
import { clipQuote } from '../notes/place';
import type { Note } from '../notes/fold';
import { formatScenePages, formatWords } from './format';
import { STATUS_LABELS } from './Inspector';
import { UNTITLED_SCENE } from '../project/corkboard';
import type { CorkScene } from '../project/corkboard';
import type { Label } from '../project/types';
import { CompleteMark, LabelPills } from './LabelPills';

const reducedMotion = () =>
  typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export interface MoveChoice {
  key: string;
  label: string;
  disabled?: boolean;
  run(): void;
}

/** One scene on the corkboard: read it, edit its card, drag it, or move it from its menu. */
export default function CorkCard({
  projectId,
  scene,
  labels = [],
  menuOpen,
  choices,
  onToggleMenu,
  onCloseMenu,
  onDismissMenu,
  notes = [],
  onAddNote,
  onOpen,
}: {
  projectId: string;
  scene: CorkScene;
  labels?: readonly Label[];
  menuOpen: boolean;
  choices: MoveChoice[];
  onToggleMenu(): void;
  /** Closes the menu and puts focus back on its button. */
  onCloseMenu(): void;
  /** Closes the menu and leaves focus where it is going. */
  onDismissMenu(): void;
  /** The scene's open post-it notes, newest first (Task 9). */
  notes?: readonly Note[];
  /** Opens the add-a-note dialog on the scene. */
  onAddNote?: () => void;
  /** Opens the scene's card to edit in place. */
  onOpen(sceneId: string): void;
}) {
  // An untitled scene is told apart by its number.
  const name = scene.title === UNTITLED_SCENE ? `${UNTITLED_SCENE} ${scene.number}` : scene.title;
  const sort = useSortable({ id: scene.id });
  const style = sort.transform
    ? { transform: `translate(${sort.transform.x}px, ${sort.transform.y}px)`, transition: reducedMotion() ? undefined : sort.transition }
    : undefined;
  const cls = ['cork-card', sort.isDragging && 'dragging', sort.isOver && !sort.isDragging && 'drop-target']
    .filter(Boolean)
    .join(' ');
  const menuId = `cork-menu-${scene.id}`;
  const { rootProps, menuProps } = useMenu({ open: menuOpen, onClose: onCloseMenu, onDismiss: onDismissMenu });
  return (
    <li
      ref={sort.setNodeRef}
      style={style}
      className={cls}
      data-menu-root={scene.id}
      {...rootProps}
    >
      <div className="cork-card-top">
        <span className="cork-number">{scene.number}</span>
        <span className="cork-status">{STATUS_LABELS[scene.status]}</span>
        <PostItCount count={notes.length} before=", " />
      </div>
      {/* Opens the scene card in place (owner, step 7); its dialog links to the scene's text. */}
      <button type="button" className="cork-title" aria-haspopup="dialog" data-card-open={scene.id} onClick={() => onOpen(scene.id)}>
        <CompleteMark done={scene.done} />
        {scene.title}
        {name !== scene.title && <span className="sr-only">, scene {scene.number}</span>}
      </button>
      {scene.section && <p className="cork-section">{scene.section}</p>}
      <LabelPills ids={scene.labels} labels={labels} />
      {scene.synopsis && <p className="cork-synopsis">{scene.synopsis}</p>}
      {notes.length > 0 && (
        // The two newest open notes, each a link to it in the scene; the rest behind `and <n> more`.
        <ul className="cork-postits">
          {notes.slice(0, 2).map((n) => (
            <li key={n.id}>
              <a className={`cork-postit postit-${n.colour}`} href={noteTargetHref(projectId, n) ?? bookHref(projectId, scene.id)}>
                {clipQuote(n.text, 60)}
              </a>
            </li>
          ))}
          {notes.length > 2 && (
            <li>
              <a className="cork-postits-more" href={notesHref(projectId, { target: `scene:${scene.id}` })}>
                {`and ${(notes.length - 2).toLocaleString('en-US')} more`}
              </a>
            </li>
          )}
        </ul>
      )}
      <p className="cork-meta">
        {scene.pov && <span>{scene.pov}</span>}
        {scene.rows === undefined ? (
          <span>{formatWords(scene.words)}</span>
        ) : (
          // A screenplay scene: its pages in place of words (F36); nothing while not laid out or empty.
          !!scene.rows && <span>{formatScenePages(scene.rows)}</span>
        )}
      </p>
      <div className="cork-card-actions">
        <button
          type="button"
          className="cork-handle"
          ref={sort.setActivatorNodeRef}
          data-handle={scene.id}
          aria-label={`Drag “${name}”`}
          {...sort.attributes}
          {...sort.listeners}
        >
          <span aria-hidden="true">⠿</span>
        </button>
        <button
          type="button"
          data-move={scene.id}
          aria-label={`Move… ${name}`}
          aria-expanded={menuOpen}
          aria-controls={menuOpen ? menuId : undefined}
          onClick={onToggleMenu}
        >
          Move…
        </button>
        {onAddNote && (
          // Icon-sized, so the card's buttons stay on one line (ruling 2).
          <button type="button" className="cork-note-add" data-card-note={scene.id} aria-label="Add a note" title="Add a note" onClick={onAddNote}>
            +
          </button>
        )}
      </div>
      {menuOpen && (
        <div
          className="cork-menu"
          id={menuId}
          role="group"
          aria-label={`Move “${name}”`}
          {...menuProps}
        >
          {choices.map((c) => (
            <button key={c.key} type="button" disabled={c.disabled} onClick={c.run}>
              {c.label}
            </button>
          ))}
        </div>
      )}
    </li>
  );
}
