import { useSortable } from '@dnd-kit/sortable';
import { bookHref } from './router';
import { formatWords } from './format';
import { STATUS_LABELS } from './Inspector';
import type { CorkScene } from '../project/corkboard';

export interface MoveChoice {
  label: string;
  disabled?: boolean;
  run(): void;
}

/** One scene on the corkboard: read it, open it, drag it, or move it from its menu. */
export default function CorkCard({
  projectId,
  scene,
  menuOpen,
  choices,
  onToggleMenu,
  onCloseMenu,
}: {
  projectId: string;
  scene: CorkScene;
  menuOpen: boolean;
  choices: MoveChoice[];
  onToggleMenu(): void;
  onCloseMenu(): void;
}) {
  const sort = useSortable({ id: scene.id });
  const style = sort.transform
    ? { transform: `translate(${sort.transform.x}px, ${sort.transform.y}px)`, transition: sort.transition }
    : undefined;
  const cls = ['cork-card', sort.isDragging && 'dragging', sort.isOver && !sort.isDragging && 'drop-target']
    .filter(Boolean)
    .join(' ');
  const menuId = `cork-menu-${scene.id}`;
  return (
    <li
      ref={sort.setNodeRef}
      style={style}
      className={cls}
      data-menu-root={scene.id}
      onKeyDown={(e) => {
        if (menuOpen && e.key === 'Escape') {
          e.stopPropagation();
          onCloseMenu();
        }
      }}
    >
      <div className="cork-card-top">
        <span className="cork-number">{scene.number}</span>
        <span className="cork-status">{STATUS_LABELS[scene.status]}</span>
      </div>
      <a className="cork-title" href={bookHref(projectId, scene.id)} data-card-link={scene.id}>
        {scene.title}
      </a>
      {scene.synopsis && <p className="cork-synopsis">{scene.synopsis}</p>}
      <p className="cork-meta">
        {scene.pov && <span>{scene.pov}</span>}
        <span>{formatWords(scene.words)}</span>
      </p>
      <div className="cork-card-actions">
        <button
          type="button"
          className="cork-handle"
          ref={sort.setActivatorNodeRef}
          aria-label={`Drag “${scene.title}”`}
          {...sort.attributes}
          {...sort.listeners}
        >
          <span aria-hidden="true">⠿</span>
        </button>
        <button
          type="button"
          data-move={scene.id}
          aria-label={`Move… ${scene.title}`}
          aria-haspopup="true"
          aria-expanded={menuOpen}
          aria-controls={menuOpen ? menuId : undefined}
          onClick={onToggleMenu}
        >
          Move…
        </button>
      </div>
      {menuOpen && (
        <div className="cork-menu" id={menuId} role="group" aria-label={`Move “${scene.title}”`}>
          {choices.map((c) => (
            <button key={c.label} type="button" disabled={c.disabled} onClick={c.run}>
              {c.label}
            </button>
          ))}
        </div>
      )}
    </li>
  );
}
