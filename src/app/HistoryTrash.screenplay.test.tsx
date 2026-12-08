// Step 8 in a screenplay (final review M17): History and the Trash work for `.fountain` scenes,
// showing a version as plain lines and naming a trashed scene by its scene heading; Find and
// replace is not offered.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { addScene, findEditor, freshStore, openApp } from './testing';
import { flushPendingSave } from './autosave';
import { bookHref, trashHref } from './router';
import type { ProjectStore } from '../store/projectStore';

const requestSync = vi.hoisted(() => vi.fn());
vi.mock('../sync/syncScheduler', async (importOriginal) => ({ ...(await importOriginal<typeof import('../sync/syncScheduler')>()), requestSync }));

const OLD = 'INT. DOCK - NIGHT\n\nMARA\nLate again.';
const NEW = 'INT. DOCK - DAY\n\nMARA\nEarly, for once.';

let store: ProjectStore;
let pid: string;
let id: string;

beforeEach(async () => {
  store = await freshStore();
  pid = (await store.createProject('Harbour Lights', 'screenplay')).id;
  id = await addScene(store, pid, null, 'Dock', OLD);
  await store.history.clearHistory(pid);
});

afterEach(async () => {
  cleanup();
  await flushPendingSave();
  vi.restoreAllMocks();
});

describe('a screenplay', () => {
  it('History lists a .fountain version, shows it as plain lines, marks what changed, and restores it to the .fountain file', async () => {
    await store.writeScene(pid, (await store.readScene(pid, id)).meta, NEW, { keep: 'restore' });
    expect((await store.history.listVersions(pid, id)).map((v) => v.path)).toEqual([`manuscript/${id}.fountain`]);
    const user = userEvent.setup();
    openApp(bookHref(pid, id));
    await findEditor();
    await user.click(within(screen.getByRole('complementary', { name: 'Inspector' })).getByRole('tab', { name: 'History' }));
    const panel = within(screen.getByRole('tabpanel', { name: 'History' }));
    await user.click(await panel.findByRole('button', { name: 'View' }));
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(dialog.querySelector('.version-script')).not.toBeNull());
    expect(dialog.querySelector('.version-script')!.textContent).toContain('INT. DOCK - NIGHT');
    expect(dialog.querySelector('.version-script')!.textContent).toContain('Late again.');
    await user.click(within(dialog).getByRole('switch', { name: 'Show what changed since then' }));
    expect([...dialog.querySelectorAll('del')].map((e) => e.textContent).join('')).toContain('NIGHT');
    expect([...dialog.querySelectorAll('ins')].map((e) => e.textContent).join('')).toContain('DAY');
    await user.click(within(dialog).getByRole('button', { name: 'Restore this version' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Restore this version' }));
    expect(await panel.findByText(/^Restored the version from /)).toBeVisible();
    expect((await store.readScene(pid, id)).body).toBe(OLD);
    expect((await store.readItem(pid, id))!.path).toBe(`manuscript/${id}.fountain`);
  });

  it('the Trash names a scene by its scene heading, shows it as plain lines, and restores it; no Find and replace', async () => {
    await store.trash(pid, id);
    const user = userEvent.setup();
    openApp(trashHref(pid));
    const page = within(await screen.findByRole('region', { name: 'Trash' }));
    await user.click(await page.findByRole('button', { name: 'View INT. DOCK - NIGHT' }));
    const dialog = await screen.findByRole('dialog', { name: 'INT. DOCK - NIGHT' });
    await waitFor(() => expect(dialog.querySelector('.version-script')).not.toBeNull());
    expect(dialog.querySelector('.version-script')!.textContent).toContain('Late again.');
    await user.click(within(dialog).getByRole('button', { name: 'Close' }));
    await user.click(page.getByRole('button', { name: 'Restore INT. DOCK - NIGHT' }));
    expect(await page.findByText(/^Restored “INT\. DOCK - NIGHT” to /)).toBeVisible();
    expect((await store.readItem(pid, id))!.path).toBe(`manuscript/${id}.fountain`);
    expect(screen.queryByRole('link', { name: 'Find and replace' })).toBeNull();
  });
});
