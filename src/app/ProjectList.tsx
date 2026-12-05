import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import ConfirmDialog from './ConfirmDialog';
import { askToKeepStorage, getStore } from './store';
import { OpenBook } from './ImportExport';
import { bookHref, navigate } from './router';
import type { ProjectSummary } from '../store/projectStore';

export default function ProjectList() {
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [title, setTitle] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<ProjectSummary | null>(null);
  const trigger = useRef<HTMLElement | null>(null);

  const refresh = useCallback(async () => {
    setProjects(await getStore().listProjects());
  }, []);

  useEffect(() => {
    let live = true;
    getStore()
      .listProjects()
      .then((p) => live && setProjects(p));
    return () => {
      live = false;
    };
  }, []);

  const create = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = title.trim();
    if (!trimmed) {
      setError('Give the book a title first.');
      return;
    }
    setError(null);
    askToKeepStorage();
    const m = await getStore().createProject(trimmed, 'novel');
    navigate(bookHref(m.id));
  };

  const closeDialog = () => {
    setPending(null);
    trigger.current?.focus();
  };

  const confirmDelete = async () => {
    if (!pending) return;
    await getStore().deleteProject(pending.id);
    setPending(null);
    await refresh();
    document.getElementById('book-title')?.focus();
  };

  return (
    <main className="home">
      <h1>Inkcomplete</h1>
      <p>Every book starts unfinished.</p>
      <form onSubmit={create} className="new-book" noValidate>
        <label htmlFor="book-title">Book title</label>
        <input
          id="book-title"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          aria-describedby={error ? 'book-title-error' : undefined}
        />
        <button type="submit">Create book</button>
      </form>
      <OpenBook onAdded={refresh} />
      {error && (
        <p role="alert" id="book-title-error" className="error">
          {error}
        </p>
      )}
      {projects && projects.length === 0 && <p>No books on this device yet.</p>}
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
