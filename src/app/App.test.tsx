import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from './App';
import { setStore } from './store';
import { resetProject } from './useProject';
import { ProjectStore, StorageUnavailableError } from '../store/projectStore';
import { MemoryProvider } from '../storage/memoryProvider';
import { linkProject } from '../sync/syncEngine';
import { requestSync, startSync, whenSyncIdle } from '../sync/syncScheduler';

let n = 0;
let store: ProjectStore;

beforeEach(async () => {
  store = new ProjectStore(`app-test-${Date.now()}-${n++}`);
  await store.open();
  setStore(store);
  location.hash = '';
  resetProject();
});

afterEach(() => {
  cleanup();
  setStore(null);
  vi.restoreAllMocks();
});

describe('App', () => {
  it('shows the name and tagline', async () => {
    render(<App />);
    expect(await screen.findByText('No books on this device yet.')).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Inkcomplete' })).toBeVisible();
    expect(screen.getByText('Every book starts unfinished.')).toBeVisible();
  });

  it('creates a book and opens it', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.type(await screen.findByLabelText('Book title'), 'The Salt Road');
    await user.click(screen.getByRole('button', { name: 'Create book' }));
    expect(await screen.findByRole('navigation', { name: 'Binder' })).toBeVisible();
    expect(screen.getByRole('main')).toBeVisible();
    expect(screen.getByRole('complementary', { name: 'Inspector' })).toBeVisible();
    expect(screen.getByRole('heading', { name: 'The Salt Road' })).toBeVisible();
    expect(screen.getByText('Saved on this device')).toBeVisible();
    expect(location.hash).toMatch(/^#\/p\/[a-z0-9]{12}$/);
  });

  it('shows the view tabs on book views only, and switches between them', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.type(await screen.findByLabelText('Book title'), 'Tabs');
    await user.click(screen.getByRole('button', { name: 'Create book' }));
    const views = await screen.findByRole('navigation', { name: 'Views' });
    expect(within(views).getByRole('link', { name: 'Write' })).toHaveAttribute('aria-current', 'page');
    const id = location.hash.replace('#/p/', '');
    await user.click(within(views).getByRole('link', { name: /corkboard/i }));
    expect(await screen.findByRole('heading', { name: 'Make a Scene corkboard' })).toBeVisible();
    expect(screen.queryByRole('navigation', { name: 'Binder' })).toBeNull();
    expect(within(screen.getByRole('navigation', { name: 'Views' })).getByRole('link', { name: /corkboard/i })).toHaveAttribute('aria-current', 'page');
    await user.click(within(screen.getByRole('navigation', { name: 'Views' })).getByRole('link', { name: /storylines/i }));
    expect(await screen.findByRole('heading', { name: 'Plotris storylines' })).toBeVisible();
    expect(location.hash).toBe(`#/p/${id}/plot`);
    await user.click(within(screen.getByRole('navigation', { name: 'Views' })).getByRole('link', { name: 'Procrastinote notes' }));
    const notes = await screen.findByRole('heading', { level: 2, name: 'Procrastinote notes' });
    expect(notes).toHaveTextContent('Procrastinote · notes');
    expect(notes.nextElementSibling).toHaveTextContent('Feels like work. Isn’t writing.');
    expect(location.hash).toBe(`#/p/${id}/notes`);
    expect(within(screen.getByRole('navigation', { name: 'Views' })).getByRole('link', { name: 'Procrastinote notes' })).toHaveAttribute('aria-current', 'page');
    // Filters in the query keep the page, and the tab, current (D13).
    location.hash = `#/p/${id}/notes?show=trash&q=a%26b`;
    await waitFor(() => expect(location.hash).toBe(`#/p/${id}/notes?show=trash&q=a%26b`));
    expect(await screen.findByRole('heading', { level: 2, name: 'Procrastinote notes' })).toBeVisible();
    expect(within(screen.getByRole('navigation', { name: 'Views' })).getByRole('link', { name: 'Procrastinote notes' })).toHaveAttribute('aria-current', 'page');
    location.hash = `#/p/${id}/storage`;
    await waitFor(() => expect(screen.queryByRole('navigation', { name: 'Views' })).toBeNull());
    expect(screen.getByRole('link', { name: 'Settings' })).toBeVisible();
    location.hash = `#/p/${id}`;
    expect(await screen.findByRole('navigation', { name: 'Binder' })).toBeVisible();
  });

  it('asks the browser to keep this device\'s storage when a book is created', async () => {
    const persist = vi.fn().mockResolvedValue(false);
    Object.defineProperty(navigator, 'storage', { value: { persist }, configurable: true });
    try {
      const user = userEvent.setup();
      render(<App />);
      await user.type(await screen.findByLabelText('Book title'), 'Kept');
      await user.click(screen.getByRole('button', { name: 'Create book' }));
      await screen.findByRole('navigation', { name: 'Binder' });
      expect(persist).toHaveBeenCalledTimes(1);
    } finally {
      delete (navigator as { storage?: unknown }).storage;
    }
  });

  it('creates the book even where storage.persist is missing or fails', async () => {
    Object.defineProperty(navigator, 'storage', { value: { persist: () => Promise.reject(new Error('no')) }, configurable: true });
    try {
      const user = userEvent.setup();
      render(<App />);
      await user.type(await screen.findByLabelText('Book title'), 'Kept');
      await user.click(screen.getByRole('button', { name: 'Create book' }));
      expect(await screen.findByRole('navigation', { name: 'Binder' })).toBeVisible();
    } finally {
      delete (navigator as { storage?: unknown }).storage;
    }
  });

  it('asks what is being written: a novel by default, or a screenplay, which opens on its Script tab', async () => {
    const user = userEvent.setup();
    render(<App />);
    const choice = await screen.findByRole('group', { name: 'What are you writing?' });
    expect(within(choice).getByRole('radio', { name: 'A novel' })).toBeChecked();
    expect(within(choice).getByRole('radio', { name: 'A screenplay' })).not.toBeChecked();
    await user.type(screen.getByLabelText('Book title'), 'Harbour Lights');
    await user.click(within(choice).getByRole('radio', { name: 'A screenplay' }));
    await user.click(screen.getByRole('button', { name: 'Create book' }));
    const views = await screen.findByRole('navigation', { name: 'Views' });
    expect(within(views).getByRole('link', { name: 'Script' })).toHaveAttribute('aria-current', 'page');
    expect(within(views).queryByRole('link', { name: 'Write' })).toBeNull();
    const [book] = await store.listProjects();
    expect(book).toMatchObject({ title: 'Harbour Lights', kind: 'screenplay' });
    // Markdown and Word files are prose: a screenplay offers no manuscript import (D10)
    expect(screen.queryByText('Import a manuscript')).toBeNull();
  });

  it('shows Screenplay under a screenplay’s title in the book list, and nothing more under a novel’s', async () => {
    await store.createProject('The Salt Road', 'novel');
    await store.createProject('Harbour Lights', 'screenplay');
    render(<App />);
    expect(await screen.findByRole('link', { name: /Harbour Lights/ })).toHaveTextContent(/^Harbour LightsScreenplayEdited/);
    expect(screen.getByRole('link', { name: /The Salt Road/ })).not.toHaveTextContent('Screenplay');
  });

  it('lists existing books with title and last-edited date', async () => {
    const m = await store.createProject('The Salt Road', 'novel');
    const [summary] = await store.listProjects();
    render(<App />);
    const link = await screen.findByRole('link', { name: /The Salt Road/ });
    expect(link).toHaveAttribute('href', `#/p/${m.id}`);
    expect(link).toHaveTextContent(`Edited ${new Date(summary!.updated).toLocaleDateString()}`);
  });

  it('refuses an empty title', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.type(await screen.findByLabelText('Book title'), '   ');
    await user.click(screen.getByRole('button', { name: 'Create book' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Give the book a title first.');
    expect(await store.listProjects()).toEqual([]);
    expect(location.hash).toBe('');
  });

  it('deleting a book asks for confirmation in the page, then removes it', async () => {
    const confirm = vi.spyOn(window, 'confirm');
    await store.createProject('The Salt Road', 'novel');
    await store.createProject('Other', 'novel');
    const user = userEvent.setup();
    render(<App />);
    const trigger = await screen.findByRole('button', { name: 'Delete The Salt Road' });
    await user.click(trigger);
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog).toHaveTextContent('Delete “The Salt Road”? This removes it from this device and cannot be undone.');
    await waitFor(() => expect(dialog).toContainElement(document.activeElement as HTMLElement));
    await user.click(within(dialog).getByRole('button', { name: 'Delete book' }));
    await waitFor(() => expect(screen.queryByRole('link', { name: /The Salt Road/ })).toBeNull());
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('link', { name: /Other/ })).toBeVisible();
    expect((await store.listProjects()).map((p) => p.title)).toEqual(['Other']);
    expect(confirm).not.toHaveBeenCalled();
  });

  it('deleting a book also forgets its note drafts, its Include the notes tick, its export choices and its pinned panels on this device; other books keep theirs (Task 10 M6, final review M17)', async () => {
    const gone = await store.createProject('The Salt Road', 'novel');
    const other = await store.createProject('Other', 'novel');
    localStorage.setItem(`inkcomplete:note-draft:${gone.id}:reply:abc`, 'half a reply');
    localStorage.setItem(`inkcomplete:ask-notes:${gone.id}`, 'on');
    localStorage.setItem(`inkcomplete:note-draft:${other.id}:reply:abc`, 'kept');
    localStorage.setItem(`inkcomplete:ask-notes:${other.id}`, 'on');
    // The export choices, with the author's name (final review M9).
    localStorage.setItem(`inkcomplete-export-${gone.id}`, '{"author":"A. Writer"}');
    localStorage.setItem(`inkcomplete-export-${other.id}`, '{"author":"Kept"}');
    // Its pinned Sideworld panels (sideworld-menu review).
    localStorage.setItem(`inkcomplete.pins.${gone.id}`, '[{"id":"e1","x":10,"y":10}]');
    localStorage.setItem(`inkcomplete.pins.${other.id}`, '[{"id":"e2","x":10,"y":10}]');
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole('button', { name: 'Delete The Salt Road' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete book' }));
    await waitFor(() => expect(screen.queryByRole('link', { name: /The Salt Road/ })).toBeNull());
    expect(localStorage.getItem(`inkcomplete:note-draft:${gone.id}:reply:abc`)).toBeNull();
    expect(localStorage.getItem(`inkcomplete:ask-notes:${gone.id}`)).toBeNull();
    expect(localStorage.getItem(`inkcomplete:note-draft:${other.id}:reply:abc`)).toBe('kept');
    expect(localStorage.getItem(`inkcomplete:ask-notes:${other.id}`)).toBe('on');
    expect(localStorage.getItem(`inkcomplete-export-${gone.id}`)).toBeNull();
    expect(localStorage.getItem(`inkcomplete-export-${other.id}`)).toBe('{"author":"Kept"}');
    expect(localStorage.getItem(`inkcomplete.pins.${gone.id}`)).toBeNull();
    expect(localStorage.getItem(`inkcomplete.pins.${other.id}`)).toBe('[{"id":"e2","x":10,"y":10}]');
  });

  it('the delete dialog of a linked book says the copy in storage stays, and unsaved changes go', async () => {
    const m = await store.createProject('The Salt Road', 'novel');
    await linkProject(store, new MemoryProvider(new Map(), 'gdrive'), m.id);
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole('button', { name: 'Delete The Salt Road' }));
    expect(await screen.findByRole('dialog')).toHaveTextContent(
      'Delete “The Salt Road”? This removes it from this device and cannot be undone. Its copy in Google Drive is left as it is, but changes not yet saved there are lost with the book.',
    );
  });

  it('the delete dialog of a book with shared links that still work says deleting does not remove them (preflight F23)', async () => {
    const m = await store.createProject('The Salt Road', 'novel');
    const at = '2026-12-01T10:00:00.000Z';
    const link = (n: number, over: Record<string, unknown> = {}) => ({
      id: `share000000${n}`,
      what: { kind: 'book' as const },
      title: 'The Salt Road',
      where: 'gdocs' as const,
      access: 'view' as const,
      link: `https://docs.google.com/document/d/doc${n}/edit`,
      remoteId: `doc${n}`,
      permissionId: 'anyoneWithLink',
      fileName: 'The Salt Road.docx',
      options: { sceneTitles: false, notes: false, paper: 'a4' as const, cover: false },
      sharedAt: at,
      updatedAt: at,
      linkCreatedAt: at,
      accessChangedAt: at,
      stoppedAt: null,
      copyDeletedAt: null,
      removedAt: null,
      ...over,
    });
    await store.saveShare(m.id, link(1));
    // A stopped link is not counted.
    await store.saveShare(m.id, link(2, { stoppedAt: '2026-12-02T10:00:00.000Z' }));
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole('button', { name: 'Delete The Salt Road' }));
    // Final review I1: the sentence is there from the dialog's first render, describes it, and focus starts on Cancel.
    const one = 'This book has 1 shared link that still works. Deleting the book does not remove it. To remove it first, choose Cancel, open the book and choose Sharing.';
    const ask = await screen.findByRole('dialog', { name: 'Delete “The Salt Road”? This removes it from this device and cannot be undone.' });
    expect(ask).toHaveAccessibleDescription(one);
    expect(within(ask).getByRole('button', { name: 'Cancel' })).toHaveFocus();
    await user.click(within(ask).getByRole('button', { name: 'Cancel' }));
    await store.saveShare(m.id, link(3));
    await user.click(screen.getByRole('button', { name: 'Delete The Salt Road' }));
    expect(await screen.findByRole('dialog')).toHaveAccessibleDescription(
      'This book has 2 shared links that still work. Deleting the book does not remove them. To remove them first, choose Cancel, open the book and choose Sharing.',
    );
  });

  it('the delete question of a book whose links work: Enter pressed the moment it opens does not delete the book (final review I1)', async () => {
    const m = await store.createProject('The Salt Road', 'novel');
    const at = '2026-12-01T10:00:00.000Z';
    await store.saveShare(m.id, {
      id: 'share0000001',
      what: { kind: 'book' },
      title: 'The Salt Road',
      where: 'gdocs',
      access: 'view',
      link: 'https://docs.google.com/document/d/doc1/edit',
      remoteId: 'doc1',
      permissionId: 'anyoneWithLink',
      fileName: 'The Salt Road.docx',
      options: { sceneTitles: false, notes: false, paper: 'a4', cover: false },
      sharedAt: at,
      updatedAt: at,
      linkCreatedAt: at,
      accessChangedAt: at,
      stoppedAt: null,
      copyDeletedAt: null,
      removedAt: null,
    });
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole('button', { name: 'Delete The Salt Road' }));
    await screen.findByRole('dialog');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByRole('button', { name: 'Delete The Salt Road' })).toBeInTheDocument();
    expect((await store.listProjects()).map((p) => p.title)).toEqual(['The Salt Road']);
  });

  it('the delete question says so when the list of shared links could not be read, and starts on Cancel (final review I1)', async () => {
    await store.createProject('The Salt Road', 'novel');
    vi.spyOn(store, 'listShares').mockRejectedValueOnce(new Error('unreadable'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole('button', { name: 'Delete The Salt Road' }));
    const ask = await screen.findByRole('dialog');
    expect(ask).toHaveAccessibleDescription(
      'Inkcomplete could not check whether this book has shared links that still work. If it has any, deleting the book does not remove them.',
    );
    expect(within(ask).getByRole('button', { name: 'Cancel' })).toHaveFocus();
  });

  it('the delete dialog of a book with no working link says nothing of sharing', async () => {
    await store.createProject('The Salt Road', 'novel');
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole('button', { name: 'Delete The Salt Road' }));
    expect(await screen.findByRole('dialog')).not.toHaveTextContent('shared link');
  });

  it('the delete dialog names S3 storage for a book kept there, and a storage this version does not know plainly', async () => {
    const m = await store.createProject('The Salt Road', 'novel');
    await linkProject(store, new MemoryProvider(new Map(), 's3'), m.id);
    const n = await store.createProject('Later Book', 'novel');
    await store.setBinding(n.id, 'dropbox' as never, { id: 'later', title: 'Later Book' });
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole('button', { name: 'Delete The Salt Road' }));
    expect(await screen.findByRole('dialog')).toHaveTextContent(
      'Delete “The Salt Road”? This removes it from this device and cannot be undone. Its copy in your S3 storage is left as it is, but changes not yet saved there are lost with the book.',
    );
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    await user.click(await screen.findByRole('button', { name: 'Delete Later Book' }));
    expect(await screen.findByRole('dialog')).toHaveTextContent('Its copy in its storage is left as it is');
  });

  it('deleting a book while its last sync pass is still running does not bring it back', async () => {
    const m = await store.createProject('The Salt Road', 'novel');
    await store.createScene(m.id, null, 'One');
    const provider = new MemoryProvider(new Map(), 'gdrive');
    await linkProject(store, provider, m.id);
    const stop = startSync(m.id, provider);
    await whenSyncIdle();
    let release!: () => void;
    let held = false;
    const gate = new Promise<void>((r) => (release = r));
    const list = provider.list.bind(provider);
    const spy = vi.spyOn(provider, 'list').mockImplementation(async (r) => {
      spy.mockRestore();
      held = true;
      await gate;
      return list(r);
    });
    requestSync('now');
    await vi.waitFor(() => expect(held).toBe(true));
    stop(); // the writer left the book; its pass goes on
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole('button', { name: 'Delete The Salt Road' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete book' }));
    release();
    await waitFor(() => expect(screen.queryByRole('link', { name: /The Salt Road/ })).toBeNull());
    await whenSyncIdle();
    expect(await store.listProjects()).toEqual([]);
    expect(await store.db.files.where('projectId').equals(m.id).count()).toBe(0);
  });

  it('says so when the books cannot be read, instead of claiming there are none', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(store, 'listProjects').mockRejectedValue(new Error('broken'));
    render(<App />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not read your books from this device.');
    expect(screen.queryByText('No books on this device yet.')).toBeNull();
  });

  it('says so when a book cannot be created, and stays on the home screen', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(store, 'createProject').mockRejectedValue(new Error('QuotaExceededError'));
    const user = userEvent.setup();
    render(<App />);
    await user.type(await screen.findByLabelText('Book title'), 'Too Big');
    await user.click(screen.getByRole('button', { name: 'Create book' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not save on this device. Your browser may be out of space or blocking storage.',
    );
    expect(location.hash).toBe('');
    expect(screen.getByText('No books on this device yet.')).toBeVisible();
  });

  it('says so when a book cannot be deleted, closes the dialog and keeps the book listed', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await store.createProject('The Salt Road', 'novel');
    vi.spyOn(store, 'deleteProject').mockRejectedValue(new Error('blocked'));
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole('button', { name: 'Delete The Salt Road' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete book' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not save on this device. Your browser may be out of space or blocking storage.',
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('link', { name: /The Salt Road/ })).toBeVisible();
  });

  it('Escape cancels the dialog and returns focus to the trigger', async () => {
    await store.createProject('The Salt Road', 'novel');
    const user = userEvent.setup();
    render(<App />);
    const trigger = await screen.findByRole('button', { name: 'Delete The Salt Road' });
    await user.click(trigger);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(trigger).toHaveFocus();
    expect(await store.listProjects()).toHaveLength(1);
  });

  it('Cancel keeps the book', async () => {
    await store.createProject('The Salt Road', 'novel');
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole('button', { name: 'Delete The Salt Road' }));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(await store.listProjects()).toHaveLength(1);
  });

  it('shows a storage message when the store cannot open', async () => {
    vi.spyOn(store, 'open').mockRejectedValue(new StorageUnavailableError());
    render(<App />);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This browser is blocking on-device storage, so nothing you write here can be saved.',
    );
    expect(screen.getByRole('heading', { name: 'Inkcomplete' })).toBeVisible();
    expect(screen.getByText('Every book starts unfinished.')).toBeVisible();
  });

  it('shows the name and tagline while the store opens', async () => {
    let open!: () => void;
    vi.spyOn(store, 'open').mockReturnValue(new Promise<void>((r) => (open = r)));
    render(<App />);
    expect(screen.getByRole('heading', { name: 'Inkcomplete' })).toBeVisible();
    expect(screen.getByText('Every book starts unfinished.')).toBeVisible();
    open();
    expect(await screen.findByText('No books on this device yet.')).toBeVisible();
  });

  it('says so when the book is not on this device, and links back', async () => {
    location.hash = '#/p/aaaaaaaaaaaa';
    render(<App />);
    expect(await screen.findByText('This book is not on this device.')).toBeVisible();
    expect(screen.getByRole('link', { name: 'All books' })).toHaveAttribute('href', '#/');
  });

  it('follows back and forward through hash changes', async () => {
    const m = await store.createProject('The Salt Road', 'novel');
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole('link', { name: /The Salt Road/ }));
    expect(await screen.findByRole('navigation', { name: 'Binder' })).toBeVisible();
    expect(location.hash).toBe(`#/p/${m.id}`);
    await user.click(screen.getByRole('link', { name: 'All books' }));
    expect(await screen.findByLabelText('Book title')).toBeVisible();
  });
});
