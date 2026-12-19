// One happening on the storyline board (Plotris storylines): a card in its cell with its title, its
// text, the storylines it is on (in words, with their colours), its linked scene, its open notes,
// a drag handle and a menu of everything that can be done to it. Its title and text are edited in
// place and saved when the writer leaves a field or presses Enter in the title (saveEdit), never on
// each key; words that do not save stay in the field and are kept (keptEdits).
import { memo, useEffect, useId, useRef, useState } from 'react';
import { useSortable } from '@dnd-kit/sortable';
import { useMenu } from './useMenu';
import { PostItCount } from './PostItCount';
import { dropEdit, keptEditFor, saveEdit, useKeptEdits, type KeptEdit } from './keptEdits';
import { notSavedText } from './storylineWords';
import { bookHref } from './router';
import type { PlotHappening } from '../plot/model';
import { MAX_HAPPENING_TEXT, MAX_HAPPENING_TITLE, type StorylineColour } from '../plot/types';

export type HappeningAction =
  | 'edit'
  | 'move'
  | 'storylines'
  | 'merge'
  | 'split'
  | 'start'
  | 'link'
  | 'unlink'
  | 'add-note'
  | 'see-notes'
  | 'remove';

export interface StorylineName {
  name: string;
  colour: StorylineColour;
}

/** The title and text fields of a card being edited. */
function CardEditor({
  projectId,
  happening,
  kept,
  onDone,
  onSaved,
}: {
  projectId: string;
  happening: PlotHappening;
  kept?: KeptEdit;
  /** Editing is over: `focus` puts focus back on the card's title. */
  onDone(focus: boolean): void;
  /** A field was saved, to say so on the status line. */
  onSaved(field: 'title' | 'text'): void;
}) {
  const id = useId();
  const [title, setTitle] = useState(kept?.title ?? happening.title);
  const [text, setText] = useState(kept?.text ?? happening.text);
  const [problem, setProblem] = useState<string | null>(kept ? notSavedText(kept.problem) : null);
  // Which fields did not save: only those are marked.
  const badNow = useRef({ title: kept?.title !== undefined, text: kept?.text !== undefined });
  const [bad, setBad] = useState(badNow.current);
  const mark = (field: 'title' | 'text', failed: boolean) => {
    badNow.current = { ...badNow.current, [field]: failed };
    setBad(badNow.current);
  };
  const now = useRef({ title, text });
  const saved = useRef({ title: happening.title, text: happening.text });
  const done = useRef(false);
  const titleBox = useRef<HTMLInputElement>(null);
  now.current = { title, text };

  useEffect(() => {
    titleBox.current?.focus();
    titleBox.current?.select();
  }, []);
  // Leaving with words not saved (the view closed, the card went): save them, or keep them.
  useEffect(
    () => () => {
      if (done.current) return;
      for (const field of ['title', 'text'] as const) {
        if (now.current[field] !== saved.current[field]) void saveEdit(projectId, happening.id, field, now.current[field], happening.title);
      }
    },
    [],
  );

  const save = async (field: 'title' | 'text'): Promise<boolean> => {
    const value = now.current[field];
    if (value === saved.current[field] && !kept?.[field]) return true;
    const ok = await saveEdit(projectId, happening.id, field, value, happening.title);
    if (ok) {
      saved.current = { ...saved.current, [field]: value };
      mark(field, false);
      if (!badNow.current.title && !badNow.current.text) setProblem(null);
      onSaved(field);
    } else {
      mark(field, true);
      setProblem(notSavedText(keptEditFor(useKeptEdits.getState().edits, projectId, happening.id)?.problem ?? 'failed'));
    }
    return ok;
  };

  const finish = async (focus: boolean) => {
    const a = await save('title');
    const b = await save('text');
    if (a && b) {
      done.current = true;
      onDone(focus);
    }
  };

  const titleLimit = Math.max(MAX_HAPPENING_TITLE, happening.title.length);
  const textLimit = Math.max(MAX_HAPPENING_TEXT, happening.text.length);
  return (
    <div
      className="sl-editor"
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.stopPropagation();
        e.preventDefault();
        // Escape leaves the words as the board holds them; words kept from a failed save stay kept.
        done.current = true;
        onDone(true);
      }}
    >
      <label className="sl-field">
        <span>Title</span>
        <input
          ref={titleBox}
          value={title}
          maxLength={titleLimit}
          aria-describedby={[problem && bad.title ? `${id}-err` : '', `${id}-hint`].filter(Boolean).join(' ')}
          aria-invalid={problem && bad.title ? true : undefined}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={() => void save('title')}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void finish(true);
            }
          }}
        />
      </label>
      <label className="sl-field">
        <span>Text</span>
        <textarea
          value={text}
          maxLength={textLimit}
          rows={3}
          aria-describedby={[problem && bad.text ? `${id}-err` : '', `${id}-hint`].filter(Boolean).join(' ')}
          aria-invalid={problem && bad.text ? true : undefined}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => void save('text')}
        />
      </label>
      {problem && (
        <p id={`${id}-err`} role="alert" className="plot-note-error">
          {problem}
        </p>
      )}
      <p id={`${id}-hint`} className="plot-note-hint">
        Saved when you leave a field. Enter in the title saves and closes. Escape closes, dropping what you typed in the field you are in.
      </p>
      <div className="sl-editor-actions">
        <button type="button" onClick={() => void finish(true)}>
          Done
        </button>
        {kept && (
          <button
            type="button"
            onClick={() => {
              dropEdit({ projectId, id: happening.id });
              done.current = true;
              onDone(true);
            }}
          >
            Discard what was not saved
          </button>
        )}
      </div>
    </div>
  );
}

