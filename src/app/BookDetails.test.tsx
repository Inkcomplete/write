// Step 9, T5 (plan Task 1, the form half; preflight F1, F2, F14, F15, F16, F35, F36, F38, section F):
// Book details at #/p/<id>/details and its link in the left column.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { addScene, freshStore, openApp } from './testing';
import { flushPendingSave } from './autosave';
import { bookHref, detailsHref } from './router';
import { EXPORT_CHOICES_KEY_PREFIX } from './exportChoicesKey';
import { detailsOf } from '../project/details';
import type { ProjectStore } from '../store/projectStore';

const requestSync = vi.hoisted(() => vi.fn());
vi.mock('../sync/syncScheduler', async (importOriginal) => ({ ...(await importOriginal<typeof import('../sync/syncScheduler')>()), requestSync }));

let store: ProjectStore;
let pid: string;

beforeEach(async () => {
  localStorage.clear();
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
  await addScene(store, pid, null, 'Dawn', 'The river dropped.');
  requestSync.mockReset();
});

afterEach(async () => {
  cleanup();
  await flushPendingSave();
  vi.restoreAllMocks();
});

const binder = () => within(screen.getByRole('navigation', { name: /binder/i }));
const page = () => within(screen.getByRole('region', { name: 'Book details' }));
const projectJson = async () => (await store.listFiles(pid)).find((f) => f.path === 'project.json')!.text;
const details = async () => detailsOf(await store.loadManifest(pid));

async function openDetails() {
  openApp(detailsHref(pid));
  await screen.findByRole('heading', { level: 1, name: 'Book details' });
}

