import { useCallback, useEffect, useRef, useState } from 'react';
import { forgetNoteDrafts } from '../notes/drafts';
import { setAskNotesOn } from '../notes/askNotes';
import { forgetPins } from './pins';
import type { FormEvent } from 'react';
import BrandMark from './BrandMark';
import ConfirmDialog from './ConfirmDialog';
import { askToKeepStorage, getStore } from './store';
import { OpenBook } from './ImportExport';
import { OPEN_FROM_STORAGE_HREF, bookHref, navigate, settingsHref } from './router';
import type { ProjectSummary, ProviderId } from '../store/projectStore';
import type { ProjectKind } from '../project/types';
import { whenSyncIdle } from '../sync/syncScheduler';
import ExternalLink from './ExternalLink';
import { forgetExportChoices } from './exportChoicesKey';
import { coverThumbnail } from './pictureThumbs';
import { hasActiveLink } from '../share/shareRecord';

/** The owner's support link, as in the README. */
export const COFFEE_URL = 'https://paypal.me/awasen';

/** Where a linked book's copy is, as the delete dialog names it. */
const COPY_IN: Record<ProviderId, string> = {
  gdrive: 'Google Drive',
  onedrive: 'OneDrive',
  local: 'the folder on your computer',
  s3: 'your S3 storage',
};

/**
 * Preflight F23: deleting a book does not stop its shared links, and takes away the list they can be
 * stopped from. Said in the delete question when the book's records hold links that still work.
 */
export function liveLinksText(n: number): string {
  if (n <= 0) return '';
  return n === 1
    ? 'This book has 1 shared link that still works. Deleting the book does not remove it. To remove it first, choose Cancel, open the book and choose Sharing.'
    : `This book has ${n.toLocaleString('en-US')} shared links that still work. Deleting the book does not remove them. To remove them first, choose Cancel, open the book and choose Sharing.`;
}

/** Final review I1: the book's records could not be read, so whether a link still works is not known. */
export const LINKS_UNKNOWN_TEXT =
  'Inkcomplete could not check whether this book has shared links that still work. If it has any, deleting the book does not remove them.';

const SAVE_FAILED = 'Could not save on this device. Your browser may be out of space or blocking storage.';
const READ_FAILED = 'Could not read your books from this device.';

/** A question mark in a circle, drawn here (no icon library); the word "Manual" beside it names the link. */
function HelpIcon() {
  return (
    <svg className="help-icon" viewBox="0 0 20 20" width="18" height="18" aria-hidden="true" focusable="false">
      <circle cx="10" cy="10" r="8.25" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <path d="M7.6 7.7a2.5 2.5 0 1 1 3.4 2.3c-.6.3-1 .8-1 1.5v.6" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <circle cx="10" cy="14.6" r="1" fill="currentColor" />
    </svg>
  );
}

