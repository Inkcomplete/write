import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { addScene, freshStore, openApp } from './testing';
import { MemoryProvider, type MemoryBacking } from '../storage/memoryProvider';
import { setProviders } from '../storage/providers';
import { linkProject, syncOnce } from '../sync/syncEngine';
import { sceneIds } from '../project/binder';
import type { BinderNode } from '../project/types';
import type { ProjectStore } from '../store/projectStore';

let store: ProjectStore;
let pid: string;

beforeEach(async () => {
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
});
afterEach(() => cleanup());

const binderIds = async () => sceneIds((await store.loadManifest(pid)).binder);
const group = (name: RegExp) => screen.getByRole('region', { name });
const cardTitles = (el: HTMLElement) => within(el).getAllByRole('link').map((a) => a.textContent);

async function twoChapters() {
  const one = await store.createFolder(pid, null, 'The river', 'chapter');
  const two = await store.createFolder(pid, null, 'The town', 'chapter');
  const a = await addScene(store, pid, one, 'Low water', 'The river dropped.', {
    synopsis: 'Mara walks the dry bank.',
    pov: 'Mara',
    status: 'revised',
  });
  const b = await addScene(store, pid, one, 'Mud');
  const c = await addScene(store, pid, two, 'Market day');
  return { one, two, a, b, c };
}

