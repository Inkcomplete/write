import { useEffect, useRef } from 'react';
import { useSortable } from '@dnd-kit/sortable';
import { bookHref } from './router';
import { formatWords } from './format';
import { STATUS_LABELS } from './Inspector';
import { UNTITLED_SCENE } from '../project/corkboard';
import type { CorkScene } from '../project/corkboard';

const reducedMotion = () =>
  typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export interface MoveChoice {
  key: string;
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
  onDismissMenu,
}: {
  projectId: string;
  scene: CorkScene;
  menuOpen: boolean;
  choices: MoveChoice[];
  onToggleMenu(): void;
  /** Closes the menu and puts focus back on its button. */
  onCloseMenu(): void;
  /** Closes the menu and leaves focus where it is going. */
  onDismissMenu(): void;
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
  const menu = useRef<HTMLDivElement>(null);
  // Opening the menu puts focus on its first item, so the keyboard can use it.
  useEffect(() => {
    if (menuOpen) menu.current?.querySelector<HTMLElement>('button:not(:disabled)')?.focus();
  }, [menuOpen]);
  const stepMenu = (e: React.KeyboardEvent) => {
    const keys = ['ArrowDown', 'ArrowUp', 'Home', 'End'];
    if (!keys.includes(e.key)) return;
    e.preventDefault();
    const items = Array.from(menu.current?.querySelectorAll<HTMLElement>('button:not(:disabled)') ?? []);
    const at = items.indexOf(document.activeElement as HTMLElement);
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : at + (e.key === 'ArrowDown' ? 1 : -1);
    items[(next + items.length) % items.length]?.focus();
  };
  return (
    <li
      ref={sort.setNodeRef}
      style={style}
      className={cls}
      data-menu-root={scene.id}
      onBlur={(e) => {
        // Focus left the card: the menu is done.
        if (menuOpen && !e.currentTarget.contains(e.relatedTarget as Node | null)) onDismissMenu();
      }}
      onKeyDown={(e) => {
        if (!menuOpen) return;
        if (e.key === 'Escape') {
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
        {name !== scene.title && <span className="sr-only">, scene {scene.number}</span>}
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
      </div>
      {menuOpen && (
        <div
          className="cork-menu"
          id={menuId}
          role="group"
          aria-label={`Move “${name}”`}
          ref={menu}
          onKeyDown={stepMenu}
          onMouseDown={(e) => e.preventDefault()} // a click keeps focus in the menu (Safari does not focus buttons)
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
