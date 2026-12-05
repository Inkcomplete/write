import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { getStore } from './store';
import { bookHref, navigate } from './router';
import type { ProjectSummary } from '../store/projectStore';

function ConfirmDelete({ title, onConfirm, onCancel }: { title: string; onConfirm(): void; onCancel(): void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector<HTMLButtonElement>('button')?.focus();
  }, []);
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      onCancel();
    } else if (e.key === 'Tab') {
      const buttons = ref.current!.querySelectorAll<HTMLButtonElement>('button');
      const first = buttons[0]!;
      const last = buttons[buttons.length - 1]!;
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  };
  return (
    <div className="dialog-backdrop">
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby="delete-text"
        className="dialog"
        onKeyDown={onKeyDown}
      >
        <p id="delete-text">{`Delete “${title}”? This removes it from this device and cannot be undone.`}</p>
        <div className="dialog-actions">
          <button type="button" onClick={onConfirm}>
            Delete book
          </button>
          <button type="button" onClick={onCancel}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}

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
      {pending && <ConfirmDelete title={pending.title} onConfirm={confirmDelete} onCancel={closeDialog} />}
    </main>
  );
}