export default function ProjectList() {
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  /** The storage each linked book is kept in. */
  const [linked, setLinked] = useState<Record<string, ProviderId>>({});
  const [title, setTitle] = useState('');
  const [kind, setKind] = useState<ProjectKind>('novel');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<ProjectSummary | null>(null);
  const [storageError, setStorageError] = useState<string | null>(null);
  /**
   * The working shared links of the book asked about (F23), read from its records in the click,
   * before the question opens (final review I1); null when they could not be read.
   */
  const [liveLinks, setLiveLinks] = useState<number | null>(0);
  const trigger = useRef<HTMLElement | null>(null);
  /** The book whose Delete was pressed last: a slower read for an earlier one does not open its question. */
  const asking = useRef<string | null>(null);

  /** Reads the list; on failure shows why instead of an empty or stale list. */
  const load = useCallback(async (isLive: () => boolean = () => true) => {
    try {
      const store = getStore();
      const p = await store.listProjects();
      const bindings: Record<string, ProviderId> = {};
      for (const { id } of p) {
        const b = await store.getBinding(id);
        if (b) bindings[id] = b.provider;
      }
      if (isLive()) {
        setProjects(p);
        setLinked(bindings);
      }
    } catch (e) {
      console.error(e);
      if (!isLive()) return;
      setProjects(null);
      setStorageError(READ_FAILED);
    }
  }, []);

  useEffect(() => {
    let live = true;
    void load(() => live);
    return () => {
      live = false;
    };
  }, [load]);

  // Covers come after the list is shown, one book at a time (preflight F34); a book whose cover
  // cannot be read keeps its row as it is.
  const [covers, setCovers] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!projects) return;
    let live = true;
    void (async () => {
      for (const { id } of projects) {
        const url = await coverThumbnail(id).catch((e: unknown) => {
          console.error(e);
          return null;
        });
        if (!live) return;
        if (url) setCovers((was) => (was[id] === url ? was : { ...was, [id]: url }));
      }
    })();
    return () => {
      live = false;
    };
  }, [projects]);

  const create = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = title.trim();
    if (!trimmed) {
      setError('Give the book a title first.');
      return;
    }
    setError(null);
    setStorageError(null);
    askToKeepStorage();
    try {
      const m = await getStore().createProject(trimmed, kind);
      navigate(bookHref(m.id));
    } catch (err) {
      console.error(err);
      setStorageError(SAVE_FAILED);
    }
  };

  /**
   * Opens the delete question once it is known how many of the book's shared links still work, as
   * its records say (a read; nothing asked of Google or Microsoft), so that the warning is in the
   * question from its first paint (F23, final review I1).
   */
  const askDelete = async (p: ProjectSummary, from: HTMLElement) => {
    trigger.current = from;
    asking.current = p.id;
    let n: number | null;
    try {
      n = (await getStore().listShares(p.id)).filter(hasActiveLink).length;
    } catch (e) {
      console.error('Could not read the shared links of a book.', e instanceof Error ? e.name : typeof e);
      n = null;
    }
    if (asking.current !== p.id) return;
    setLiveLinks(n);
    setPending(p);
  };

  const closeDialog = () => {
    asking.current = null;
    setPending(null);
    trigger.current?.focus();
  };

  const confirmDelete = async () => {
    if (!pending) return;
    setStorageError(null);
    try {
      // A sync pass of the book may still be running (the writer just left it): let it end first,
      // or it would write the book's files back after the delete.
      await whenSyncIdle();
      await getStore().deleteProject(pending.id);
      // What this device kept for the book beside it goes too (Task 10 M6, final review M17).
      forgetNoteDrafts(pending.id);
      setAskNotesOn(pending.id, false);
      forgetExportChoices(pending.id);
      forgetPins(pending.id);
    } catch (err) {
      console.error(err);
      setStorageError(SAVE_FAILED);
      closeDialog();
      return;
    }
    asking.current = null;
    setPending(null);
    await load();
    document.getElementById('book-title')?.focus();
  };

  return (
    <main className="home">
      <div className="home-top">
        <div className="home-head">
          <h1>
            <BrandMark />
            Inkcomplete
          </h1>
          <p>Every book starts unfinished.</p>
        </div>
        <ExternalLink href={`${import.meta.env.BASE_URL}manual/`} className="home-manual">
          <HelpIcon />
          Manual
        </ExternalLink>
      </div>
      {/* The books come first; starting a new one comes after them (step 6b). */}
      {projects && projects.length === 0 && <p className="muted">No books on this device yet.</p>}
      {projects && projects.length > 0 && (
        <ul className="books">
          {projects.map((p) => (
            <li key={p.id} className={covers[p.id] ? 'has-cover' : undefined}>
              {covers[p.id] && (
                // The link beside it opens the book; a click on the cover does too.
                <img className="book-cover" src={covers[p.id]} alt={p.title} onClick={() => navigate(bookHref(p.id))} />
              )}
              <a href={bookHref(p.id)}>
                <span className="book-name">{p.title}</span>
                {p.kind === 'screenplay' && <span className="book-kind">Screenplay</span>}
                <span className="book-date">Edited {new Date(p.updated).toLocaleDateString()}</span>
              </a>
              <button
                type="button"
                aria-label={`Delete ${p.title}`}
                onClick={(e) => void askDelete(p, e.currentTarget)}
              >
                Delete
              </button>
            </li>
          ))}
        </ul>
      )}
      <h2 className="home-section">Start a new book</h2>
      <div className="home-panel">
        <form onSubmit={create} className="new-book" noValidate>
          <div className="field">
            <label htmlFor="book-title">Book title</label>
            <input
              id="book-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              aria-describedby={error ? 'book-title-error' : undefined}
            />
          </div>
          <fieldset className="book-kind-choice">
            <legend>What are you writing?</legend>
            <label>
              <input type="radio" name="book-kind" checked={kind === 'novel'} onChange={() => setKind('novel')} />A novel
            </label>
            <label>
              <input type="radio" name="book-kind" checked={kind === 'screenplay'} onChange={() => setKind('screenplay')} />A screenplay
            </label>
          </fieldset>
          <button type="submit" className="btn-primary">
            Create book
          </button>
        </form>
        <div className="open-book">
          <OpenBook onAdded={load} />
          <a href={OPEN_FROM_STORAGE_HREF} className="button-link">
            Open a book from storage
          </a>
          <a href={settingsHref()} className="button-link">
            Settings
          </a>
        </div>
        {error && (
          <p role="alert" id="book-title-error" className="error">
            {error}
          </p>
        )}
        {storageError && (
          <p role="alert" className="error">
            {storageError}
          </p>
        )}
      </div>
      {pending && (
        <ConfirmDialog
          text={
            `Delete “${pending.title}”? This removes it from this device and cannot be undone.` +
            (linked[pending.id]
              ? ` Its copy in ${COPY_IN[linked[pending.id]!] ?? 'its storage'} is left as it is, but changes not yet saved there are lost with the book.`
              : '')
          }
          note={liveLinks === null ? LINKS_UNKNOWN_TEXT : liveLinksText(liveLinks) || undefined}
          cancelFirst={liveLinks !== 0}
          confirmLabel="Delete book"
          onConfirm={confirmDelete}
          onCancel={closeDialog}
        />
      )}
      <footer className="home-footer">
        <span>
          By <ExternalLink href="https://github.com/QAnders">QAnders</ExternalLink>
          <span aria-hidden="true"> · </span>
          <ExternalLink href={COFFEE_URL}>Buy me a coffee</ExternalLink>
          <br />
          Claude built most of this... Claude built himself in too. If you don't write, Claude might.
        </span>
        <span className="home-footer-links">
          <ExternalLink href={`${import.meta.env.BASE_URL}about/`}>About</ExternalLink>
          <span aria-hidden="true"> · </span>
          <ExternalLink href={`${import.meta.env.BASE_URL}privacy.html`}>Privacy</ExternalLink>
        </span>
      </footer>
    </main>
  );
}
