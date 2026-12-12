import { useCallback, useEffect, useId, useRef, useState } from 'react';
import ModuleName from './ModuleName';
import { NoteDialogOn } from './NoteDialog';
import { PostItCount } from './PostItCount';
import { BIBLE_GROUP_LABELS, BIBLE_TYPE_LABELS, UNTITLED_ENTRY, defaultEntryTitle } from './bibleLabels';
import { useNoteCounts } from './noteCounts';
import { bookHref, navigate, notesHref } from './router';
import { useDismissOutside, useMenu } from './useMenu';
import { useProject } from './useProject';
import { renameEntry } from './autosave';
import { isPinned, pinEntry, unpinEntry, usePins } from './pins';
import { useWideEnough } from './PinnedPanels';
import { BIBLE_TYPES } from '../project/types';
import type { BibleMeta, BibleType } from '../project/types';

/** The entry's title in place of its link, as the binder renames a chapter: Enter keeps it, Escape does not, leaving keeps it. */
function RenameField({ initial, onDone }: { initial: string; onDone(title: string | null): void }) {
  const done = useRef(false);
  const finish = (title: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(title);
  };
  return (
    <input
      aria-label="Entry title"
      defaultValue={initial}
      autoFocus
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

/**
 * One story bible entry in the binder: its link (with the number of open notes on it), and a `⋯`
 * button named `Actions for <title>` with `Add a note…`, `See its notes` when it has notes,
 * `Rename…`, `Pin open` (`Unpin` while pinned; only on a screen wide enough for the panels) and
 * `Move to trash` (preflight F27: the binder's pattern, with the corkboard's arrow-key menu).
 */
function BibleRow({
  projectId,
  entry,
  current,
  notes,
  menuOpen,
  renaming,
  pinned,
  canPin,
  onToggleMenu,
  onCloseMenu,
  onDismissMenu,
  onAddNote,
  onRename,
  onRenamed,
  onPin,
  onTrash,
}: {
  projectId: string;
  entry: BibleMeta;
  current: boolean;
  notes: number;
  menuOpen: boolean;
  renaming: boolean;
  pinned: boolean;
  canPin: boolean;
  onToggleMenu(): void;
  onCloseMenu(): void;
  onDismissMenu(): void;
  onAddNote(): void;
  onRename(): void;
  onRenamed(title: string | null): void;
  onPin(): void;
  onTrash(): void;
}) {
  const title = entry.title || UNTITLED_ENTRY;
  const menuId = `bible-menu-${entry.id}`;
  const { rootProps, menuProps } = useMenu({ open: menuOpen, onClose: onCloseMenu, onDismiss: onDismissMenu });
  return (
    <li>
      <div className="binder-item" data-menu-root={`bible:${entry.id}`} {...rootProps}>
        <div className="binder-row">
          {renaming ? (
            <RenameField initial={entry.title} onDone={onRenamed} />
          ) : (
            <a href={bookHref(projectId, { bibleId: entry.id })} title={title} aria-current={current ? 'page' : undefined}>
              {notes > 0 ? (
                <>
                  <span className="row-title">{title}</span>
                  <PostItCount count={notes} before=", " />
                </>
              ) : (
                title
              )}
            </a>
          )}
          <button
            type="button"
            className="row-actions"
            data-entry-actions={entry.id}
            aria-label={`Actions for ${title}`}
            aria-expanded={menuOpen}
            aria-controls={menuOpen ? menuId : undefined}
            onClick={onToggleMenu}
          >
            ⋯
          </button>
        </div>
        {menuOpen && (
          <div id={menuId} className="row-menu" role="group" aria-label={`Actions for ${title}`} {...menuProps}>
            <button type="button" onClick={onAddNote}>
              Add a note…
            </button>
            {notes > 0 && (
              <button
                type="button"
                onClick={() => {
                  onDismissMenu();
                  navigate(notesHref(projectId, { target: `entry:${entry.id}` }));
                }}
              >
                See its notes
              </button>
            )}
            <button type="button" onClick={onRename}>
              Rename…
            </button>
            {canPin && (
              <button type="button" onClick={onPin}>
                {pinned ? 'Unpin' : 'Pin open'}
              </button>
            )}
            <button type="button" onClick={onTrash}>
              Move to trash
            </button>
          </div>
        )}
      </div>
    </li>
  );
}

/**
 * The binder's story bible, headed “Sideworld · story bible” with its tagline: entries grouped by
 * type (a group with no entries is hidden), and a button that opens a small menu of the four
 * types. A new entry is created at once and opened.
 */
export default function BibleSection({
  projectId,
  entries,
  openBibleId,
  onAdded,
  onTrash,
}: {
  projectId: string;
  entries: BibleMeta[];
  openBibleId: string | null;
  /** An entry was just created from the menu (before it is opened). */
  onAdded(id: string, title: string): void;
  /** Move to trash from an entry's menu: asks, as the entry editor's button does (ProjectView). */
  onTrash(id: string): void;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const headingId = useId();
  const counts = useNoteCounts(projectId);
  const [menu, setMenu] = useState<string | null>(null);
  const [noteOn, setNoteOn] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const pins = usePins(projectId);
  const canPin = useWideEnough();
  const closeMenu = useCallback(() => setMenu(null), []);
  useDismissOutside(menu === null ? null : `bible:${menu}`, closeMenu);
  const focusActions = (id: string) => root.current?.closest('.bible')?.querySelector<HTMLElement>(`[data-entry-actions="${id}"]`)?.focus();

  // Close the menu on a click outside it.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [open]);

  const add = async (type: BibleType) => {
    setOpen(false);
    const id = await useProject.getState().addBibleEntry(type);
    if (!id) {
      button.current?.focus(); // the menu is gone: focus stays on its button
      return;
    }
    onAdded(id, defaultEntryTitle(type));
    location.hash = bookHref(projectId, { bibleId: id });
  };

  return (
    <section className="bible" aria-labelledby={headingId}>
      <div className="bible-head">
        <h2 id={headingId}>
          <ModuleName module="bible" />
        </h2>
        <p className="bible-tagline">In the beginning there was a map. The book came later. Much later.</p>
      </div>
      <div
        ref={root}
        className="bible-add"
        onBlur={(e) => {
          // Tab leaving the menu closes it (a pointer click elsewhere is handled below).
          if (open && e.relatedTarget && !root.current?.contains(e.relatedTarget as Node)) setOpen(false);
        }}
        onKeyDown={(e) => {
          if (open && e.key === 'Escape') {
            e.stopPropagation();
            setOpen(false);
            button.current?.focus();
          }
        }}
      >
        <button
          ref={button}
          type="button"
          data-add-bible
          aria-expanded={open}
          aria-controls={open ? menuId : undefined}
          onClick={() => setOpen((o) => !o)}
        >
          Add to story bible
        </button>
        {open && (
          <div id={menuId} className="row-menu">
            {BIBLE_TYPES.map((type) => (
              <button key={type} type="button" onClick={() => void add(type)}>
                {BIBLE_TYPE_LABELS[type]}
              </button>
            ))}
          </div>
        )}
      </div>
      {entries.length === 0 && (
        <>
          <p className="dry-line">No sidequests yet. The main quest thanks you.</p>
          <p className="muted">Nothing here yet. Add the people and places of your book.</p>
        </>
      )}
      {BIBLE_TYPES.map((type) => {
        const group = entries.filter((e) => e.type === type);
        if (group.length === 0) return null;
        return (
          <div key={type} className="bible-group">
            <h3>{BIBLE_GROUP_LABELS[type]}</h3>
            <ul className="binder-tree">
              {group.map((e) => (
                <BibleRow
                  key={e.id}
                  projectId={projectId}
                  entry={e}
                  current={openBibleId === e.id}
                  notes={counts.get(`entry:${e.id}`) ?? 0}
                  menuOpen={menu === e.id}
                  onToggleMenu={() => setMenu((m) => (m === e.id ? null : e.id))}
                  onCloseMenu={() => {
                    setMenu(null);
                    focusActions(e.id);
                  }}
                  onDismissMenu={closeMenu}
                  onAddNote={() => {
                    // The menu goes: the dialog gives focus back to the entry's ⋯ button when it closes.
                    focusActions(e.id);
                    setMenu(null);
                    setNoteOn(e.id);
                  }}
                  renaming={renaming === e.id}
                  onRename={() => {
                    setMenu(null);
                    setRenaming(e.id);
                  }}
                  onRenamed={(typed) => {
                    setRenaming(null);
                    const title = typed?.trim();
                    // Focus goes back to the row's ⋯ button once the row shows its link again.
                    requestAnimationFrame(() => focusActions(e.id));
                    if (title && title !== e.title) void renameEntry(projectId, e.id, title);
                  }}
                  pinned={isPinned(pins, e.id)}
                  canPin={canPin}
                  onPin={() => {
                    focusActions(e.id);
                    setMenu(null);
                    if (isPinned(pins, e.id)) unpinEntry(projectId, e.id);
                    else pinEntry(projectId, e.id);
                  }}
                  onTrash={() => {
                    // The menu goes: the question gives focus back to the ⋯ button if it is cancelled.
                    focusActions(e.id);
                    setMenu(null);
                    onTrash(e.id);
                  }}
                />
              ))}
            </ul>
          </div>
        );
      })}
      {noteOn && <NoteDialogOn target={{ kind: 'entry', id: noteOn }} onClose={() => setNoteOn(null)} />}
    </section>
  );
}
