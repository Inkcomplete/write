import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import BrandMark from './BrandMark';
import ConfirmDialog from './ConfirmDialog';
import { askToKeepStorage, getStore } from './store';
import { OpenBook } from './ImportExport';
import { OPEN_FROM_STORAGE_HREF, bookHref, navigate } from './router';
import type { ProjectSummary } from '../store/projectStore';

const SAVE_FAILED = 'Could not save on this device. Your browser may be out of space or blocking storage.';
const READ_FAILED = 'Could not read your books from this device.';

export default function ProjectList() {
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [title, setTitle] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<ProjectSummary | null>(null);
  const [storageError, setStorageError] = useState<string | null>(null);
  const trigger = useRef<HTMLElement | null>(null);

  /** Reads the list; on failure shows why instead of an empty or stale list. */
  const load = useCallback(async (isLive: () => boolean = () => true) => {
    try {
      const p = await getStore().listProjects();
      if (isLive()) setProjects(p);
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
      const m = await getStore().createProject(trimmed, 'novel');
      navigate(bookHref(m.id));
    } catch (err) {
      console.error(err);
      setStorageError(SAVE_FAILED);
    }
  };

  const closeDialog = () => {
    setPending(null);
    trigger.current?.focus();
  };

  const confirmDelete = async () => {
    if (!pending) return;
    setStorageError(null);
    try {
      await getStore().deleteProject(pending.id);
    } catch (err) {
      console.error(err);
      setStorageError(SAVE_FAILED);
      closeDialog();
      return;
    }
    setPending(null);
    await load();
    document.getElementById('book-title')?.focus();
  };

  return (
    <main className="home">
      <div className="home-head">
        <h1>
          <BrandMark />
          Inkcomplete
        </h1>
        <p>Every book starts unfinished.</p>
      </div>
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
          <button type="submit" className="btn-primary">
            Create book
          </button>
        </form>
        <div className="open-book">
          <OpenBook onAdded={load} />
          <a href={OPEN_FROM_STORAGE_HREF} className="button-link">
            Open a book from storage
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
      {projects && projects.length === 0 && <p className="muted">No books on this device yet.</p>}
      {projects && projects.length > 0 && (
        <ul className="books">
          {projects.map((p) => (
            <li key={p.id}>
              <a href={bookHref(p.id)}>
                <span className="book-name">{p.title}</span>
                <span className="book-date">Edited {new Date(p.updated).toLocaleDateString()}</span>
              </a>
              <button
                type="button"
                aria-label={`Delete ${p.title}`}
                onClick={(e) => {
                  trigger.current = e.currentTarget;
                  setPending(p);
                }}
              >
                Delete
              </button>
            </li>
          ))}
        </ul>
      )}
      {pending && (
        <ConfirmDialog
          text={`Delete “${pending.title}”? This removes it from this device and cannot be undone.`}
          confirmLabel="Delete book"
          onConfirm={confirmDelete}
          onCancel={closeDialog}
        />
      )}
      <footer className="home-footer">Claude built this. Claude built himself in. If you don't write, Claude might.</footer>
    </main>
  );
}