describe('the Book details link', () => {
  it('sits in a novel’s left column under Pictures and above Find and replace', async () => {
    openApp(bookHref(pid));
    await screen.findByRole('navigation', { name: /binder/i });
    const link = await binder().findByRole('link', { name: 'Book details' });
    expect(link).toHaveAttribute('href', `#/p/${pid}/details`);
    const links = binder()
      .getAllByRole('link')
      .map((a) => a.textContent);
    const at = links.indexOf('Book details');
    expect(links[at - 1]).toMatch(/^Pictures/);
    expect(links[at + 1]).toBe('Find and replace');
  });

  it('is marked as the current page on Book details', async () => {
    await openDetails();
    expect(binder().getByRole('link', { name: 'Book details' })).toHaveAttribute('aria-current', 'page');
  });

  it('is not offered for a screenplay, and the route shows no form there (F35)', async () => {
    const sp = (await store.createProject('Night Shift', 'screenplay')).id;
    await addScene(store, sp, null, 'INT. DINER - NIGHT', 'INT. DINER - NIGHT\n\nRain.');
    const before = (await store.listFiles(sp)).find((f) => f.path === 'project.json')!.text;
    openApp(detailsHref(sp));
    await screen.findByRole('navigation', { name: /binder/i });
    expect(binder().queryByRole('link', { name: 'Book details' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Book details' })).toBeNull();
    expect((await store.listFiles(sp)).find((f) => f.path === 'project.json')!.text).toBe(before);
  });
});

describe('the Book details page', () => {
  it('shows the heading, the intro and every field by its label; opening it writes nothing (F38)', async () => {
    const before = await projectJson();
    await openDetails();
    expect(page().getByText('What goes on the title page and into the e-book’s details. Saved in the book as you type.')).toBeVisible();
    for (const name of ['Title', 'Subtitle', 'Author', 'Language', 'Copyright notice', 'Dedication', 'About the author', 'Heading', 'Publisher', 'ISBN']) {
      expect(page().getByLabelText(name, { exact: true })).toBeVisible();
    }
    expect(page().getByLabelText('Title')).toHaveValue('The Salt Road');
    expect(page().getByText('Used for hyphenation and by e-readers and screen readers.')).toBeVisible();
    expect(page().getByText('Optional. If you have one, type it with or without hyphens.')).toBeVisible();
    expect(page().getByLabelText('Heading')).toHaveAttribute('placeholder', 'About the author');
    expect(page().getByRole('button', { name: 'Use the usual wording' })).toBeVisible();
    await new Promise((r) => setTimeout(r, 600));
    expect(await projectJson()).toBe(before);
    expect(requestSync).not.toHaveBeenCalled();
  });

  it('lists the languages of section F in order', async () => {
    await openDetails();
    const options = within(page().getByLabelText('Language')).getAllByRole('option').map((o) => o.textContent);
    expect(options).toEqual([
      'Not chosen',
      'English (United Kingdom)',
      'English (United States)',
      'Swedish',
      'Norwegian Bokmål',
      'Norwegian Nynorsk',
      'Danish',
      'Finnish',
      'German',
      'French',
      'Spanish',
      'Italian',
      'Portuguese',
      'Dutch',
      'Polish',
      'Other…',
    ]);
    expect(page().getByLabelText('Language')).toHaveValue('');
  });

  it('saves a detail as it is typed, keeps the typed text, and asks for a sync', async () => {
    const user = userEvent.setup();
    await openDetails();
    await user.type(page().getByLabelText('Subtitle'), 'A river story ');
    await waitFor(async () => expect((await details()).subtitle).toBe('A river story'));
    expect(page().getByLabelText('Subtitle')).toHaveValue('A river story ');
    expect(requestSync).toHaveBeenCalledWith('edit');
    await user.clear(page().getByLabelText('Subtitle'));
    await waitFor(async () => expect((await details()).subtitle).toBeUndefined());
    expect(await projectJson()).not.toContain('"details"');
  });

  it('keeps line breaks in the dedication', async () => {
    const user = userEvent.setup();
    await openDetails();
    await user.type(page().getByLabelText('Dedication'), 'For M.{Enter}And the river.');
    await waitFor(async () => expect((await details()).dedication).toBe('For M.\nAnd the river.'));
  });

  it('a field left saves at once', async () => {
    const user = userEvent.setup();
    await openDetails();
    await user.type(page().getByLabelText('Publisher'), 'Salt Press');
    await user.tab();
    await waitFor(async () => expect((await details()).publisher).toBe('Salt Press'));
  });

  it('renames the book; an empty title is refused with the existing sentence', async () => {
    const user = userEvent.setup();
    await openDetails();
    const title = page().getByLabelText('Title');
    await user.clear(title);
    expect(await page().findByText('Give the book a title first.')).toBeVisible();
    expect(title).toHaveAttribute('aria-invalid', 'true');
    await new Promise((r) => setTimeout(r, 600));
    expect((await store.loadManifest(pid)).title).toBe('The Salt Road');
    await user.type(title, 'The Salt Road Home');
    await waitFor(async () => expect((await store.loadManifest(pid)).title).toBe('The Salt Road Home'));
    expect((await store.listProjects()).find((p) => p.id === pid)!.title).toBe('The Salt Road Home');
    expect(page().queryByText('Give the book a title first.')).toBeNull();
    // The header follows.
    expect(await screen.findByRole('heading', { level: 1, name: 'The Salt Road Home' })).toBeVisible();
  });

  it('a language from the list is saved by its code; Not chosen removes it', async () => {
    const user = userEvent.setup();
    await openDetails();
    await user.selectOptions(page().getByLabelText('Language'), 'Swedish');
    await waitFor(async () => expect((await details()).language).toBe('sv'));
    await user.selectOptions(page().getByLabelText('Language'), 'Not chosen');
    await waitFor(async () => expect((await details()).language).toBeUndefined());
  });

  it('Other… takes a code: its first part lower-cased; a code of the wrong shape is said and not saved', async () => {
    const user = userEvent.setup();
    await openDetails();
    await user.selectOptions(page().getByLabelText('Language'), 'Other…');
    const code = page().getByLabelText('Language code');
    expect(page().getByText('A code such as pt-BR or is.')).toBeVisible();
    await user.type(code, 'PT-BR');
    await waitFor(async () => expect((await details()).language).toBe('pt-BR'));
    await user.clear(code);
    await user.type(code, 'zh-hant-tw');
    await waitFor(async () => expect((await details()).language).toBe('zh-Hant-TW'));
    expect(code).toHaveValue('zh-hant-tw');
    await user.clear(code);
    await user.type(code, 'en-12');
    expect(await page().findByText('This does not look like a language code. Use one such as en-GB or sv.')).toBeVisible();
    expect(code).toHaveAttribute('aria-invalid', 'true');
    await new Promise((r) => setTimeout(r, 600));
    expect((await details()).language).toBe('zh-Hant-TW');
  });

  it('a stored code that is not in the list shows under Other…', async () => {
    await store.setDetail(pid, 'language', 'is');
    await openDetails();
    expect(page().getByLabelText('Language')).toHaveValue('other');
    expect(page().getByLabelText('Language code')).toHaveValue('is');
  });

  it('an ISBN that does not check out is said and still saved as typed (F36)', async () => {
    const user = userEvent.setup();
    await openDetails();
    await user.type(page().getByLabelText('ISBN'), '978-0-00-000000-1');
    expect(await page().findByText('This does not look like an ISBN. Check the digits.')).toBeVisible();
    await waitFor(async () => expect((await details()).isbn).toBe('978-0-00-000000-1'));
    await user.clear(page().getByLabelText('ISBN'));
    await user.type(page().getByLabelText('ISBN'), '978-0-306-40615-7');
    await waitFor(() => expect(page().queryByText('This does not look like an ISBN. Check the digits.')).toBeNull());
    // Thirteen digits that check out but do not start 978 or 979: a barcode, said as any other wrong number.
    await user.clear(page().getByLabelText('ISBN'));
    await user.type(page().getByLabelText('ISBN'), '4006381333931');
    expect(await page().findByText('This does not look like an ISBN. Check the digits.')).toBeVisible();
  });

  it('Use the usual wording fills the notice with the year and the author, or the year alone', async () => {
    const user = userEvent.setup();
    const year = new Date().getFullYear();
    await openDetails();
    await user.click(page().getByRole('button', { name: 'Use the usual wording' }));
    expect(page().getByLabelText('Copyright notice')).toHaveValue(`© ${year}. All rights reserved.`);
    await waitFor(async () => expect((await details()).copyright).toBe(`© ${year}. All rights reserved.`));
    // The button is gone while the field holds a notice; emptied, it is back and uses the author.
    expect(page().queryByRole('button', { name: 'Use the usual wording' })).toBeNull();
    await user.type(page().getByLabelText('Author'), 'Ann Writer');
    await user.clear(page().getByLabelText('Copyright notice'));
    await user.click(page().getByRole('button', { name: 'Use the usual wording' }));
    expect(page().getByLabelText('Copyright notice')).toHaveValue(`© ${year} Ann Writer. All rights reserved.`);
    await waitFor(async () => expect((await details()).copyright).toBe(`© ${year} Ann Writer. All rights reserved.`));
  });

  it('Use the usual wording is not offered over a notice the writer has written (final review I2)', async () => {
    const notice = 'Text © 2024 Ann Writer\nMap © 2024 Tom Mapper\nAll rights reserved.';
    await store.setDetail(pid, 'copyright', notice);
    const user = userEvent.setup();
    await openDetails();
    expect(page().getByLabelText('Copyright notice')).toHaveValue(notice);
    expect(page().queryByRole('button', { name: 'Use the usual wording' })).toBeNull();
    // Typed and not yet saved counts too; only spaces does not.
    await user.clear(page().getByLabelText('Copyright notice'));
    expect(page().getByRole('button', { name: 'Use the usual wording' })).toBeVisible();
    await user.type(page().getByLabelText('Copyright notice'), '  ');
    expect(page().getByRole('button', { name: 'Use the usual wording' })).toBeVisible();
    await user.type(page().getByLabelText('Copyright notice'), '©');
    expect(page().queryByRole('button', { name: 'Use the usual wording' })).toBeNull();
  });

  it('a field whose save is on its way keeps what was typed when the book is read again (final review m1)', async () => {
    const user = userEvent.setup();
    const real = store.setDetail.bind(store);
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    vi.spyOn(store, 'setDetail').mockImplementation(async (...args) => {
      if (args[1] === 'subtitle') await held;
      return real(...args);
    });
    await openDetails();
    await user.type(page().getByLabelText('Subtitle'), 'A river story');
    await user.tab(); // the save has left the form and is not written yet
    await real(pid, 'publisher', 'River House'); // another device's change arrives
    const { useProject } = await import('./useProject');
    await useProject.getState().refreshBook(pid);
    await waitFor(() => expect(page().getByLabelText('Publisher')).toHaveValue('River House'));
    expect(page().getByLabelText('Subtitle')).toHaveValue('A river story');
    release();
    await waitFor(async () => expect((await details()).subtitle).toBe('A river story'));
    expect(page().getByLabelText('Subtitle')).toHaveValue('A river story');
  });

  it('Other… stays chosen while its code is empty or not yet a code, whatever else is saved (final review m2)', async () => {
    await store.setDetail(pid, 'language', 'en-GB');
    const user = userEvent.setup();
    await openDetails();
    await user.selectOptions(page().getByLabelText('Language'), 'Other…');
    await user.type(page().getByLabelText('Publisher'), 'Salt Press');
    await waitFor(async () => expect((await details()).publisher).toBe('Salt Press'));
    expect(page().getByLabelText('Language')).toHaveValue('other');
    await user.type(page().getByLabelText('Language code'), 'pt-');
    await user.type(page().getByLabelText('Subtitle'), 'A river story');
    await waitFor(async () => expect((await details()).subtitle).toBe('A river story'));
    expect(page().getByLabelText('Language')).toHaveValue('other');
    expect(page().getByLabelText('Language code')).toHaveValue('pt-');
    expect((await details()).language).toBe('en-GB');
    await user.type(page().getByLabelText('Language code'), 'BR');
    await waitFor(async () => expect((await details()).language).toBe('pt-BR'));
  });

  it('the author’s heading is stored only when it differs from the default (F16)', async () => {
    const user = userEvent.setup();
    await openDetails();
    await user.type(page().getByLabelText('About the author'), 'Ann lives by a river.');
    await user.type(page().getByLabelText('Heading'), 'About the author');
    await user.tab();
    await waitFor(async () => expect((await details()).aboutAuthor).toBe('Ann lives by a river.'));
    await new Promise((r) => setTimeout(r, 600));
    expect((await details()).aboutHeading).toBeUndefined();
    await user.clear(page().getByLabelText('Heading'));
    await user.type(page().getByLabelText('Heading'), 'Om författaren');
    await waitFor(async () => expect((await details()).aboutHeading).toBe('Om författaren'));
  });

  it('suggests the author this device remembers from the Word export, writing nothing until asked (F1)', async () => {
    const user = userEvent.setup();
    localStorage.setItem(`${EXPORT_CHOICES_KEY_PREFIX}${pid}`, JSON.stringify({ author: 'Ann Writer' }));
    const before = await projectJson();
    await openDetails();
    expect(page().getByText('This device remembers “Ann Writer” from the Word export.')).toBeVisible();
    await new Promise((r) => setTimeout(r, 600));
    expect(await projectJson()).toBe(before);
    await user.click(page().getByRole('button', { name: 'Use this name' }));
    expect(page().getByLabelText('Author')).toHaveValue('Ann Writer');
    await waitFor(async () => expect((await details()).author).toBe('Ann Writer'));
    expect(page().queryByRole('button', { name: 'Use this name' })).toBeNull();
  });

  it('no suggestion when the book has an author', async () => {
    localStorage.setItem(`${EXPORT_CHOICES_KEY_PREFIX}${pid}`, JSON.stringify({ author: 'Ann Writer' }));
    await store.setDetail(pid, 'author', 'A. W.');
    await openDetails();
    expect(page().getByLabelText('Author')).toHaveValue('A. W.');
    expect(page().queryByRole('button', { name: 'Use this name' })).toBeNull();
  });

  it('a change from another device shows in a field that is not being edited', async () => {
    await openDetails();
    await store.setDetail(pid, 'publisher', 'River House');
    const { useProject } = await import('./useProject');
    await useProject.getState().refreshBook(pid);
    await waitFor(() => expect(page().getByLabelText('Publisher')).toHaveValue('River House'));
  });

  it('says so when a save fails, and keeps the typed text', async () => {
    const user = userEvent.setup();
    vi.spyOn(store, 'setDetail').mockRejectedValue(new Error('disk full'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await openDetails();
    await user.type(page().getByLabelText('Publisher'), 'Salt Press');
    expect(await page().findByRole('alert')).toHaveTextContent('Could not save the book details. Try again.');
    expect(page().getByLabelText('Publisher')).toHaveValue('Salt Press');
  });

  it('what is typed is saved when the page is left before the delay', async () => {
    await openDetails();
    fireEvent.change(page().getByLabelText('Publisher'), { target: { value: 'Quick Press' } });
    location.hash = bookHref(pid);
    await waitFor(async () => expect((await details()).publisher).toBe('Quick Press'));
  });
});