const reducedMotion = () => typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const HappeningCard = memo(function HappeningCard({
  projectId,
  happening,
  storylines,
  sceneName,
  notes,
  menuOpen,
  editing,
  kept,
  canMerge,
  canLink,
  onToggleMenu,
  onCloseMenu,
  onDismissMenu,
  onAction,
  onDoneEditing,
  onSavedField,
}: {
  projectId: string;
  happening: PlotHappening;
  /** The names and colours of the storylines it is on, home first. */
  storylines: StorylineName[];
  /** The name of its linked scene, when that scene is in the book; null otherwise (no link shown). */
  sceneName: string | null;
  notes: number;
  menuOpen: boolean;
  editing: boolean;
  /** Words typed in it that did not save. */
  kept?: KeptEdit;
  /** Another happening is in its column. */
  canMerge: boolean;
  /** The book has a scene to link. */
  canLink: boolean;
  onToggleMenu(id: string): void;
  onCloseMenu(id: string): void;
  onDismissMenu(): void;
  onAction(id: string, action: HappeningAction): void;
  onDoneEditing(id: string, focus: boolean): void;
  /** A title or text was saved. */
  onSavedField(id: string, field: 'title' | 'text'): void;
}) {
  const h = happening;
  const titleId = useId();
  const sort = useSortable({ id: `hap:${h.id}`, data: { kind: 'happening' } });
  const { rootProps, menuProps } = useMenu({ open: menuOpen, onClose: () => onCloseMenu(h.id), onDismiss: onDismissMenu });
  const style = sort.transform ? { transform: `translate(${sort.transform.x}px, ${sort.transform.y}px)`, transition: reducedMotion() ? undefined : sort.transition } : undefined;
  const cls = ['sl-card', `sl-home-${storylines[0]?.colour ?? 'grey'}`, sort.isDragging && 'dragging', sort.isOver && !sort.isDragging && 'drop-target', menuOpen && 'menu-open'].filter(Boolean).join(' ');
  const act = (a: HappeningAction) => () => onAction(h.id, a);
  const menuId = `sl-menu-${h.id}`;
  return (
    <li ref={sort.setNodeRef} style={style} className={cls} data-happening={h.id} data-menu-root={`hap:${h.id}`} {...rootProps}>
      <article aria-labelledby={titleId}>
        {editing ? (
          <CardEditor projectId={projectId} happening={h} kept={kept} onDone={(focus) => onDoneEditing(h.id, focus)} onSaved={(field) => onSavedField(h.id, field)} />
        ) : (
          <>
            <div className="sl-card-top">
              <button
                type="button"
                className="sl-handle"
                ref={sort.setActivatorNodeRef}
                data-hap-handle={h.id}
                aria-label={`Drag “${h.title}”`}
                {...sort.attributes}
                {...sort.listeners}
              >
                <span aria-hidden="true">⠿</span>
              </button>
              <h4 className="sl-card-title" id={titleId}>
                <button type="button" data-hap-open={h.id} onClick={act('edit')}>
                  {h.title}
                </button>
              </h4>
              <PostItCount count={notes} before=", " />
              <button
                type="button"
                className="sl-menu-button"
                data-hap-menu={h.id}
                aria-label={`Options for the happening “${h.title}”`}
                aria-expanded={menuOpen}
                aria-controls={menuOpen ? menuId : undefined}
                onClick={() => onToggleMenu(h.id)}
              >
                <span aria-hidden="true">⋯</span>
              </button>
            </div>
            {h.text && <p className="sl-card-text">{h.text}</p>}
            {kept && (
              <p role="alert" className="plot-note-error">
                Some words typed here were not saved. Edit the happening to see them.
              </p>
            )}
            <p className="sl-on">
              <span className="sr-only">{`On ${storylines.length === 1 ? 'the storyline' : 'the storylines'} `}</span>
              {storylines.map((s, i) => (
                <span key={i} className="sl-on-name">
                  <span className={`sl-dot sl-c-${s.colour}`} aria-hidden="true" />
                  {s.name}
                  {i < storylines.length - 1 && <span className="sr-only">{i === storylines.length - 2 ? ' and ' : ', '}</span>}
                </span>
              ))}
            </p>
            {sceneName !== null && h.sceneId && (
              <p className="sl-scene">
                <span className="sr-only">Scene: </span>
                <a href={bookHref(projectId, h.sceneId)}>{sceneName}</a>
              </p>
            )}
          </>
        )}
      </article>
      {menuOpen && !editing && (
        <div className="plot-menu sl-menu" id={menuId} role="group" aria-label={`Happening “${h.title}”`} {...menuProps}>
          <button type="button" onClick={act('edit')}>
            Edit
          </button>
          <button type="button" onClick={act('move')}>
            Move…
          </button>
          <button type="button" onClick={act('storylines')}>
            Storylines…
          </button>
          <button type="button" disabled={!canMerge} onClick={act('merge')}>
            Merge with…
          </button>
          <button type="button" disabled={h.storylines.length < 2} onClick={act('split')}>
            Split apart
          </button>
          <button type="button" onClick={act('start')}>
            Start a new storyline here…
          </button>
          <button type="button" disabled={!canLink} onClick={act('link')}>
            {h.sceneId ? 'Link another scene…' : 'Link a scene…'}
          </button>
          {h.sceneId && (
            <button type="button" onClick={act('unlink')}>
              Unlink the scene
            </button>
          )}
          <button type="button" onClick={act('add-note')}>
            Add a note…
          </button>
          {notes > 0 && (
            <button type="button" onClick={act('see-notes')}>
              See its notes
            </button>
          )}
          <button type="button" onClick={act('remove')}>
            Remove
          </button>
        </div>
      )}
    </li>
  );
});
export default HappeningCard;
