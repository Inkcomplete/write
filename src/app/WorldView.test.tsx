// Rule the World's tab (Task 5): the heading, the empty state, the board list, Board or Outline
// (remembered on this device), a narrow screen, the document title, and files it cannot show.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { freshStore, openApp } from './testing';
import { flushPendingSave } from './autosave';
import { worldHref } from './router';
import { readWorldView, rememberWorldView } from './worldViewMemory';
import { boardFilePath, cardPlacingPath, cardTextPath } from '../project/paths';
import { serializeCardFile } from '../world/cardFile';
import type { ProjectStore } from '../store/projectStore';

vi.mock('../sync/syncScheduler', async (importOriginal) => ({ ...(await importOriginal<typeof import('../sync/syncScheduler')>()), requestSync: vi.fn() }));

let store: ProjectStore;
let pid: string;

beforeEach(async () => {
  localStorage.clear();
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
});

afterEach(async () => {
  cleanup();
  await flushPendingSave();
  delete (window as { matchMedia?: unknown }).matchMedia;
  localStorage.clear();
});

const narrow = (small: boolean) => {
  window.matchMedia = ((query: string) => ({ matches: small && query.includes('max-width'), media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList) as typeof window.matchMedia;
};

async function openWorld() {
  openApp(worldHref(pid));
  return screen.findByRole('heading', { level: 2, name: 'Rule the World world building' });
}
const putFile = (path: string, text: string) => (store as unknown as { putFile(p: string, path: string, text: string): Promise<void> }).putFile(pid, path, text);

describe('Rule the World', () => {
  it('a book with no boards shows the empty state with its two actions', async () => {
    const heading = await openWorld();
    expect(heading.textContent).toBe('Rule the World · world building');
    expect(await screen.findByText('No world yet. The book has been waiting anyway.')).toBeVisible();
    expect(screen.getByText('Add a board, or import a document you already have.')).toBeVisible();
    expect(screen.getAllByRole('button', { name: 'Add a board' }).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Import a document…' })).toBeDisabled();
  });

  it('Add a board makes Untitled board and opens it with the name selected', async () => {
    await openWorld();
    await userEvent.click((await screen.findAllByRole('button', { name: 'Add a board' }))[0]!);
    const name = await screen.findByRole('textbox', { name: 'Name of the board' });
    expect(name).toHaveValue('Untitled board');
    expect(name).toHaveFocus();
    expect((name as HTMLInputElement).selectionStart).toBe(0);
    expect((name as HTMLInputElement).selectionEnd).toBe('Untitled board'.length);
    await userEvent.keyboard('Magic{Enter}');
    const boards = screen.getByRole('navigation', { name: 'Boards' });
    expect(await within(boards).findByRole('button', { name: 'Magic' })).toHaveAttribute('aria-current', 'true');
    await waitFor(async () => expect((await store.worldFiles(pid)).map((f) => f.text).join()).toContain('Magic'));
    expect(screen.queryByText('No world yet. The book has been waiting anyway.')).toBeNull();
  });

  it('on a screen narrower than 760 px it opens in Outline, and Board is still offered', async () => {
    narrow(true);
    await store.createBoard(pid, 'Magic');
    rememberWorldView(pid, { mode: 'board' });
    await openWorld();
    const view = await screen.findByRole('group', { name: 'View' });
    expect(within(view).getByRole('button', { name: 'Outline' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(view).getByRole('button', { name: 'Board' })).toHaveAttribute('aria-pressed', 'false');
    // Boards are a select on a narrow screen.
    expect(within(screen.getByRole('navigation', { name: 'Boards' })).getByRole('combobox', { name: 'Board' })).toHaveDisplayValue('Magic');
    await userEvent.click(within(view).getByRole('button', { name: 'Board' }));
    expect(await screen.findByText('The board is drawn in the next step.')).toBeVisible();
  });

  it('the mode and the open board are remembered on this device', async () => {
    await store.createBoard(pid, 'Magic');
    const places = await store.createBoard(pid, 'Places');
    await openWorld();
    const view = await screen.findByRole('group', { name: 'View' });
    expect(within(view).getByRole('button', { name: 'Board' })).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(within(view).getByRole('button', { name: 'Outline' }));
    await userEvent.click(within(screen.getByRole('navigation', { name: 'Boards' })).getByRole('button', { name: 'Places' }));
    expect(readWorldView(pid)).toMatchObject({ mode: 'outline', boardId: places });
    cleanup();
    await openWorld();
    expect(within(await screen.findByRole('group', { name: 'View' })).getByRole('button', { name: 'Outline' })).toHaveAttribute('aria-pressed', 'true');
    expect(await within(screen.getByRole('navigation', { name: 'Boards' })).findByRole('button', { name: 'Places' })).toHaveAttribute('aria-current', 'true');
  });

  it('the document title names the module with its plain words', async () => {
    await openWorld();
    await waitFor(() => expect(document.title).toBe('Rule the World · world building – The Salt Road – Inkcomplete'));
  });

  it('with no board but a card arriving without one, the card is listed and the empty state is not shown', async () => {
    const id = 'cccccccccc01';
    await putFile(cardTextPath(id), serializeCardFile({ id, title: 'Drifter', updated: '2026-12-01T10:00:00.000Z' }, 'Arrived alone.'));
    await openWorld();
    expect(await screen.findByRole('region', { name: 'Not on a board yet' })).toBeVisible();
    expect(screen.queryByText('No world yet. The book has been waiting anyway.')).toBeNull();
    expect(within(screen.getByRole('navigation', { name: 'Boards' })).getByRole('button', { name: 'Add a board' })).toBeVisible();
  });

  it('unreadable and newer files are said, and nothing is written', async () => {
    await store.createBoard(pid, 'Magic');
    await putFile(boardFilePath('aaaaaaaaaaa1'), 'not a board');
    await putFile(cardPlacingPath('aaaaaaaaaaa2'), '{"formatVersion": 1, "card": 3}');
    for (const id of ['bbbbbbbbbbb1', 'bbbbbbbbbbb2', 'bbbbbbbbbbb3']) await putFile(cardPlacingPath(id), JSON.stringify({ formatVersion: 2, card: id }));
    const before = await store.worldFiles(pid);
    await openWorld();
    await screen.findByRole('group', { name: 'View' });
    expect(await screen.findByText('2 files in this book’s world folder could not be read and are left as they are.')).toBeVisible();
    expect(screen.getByText('3 cards were made by a newer version of Inkcomplete and are not shown. Update the app to see them.')).toBeVisible();
    await userEvent.click(within(screen.getByRole('group', { name: 'View' })).getByRole('button', { name: 'Outline' }));
    expect(await store.worldFiles(pid)).toEqual(before);
  });
});
