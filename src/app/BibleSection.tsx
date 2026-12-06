import { useEffect, useId, useRef, useState } from 'react';
import ModuleName from './ModuleName';
import { BIBLE_GROUP_LABELS, BIBLE_TYPE_LABELS, UNTITLED_ENTRY, defaultEntryTitle } from './bibleLabels';
import { bookHref } from './router';
import { useProject } from './useProject';
import { BIBLE_TYPES } from '../project/types';
import type { BibleMeta, BibleType } from '../project/types';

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
}: {
  projectId: string;
  entries: BibleMeta[];
  openBibleId: string | null;
  /** An entry was just created from the menu (before it is opened). */
  onAdded(id: string, title: string): void;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const headingId = useId();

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
                <li key={e.id}>
                  <div className="binder-row">
                    <a
                      href={bookHref(projectId, { bibleId: e.id })}
                      title={e.title || UNTITLED_ENTRY}
                      aria-current={openBibleId === e.id ? 'page' : undefined}
                    >
                      {e.title || UNTITLED_ENTRY}
                    </a>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </section>
  );
}
