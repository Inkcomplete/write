// Step 8, T6 (plan Task 7; preflight F10, F33): History on this device in Settings, and the space notice.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { addScene, freshStore, openApp } from './testing';
import { flushPendingSave } from './autosave';
import { bookHref, settingsHref, trashHref } from './router';
import { useHistoryNotice, raiseHistoryNotice } from '../history/notice';
import { serializeSceneFile } from '../project/sceneFile';
import type { ProjectStore } from '../store/projectStore';

let store: ProjectStore;
let pid: string;
let other: string;
let sceneId: string;

beforeEach(async () => {
  store = await freshStore();
  other = (await store.createProject('A Second Book', 'novel')).id;
  pid = (await store.createProject('The Salt Road', 'novel')).id;
  sceneId = await addScene(store, pid, null, 'High tide', 'The tide rose.');
  await store.writeScene(pid, (await store.readScene(pid, sceneId)).meta, 'The tide rose high.');
  useHistoryNotice.setState({ notice: null, dismissed: false });
});

afterEach(async () => {
  cleanup();
  await flushPendingSave();
  vi.restoreAllMocks();
});

const section = () => within(screen.getByRole('region', { name: 'History on this device' }));

describe('History on this device (Settings)', () => {
  it('says where history lives, lists this book first with its versions and size, and links to its trash', async () => {
    openApp(settingsHref(pid));
    await screen.findByRole('region', { name: 'History on this device' });
    expect(
      section().getByText('Inkcomplete keeps earlier versions of your scenes on this device so you can go back. They are not synced and are not sent anywhere.'),
    ).toBeVisible();
    await waitFor(() => expect(section().getAllByRole('listitem')).toHaveLength(2));
    const rows = section().getAllByRole('listitem');
    expect(rows[0]).toHaveTextContent(/^The Salt Road · 1 version · \d+ kB/);
    expect(rows[1]).toHaveTextContent('A Second Book · 0 versions · 0 kB');
    expect(await section().findByRole('link', { name: /^Trash: / })).toHaveAttribute('href', trashHref(pid));
    expect(other).toBeTruthy();
  });

  it('clears a book’s history after asking, and never its text', async () => {
    const user = userEvent.setup();
    openApp(settingsHref(pid));
    await user.click(await screen.findByRole('button', { name: 'Clear history of The Salt Road' }));
    const ask = within(await screen.findByRole('dialog'));
    expect(
      ask.getByText(
        'Delete the 1 earlier version in “The Salt Road”? Versions you chose to keep are deleted too. Your current text, the trash and unsettled conflicts are not touched.',
      ),
    ).toBeVisible();
    expect(ask.getByRole('button', { name: 'Cancel' })).toHaveFocus();
    await user.click(ask.getByRole('button', { name: 'Clear history' }));
    await waitFor(() => expect(section().getAllByRole('listitem')[0]).toHaveTextContent('The Salt Road · 0 versions · 0 kB'));
    expect((await store.readScene(pid, sceneId)).body).toBe('The tide rose high.');
  });

  it('spares the text of an item removed from the trash on another device, and says it is kept (I1)', async () => {
    const meta = (await store.readScene(pid, sceneId)).meta;
    await store.history.keep(pid, 'trash/gone00000001.md', serializeSceneFile({ ...meta, id: 'gone00000001', title: 'The ferry' }, 'The ferry sank.'), 'remote-delete', 'The ferry');
    const user = userEvent.setup();
    openApp(settingsHref(pid));
    await user.click(await screen.findByRole('button', { name: 'Clear history of The Salt Road' }));
    const ask = within(await screen.findByRole('dialog'));
    expect(
      ask.getByText(
        'Delete the 1 earlier version in “The Salt Road”? Versions you chose to keep are deleted too. Your current text, the trash and unsettled conflicts are not touched.',
      ),
    ).toBeVisible();
    await user.click(ask.getByRole('button', { name: 'Clear history' }));
    await waitFor(() => expect(section().getAllByRole('listitem')[0]).toHaveTextContent(/^The Salt Road · 1 version · \d+ kB/));
    expect(
      await section().findByText('Kept: the text of 1 thing removed from the trash on another device. Delete it on the Trash page.'),
    ).toBeVisible();
    expect(section().queryByRole('button', { name: 'Clear history of The Salt Road' })).toBeNull();
    expect(await store.removedFromTrash(pid)).toHaveLength(1);
    expect(await store.history.listVersions(pid, sceneId)).toEqual([]);
  });

  it('says so when clearing fails (M3)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(store, 'clearBookHistory').mockRejectedValueOnce(new Error('out of reach'));
    const user = userEvent.setup();
    openApp(settingsHref(pid));
    await user.click(await screen.findByRole('button', { name: 'Clear history of The Salt Road' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Clear history' }));
    expect(await section().findByText('Could not clear the history of “The Salt Road”. Try again.')).toBeVisible();
  });

  it('without a book, lists every book and no trash line', async () => {
    openApp(settingsHref(null));
    await screen.findByRole('region', { name: 'History on this device' });
    await waitFor(() => expect(section().getAllByRole('listitem')).toHaveLength(2));
    expect(section().queryByRole('link', { name: /^Trash/ })).toBeNull();
  });
});

describe('the space notice', () => {
  it('shows once, calmly, in the book, until dismissed for the session', async () => {
    const user = userEvent.setup();
    openApp(bookHref(pid));
    await screen.findByRole('navigation', { name: /binder/i });
    act(() => raiseHistoryNotice('thinned'));
    const notice = await screen.findByText('This browser is short of space, so the oldest earlier versions were removed. Your current text is safe.');
    expect(notice.closest('[role="status"]')).not.toBeNull();
    await user.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByText(/This browser is short of space/)).toBeNull();
    act(() => raiseHistoryNotice('cannot-keep'));
    expect(screen.queryByText(/This browser is short of space/)).toBeNull();
  });
});
