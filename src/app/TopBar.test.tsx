import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { freshStore, openApp } from './testing';
import { bookHref, settingsHref, storageHref } from './router';
import { resetSettingsForTests } from '../settings/settings';
import { resetVaultForTests } from '../vault/vault';
import type { ProjectStore } from '../store/projectStore';

vi.mock('../vault/params', () => ({ PBKDF2_ITERATIONS: 1000 }));

let store: ProjectStore;
let pid: string;

beforeEach(async () => {
  await resetSettingsForTests();
  await resetVaultForTests();
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
});
afterEach(() => {
  cleanup();
  location.hash = '';
});

const header = async () => within(await screen.findByRole('banner'));

describe('book header (step 6b)', () => {
  it('holds All books, the title, the five tools, Settings and the save status; Export, Import and Storage are not in it', async () => {
    openApp(bookHref(pid));
    const top = await header();
    const views = top.getByRole('navigation', { name: 'Views' });
    expect(within(views).getAllByRole('link').map((a) => a.textContent)).toEqual([
      'Write',
      'Make a Scene · corkboard',
      'Plotris · storylines',
      'Rule the World · world building',
      'Procrastinote · notes',
    ]);
    expect(within(views).getByRole('link', { name: 'Write' })).toHaveAttribute('aria-current', 'page');
    expect(top.getByRole('link', { name: 'All books' })).toHaveAttribute('href', '#/');
    expect(top.getByRole('heading', { level: 1, name: 'The Salt Road' })).toBeInTheDocument();
    expect(top.getByRole('link', { name: 'Settings' })).toHaveAttribute('href', settingsHref(pid));
    expect(top.queryByRole('button', { name: 'Export (save a copy)' })).toBeNull();
    expect(top.queryByLabelText('Import a manuscript')).toBeNull();
    expect(top.queryByRole('link', { name: 'Storage' })).toBeNull();
  });

  it('the save status is a link to the book’s storage screen', async () => {
    openApp(bookHref(pid));
    const status = await (await header()).findByRole('link', { name: 'Saved on this device' });
    expect(status).toHaveAttribute('href', storageHref(pid));
    expect(status).toHaveClass('topbar-status');
    await userEvent.click(status);
    expect(await screen.findByRole('heading', { level: 1, name: 'Where this book is kept' })).toBeInTheDocument();
  });

  it('the save status leads to storage on the other views and on the storage screen too', async () => {
    for (const hash of [bookHref(pid, { view: 'corkboard' }), storageHref(pid)]) {
      openApp(hash);
      expect(await (await header()).findByRole('link', { name: 'Saved on this device' })).toHaveAttribute('href', storageHref(pid));
      cleanup();
    }
  });
});

describe('Export and Import in the Write left column (step 6b)', () => {
  it('a novel: Export and Import a manuscript come right after Sideworld, in the binder', async () => {
    openApp(bookHref(pid));
    const binder = await screen.findByRole('navigation', { name: 'Binder' });
    const sideworld = within(binder).getByRole('heading', { name: /Sideworld/ });
    const exportButton = within(binder).getByRole('button', { name: 'Export (save a copy)' });
    const importInput = within(binder).getByLabelText('Import a manuscript');
    expect(sideworld.compareDocumentPosition(exportButton) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(exportButton.compareDocumentPosition(importInput) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Word, Markdown, the e-book, the printed book (step 9) and the zip.
    await userEvent.click(exportButton);
    const menu = screen.getByRole('menu', { name: 'Export' });
    expect(within(menu).getAllByRole('menuitem').map((b) => b.textContent)).toEqual([
      'Word document (.docx)',
      'Markdown (.md)',
      'E-book (.epub)',
      'Printed book (PDF)',
      'Book as a zip file',
    ]);
    // Only one of each on the page.
    expect(screen.getAllByRole('button', { name: 'Export (save a copy)' })).toHaveLength(1);
    expect(screen.getAllByLabelText('Import a manuscript')).toHaveLength(1);
  });

  it('the foot links: Export says what it does, and Book details, Find, Export and Trash each carry a hidden icon', async () => {
    openApp(bookHref(pid));
    const binder = await screen.findByRole('navigation', { name: 'Binder' });
    const details = within(binder).getByRole('link', { name: 'Book details' });
    const find = within(binder).getByRole('link', { name: 'Find and replace' });
    const exportButton = within(binder).getByRole('button', { name: 'Export (save a copy)' });
    const trash = within(binder).getByRole('link', { name: /^Trash/ });
    expect(exportButton.textContent).toBe('Export (save a copy)');
    expect(details.textContent).toBe('Book details');
    for (const control of [details, find, exportButton, trash]) {
      const icons = control.querySelectorAll('svg.foot-icon');
      expect(icons).toHaveLength(1);
      expect(icons[0]).toHaveAttribute('aria-hidden', 'true');
      expect(icons[0]).toHaveAttribute('width', '14');
    }
  });

  it('a screenplay: Export (with its own menu) and Import a Fountain file', async () => {
    const sid = (await store.createProject('Harbour Lights', 'screenplay')).id;
    openApp(bookHref(sid));
    const binder = await screen.findByRole('navigation', { name: 'Binder' });
    await userEvent.click(within(binder).getByRole('button', { name: 'Export (save a copy)' }));
    expect(within(screen.getByRole('menu', { name: 'Export' })).getAllByRole('menuitem').map((b) => b.textContent)).toEqual([
      'PDF',
      'Final Draft (.fdx)',
      'Fountain (.fountain)',
      'Book as a zip file',
    ]);
    expect(within(binder).getByLabelText('Import a Fountain file')).toBeInTheDocument();
    expect(screen.queryByLabelText('Import a manuscript')).toBeNull();
  });

  it('the other views have no Export or Import', async () => {
    for (const view of ['corkboard', 'plot', 'notes'] as const) {
      openApp(bookHref(pid, { view }));
      await screen.findByRole('navigation', { name: 'Views' });
      await waitFor(() => expect(document.querySelector('.topbar-status')).not.toBeNull());
      expect(screen.queryByRole('button', { name: 'Export (save a copy)' })).toBeNull();
      expect(screen.queryByLabelText('Import a manuscript')).toBeNull();
      cleanup();
    }
  });
});

describe('Storage from Settings (step 6b)', () => {
  it('Settings opened from a book has a Storage section leading to the book’s storage screen', async () => {
    openApp(settingsHref(pid));
    const section = await screen.findByRole('region', { name: 'Storage' });
    const link = within(section).getByRole('link', { name: 'Where this book is kept' });
    expect(link).toHaveAttribute('href', storageHref(pid));
    await userEvent.click(link);
    expect(await screen.findByRole('heading', { level: 1, name: 'Where this book is kept' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to the book' })).toHaveAttribute('href', bookHref(pid));
  });

  it('Settings opened from the home page has no Storage section', async () => {
    openApp(settingsHref());
    await screen.findByRole('heading', { level: 1, name: 'Settings' });
    expect(screen.queryByRole('region', { name: 'Storage' })).toBeNull();
  });
});