describe('Corkboard', () => {
  it('shows each scene as a card with number, title link, synopsis, POV, status and words', async () => {
    const { a } = await twoChapters();
    openApp(`#/p/${pid}/corkboard`);
    const river = await screen.findByRole('region', { name: /The river/ });
    expect(within(river).getByRole('heading', { level: 3 })).toHaveTextContent(
      'Chapter 1 · The river · 2 scenes · 3 words',
    );
    const link = within(river).getByRole('link', { name: 'Low water' });
    expect(link).toHaveAttribute('href', `#/p/${pid}/s/${a}`);
    const card = link.closest('li')!;
    expect(card).toHaveTextContent('1.1');
    expect(card).toHaveTextContent('Mara walks the dry bank.');
    expect(card).toHaveTextContent('Mara');
    expect(card).toHaveTextContent('Revised');
    expect(card).toHaveTextContent('3 words');
    expect(screen.getByText('Drag a card to move its scene in the manuscript.')).toBeVisible();
    expect(within(group(/The town/)).getByRole('heading', { level: 3 })).toHaveTextContent(
      'Chapter 2 · The town · 1 scene · outline only',
    );
  });

  it('says so when the book has no scenes', async () => {
    openApp(`#/p/${pid}/corkboard`);
    expect(await screen.findByText('No scenes yet. Add a scene to start your corkboard.')).toBeVisible();
  });

  it('Move down reorders the binder through updateBinder, leaves scene files alone, keeps focus and announces', async () => {
    const { a, b } = await twoChapters();
    const revs = async () =>
      Object.fromEntries(
        (await (store as unknown as { db: { files: { toArray(): Promise<{ path: string; localRev: number }[]> } } }).db.files.toArray()).filter(
          (f) => f.path.startsWith('manuscript/'),
        ).map((f) => [f.path, f.localRev]),
      );
    const before = await revs();
    openApp(`#/p/${pid}/corkboard`);
    const river = await screen.findByRole('region', { name: /The river/ });
    const user = userEvent.setup();
    await user.click(within(river).getByRole('button', { name: 'Move… Low water' }));
    await user.click(screen.getByRole('button', { name: 'Move down' }));
    await waitFor(async () => expect(await binderIds()).toEqual([b, a, expect.any(String)]));
    expect(await revs()).toEqual(before);
    await waitFor(() => expect(cardTitles(group(/The river/))).toEqual(['Mud', 'Low water']));
    expect(screen.getByRole('button', { name: 'Move… Low water' })).toHaveFocus();
    expect(screen.getByRole('status', { name: 'Corkboard changes' })).toHaveTextContent('Moved “Low water” to position 2 in The river.');
  });

  it('offers Move up, Move down and Move to each other group; first and last cannot go further', async () => {
    await twoChapters();
    openApp(`#/p/${pid}/corkboard`);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Move… Low water' }));
    expect(screen.getByRole('button', { name: 'Move up' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Move down' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Move to The town' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Move to The river' })).toBeNull();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('button', { name: 'Move up' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Move… Low water' })).toHaveFocus();
  });

  it('moves a card to another group, to “No chapter” and back, keeping every scene', async () => {
    const { a, b, c } = await twoChapters();
    const loose = await addScene(store, pid, null, 'Loose');
    openApp(`#/p/${pid}/corkboard`);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Move… Low water' }));
    await user.click(screen.getByRole('button', { name: 'Move to The town' }));
    await waitFor(() => expect(cardTitles(group(/The town/))).toEqual(['Market day', 'Low water']));
    expect(screen.getByRole('button', { name: 'Move… Low water' })).toHaveFocus();
    expect(screen.getByRole('status', { name: 'Corkboard changes' })).toHaveTextContent('Moved “Low water” to position 2 in The town.');

    await user.click(screen.getByRole('button', { name: 'Move… Mud' }));
    await user.click(screen.getByRole('button', { name: 'Move to No chapter' }));
    await waitFor(() => expect(cardTitles(group(/No chapter/))).toEqual(['Loose', 'Mud']));

    await user.click(screen.getByRole('button', { name: 'Move… Loose' }));
    await user.click(screen.getByRole('button', { name: 'Move to The river' }));
    await waitFor(() => expect(cardTitles(group(/The river/))).toEqual(['Loose']));
    expect((await binderIds()).sort()).toEqual([a, b, c, loose].sort());
  });

  it('Add scene puts “Untitled scene” at the end of the last group and focuses its title link', async () => {
    const { two } = await twoChapters();
    openApp(`#/p/${pid}/corkboard`);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Add scene' }));
    const town = group(/The town/);
    await waitFor(() => expect(cardTitles(town)).toEqual(['Market day', 'Untitled scene']));
    await waitFor(() => expect(within(town).getByRole('link', { name: 'Untitled scene' })).toHaveFocus());
    const m = await store.loadManifest(pid);
    const last = (m.binder.find((n) => n.id === two) as Extract<BinderNode, { type: 'folder' }>).children;
    expect(last).toHaveLength(2);
    expect(location.hash).toBe(`#/p/${pid}/corkboard`);
  });

  it('Add scene in a book with no folders adds at the top level', async () => {
    openApp(`#/p/${pid}/corkboard`);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Add scene' }));
    await waitFor(async () => expect((await store.loadManifest(pid)).binder).toHaveLength(1));
    const link = await screen.findByRole('link', { name: 'Untitled scene' });
    await waitFor(() => expect(link).toHaveFocus());
  });

  it('a move made while a sync pass runs loses and doubles nothing, and reaches the other copy', async () => {
    const { a, b, c } = await twoChapters();
    const backing: MemoryBacking = new Map();
    const provider = new MemoryProvider(backing, 'gdrive');
    setProviders({ gdrive: provider });
    await linkProject(store, provider, pid);
    openApp(`#/p/${pid}/corkboard`);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Move… Low water' }));
    let pass!: Promise<unknown>;
    await act(async () => {
      pass = syncOnce(store, provider, pid);
      await user.click(screen.getByRole('button', { name: 'Move to The town' }));
      await pass;
    });
    await waitFor(() => expect(cardTitles(group(/The town/))).toEqual(['Market day', 'Low water']));
    await act(async () => void (await syncOnce(store, provider, pid)));
    const ids = await binderIds();
    expect([...ids].sort()).toEqual([a, b, c].sort());
    const remote = JSON.parse(
      (await provider.read((await store.getBinding(pid))!.ref as never, 'project.json')).text,
    ) as { binder: BinderNode[] };
    expect(sceneIds(remote.binder)).toEqual(ids);
  });
});
