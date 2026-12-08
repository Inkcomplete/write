import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { addScene, findEditor, freshStore, openApp, typeAtEnd } from './testing';
import { useProject } from './useProject';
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
const cardTitles = (el: HTMLElement) => [...el.querySelectorAll('.cork-title')].map((a) => a.firstChild?.textContent);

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
  it('words typed just before going to the corkboard are there on return to Write, and saved', async () => {
    const { a } = await twoChapters();
    openApp(`#/p/${pid}/s/${a}`);
    const { editor } = await findEditor();
    typeAtEnd(editor, ' Then it stopped.');
    const user = userEvent.setup();
    const views = () => within(screen.getByRole('navigation', { name: 'Views' }));
    await user.click(views().getByRole('link', { name: /corkboard/i }));
    expect(await screen.findByRole('heading', { name: 'Make a Scene corkboard' })).toBeVisible();
    await user.click(views().getByRole('link', { name: 'Write' }));
    const { box } = await findEditor();
    expect(box).toHaveTextContent('The river dropped. Then it stopped.');
    await waitFor(async () => expect((await store.readScene(pid, a)).body).toBe('The river dropped. Then it stopped.'));
  });

  it('shows each scene as a card with number, title link, synopsis, POV, status and words', async () => {
    const { a } = await twoChapters();
    openApp(`#/p/${pid}/corkboard`);
    const river = await screen.findByRole('region', { name: /The river/ });
    expect(within(river).getByRole('heading', { level: 3 })).toHaveTextContent(
      'Chapter 1 · The river · 2 scenes · 3 words',
    );
    const link = within(river).getByRole('button', { name: 'Low water' });
    expect(link).toHaveAttribute('aria-haspopup', 'dialog');
    void a;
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
    const plain = await screen.findByText('No scenes yet. Add a scene to start your corkboard.');
    expect(plain).toBeVisible();
    // One dry line above the plain instruction, never instead of it.
    const dry = screen.getByText('No drama yet. Give it time.');
    expect(dry.nextElementSibling).toBe(plain);
    expect(screen.getByRole('heading', { name: 'Make a Scene corkboard', level: 2 })).toHaveTextContent('Make a Scene · corkboard');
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
    await waitFor(() =>
      expect(screen.getByRole('status', { name: 'Corkboard changes' })).toHaveTextContent('Moved “Low water” to position 2 in Chapter 1 · The river.'),
    );
    await waitFor(() => expect(screen.getByRole('button', { name: 'Move… Low water' })).toHaveFocus());
  });

  it('offers Move up, Move down and Move to each other group; first and last cannot go further', async () => {
    await twoChapters();
    openApp(`#/p/${pid}/corkboard`);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Move… Low water' }));
    expect(screen.getByRole('button', { name: 'Move up' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Move down' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Move to Chapter 2 · The town' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Move to Chapter 1 · The river' })).toBeNull();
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
    await user.click(screen.getByRole('button', { name: 'Move to Chapter 2 · The town' }));
    await waitFor(() => expect(cardTitles(group(/The town/))).toEqual(['Market day', 'Low water']));
    // The cards redraw before the board announces the move and puts focus back: wait for both.
    await waitFor(() =>
      expect(screen.getByRole('status', { name: 'Corkboard changes' })).toHaveTextContent('Moved “Low water” to position 2 in Chapter 2 · The town.'),
    );
    await waitFor(() => expect(screen.getByRole('button', { name: 'Move… Low water' })).toHaveFocus());

    await user.click(screen.getByRole('button', { name: 'Move… Mud' }));
    await user.click(screen.getByRole('button', { name: 'Move to No chapter' }));
    await waitFor(() => expect(cardTitles(group(/No chapter/))).toEqual(['Loose', 'Mud']));

    await user.click(screen.getByRole('button', { name: 'Move… Loose' }));
    await user.click(screen.getByRole('button', { name: 'Move to Chapter 1 · The river' }));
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
    await waitFor(() => expect(within(town).getByRole('button', { name: /^Untitled scene/ })).toHaveFocus());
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
    const link = await screen.findByRole('button', { name: /^Untitled scene/ });
    await waitFor(() => expect(link).toHaveFocus());
  });

  it('Move to is clear when two chapters share a title, and Add scene says where it went', async () => {
    const one = await store.createFolder(pid, null, 'Untitled chapter', 'chapter');
    await store.createFolder(pid, null, 'Untitled chapter', 'chapter');
    await addScene(store, pid, one, 'Low water');
    openApp(`#/p/${pid}/corkboard`);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Move… Low water' }));
    expect(screen.getByRole('button', { name: 'Move to Chapter 2 · Untitled chapter' })).toBeVisible();
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: 'Add scene' }));
    await waitFor(() =>
      expect(screen.getByRole('status', { name: 'Corkboard changes' })).toHaveTextContent(
        'Added a scene to Chapter 2 · Untitled chapter.',
      ),
    );
  });

  it('says “at the top level” when the scene goes to the top level', async () => {
    openApp(`#/p/${pid}/corkboard`);
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Add scene' }));
    await waitFor(() =>
      expect(screen.getByRole('status', { name: 'Corkboard changes' })).toHaveTextContent('Added a scene at the top level.'),
    );
  });

  it('untitled scenes get their number in the link, drag and move names', async () => {
    await addScene(store, pid, null, '');
    await addScene(store, pid, null, '');
    openApp(`#/p/${pid}/corkboard`);
    expect(await screen.findByRole('button', { name: 'Untitled scene, scene 2' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Move… Untitled scene 1' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Drag “Untitled scene 2”' })).toBeVisible();
  });

  it('offers “Move to No chapter” when nothing sits loose, and an empty group has no empty list', async () => {
    const { a } = await twoChapters();
    await store.createFolder(pid, null, 'Empty', 'chapter');
    openApp(`#/p/${pid}/corkboard`);
    const user = userEvent.setup();
    expect(await screen.findByText('No scenes here yet.')).toBeVisible();
    expect(within(group(/Empty/)).queryByRole('list')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Move… Low water' }));
    await user.click(screen.getByRole('button', { name: 'Move to No chapter' }));
    await waitFor(() => expect(cardTitles(group(/^No chapter/))).toEqual(['Low water']));
    expect((await store.loadManifest(pid)).binder.some((n) => n.id === a)).toBe(true);
  });

  it('works out the place when the write happens, not from what was drawn', async () => {
    const { a, b, one } = await twoChapters();
    openApp(`#/p/${pid}/corkboard`);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Move… Low water' }));
    // Sync (or another action) adds a scene after the board was drawn.
    const late = (await store.createScene(pid, one, 'Late')).id;
    await user.click(screen.getByRole('button', { name: 'Move down' }));
    await waitFor(async () => {
      const folder = (await store.loadManifest(pid)).binder.find((n) => n.id === one) as Extract<BinderNode, { type: 'folder' }>;
      expect(folder.children.map((n) => n.id)).toEqual([b, late, a]);
    });
  });

  it('a failed move says nothing and keeps focus where it is', async () => {
    await twoChapters();
    openApp(`#/p/${pid}/corkboard`);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Move… Low water' }));
    const real = useProject.getState().placeScene;
    const spy = vi.fn().mockResolvedValue('failed');
    useProject.setState({ placeScene: spy });
    await user.click(screen.getByRole('button', { name: 'Move down' }));
    await waitFor(() => expect(spy).toHaveBeenCalled());
    expect(screen.getByRole('status', { name: 'Corkboard changes' })).toBeEmptyDOMElement();
    useProject.setState({ manifest: { ...useProject.getState().manifest!, title: 'Changed elsewhere' } });
    await Promise.resolve();
    expect(screen.getByRole('button', { name: 'Move… Low water' })).not.toHaveFocus();
    useProject.setState({ placeScene: real });
  });

  it('the menu works by keyboard: Enter opens it, arrows reach every item, Enter activates', async () => {
    const { a, b } = await twoChapters();
    openApp(`#/p/${pid}/corkboard`);
    const user = userEvent.setup();
    const button = await screen.findByRole('button', { name: 'Move… Mud' });
    button.focus();
    await user.keyboard('{Enter}');
    expect(screen.getByRole('button', { name: 'Move up' })).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('button', { name: 'Move to Chapter 2 · The town' })).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('button', { name: 'Move to No chapter' })).toHaveFocus();
    await user.keyboard('{ArrowDown}'); // wraps
    expect(screen.getByRole('button', { name: 'Move up' })).toHaveFocus();
    await user.keyboard('{End}');
    expect(screen.getByRole('button', { name: 'Move to No chapter' })).toHaveFocus();
    await user.keyboard('{Home}{Enter}');
    await waitFor(() => expect(cardTitles(group(/The river/))).toEqual(['Mud', 'Low water']));
    expect(await binderIds()).toContain(a);
    expect(await binderIds()).toContain(b);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Move… Mud' })).toHaveFocus());
  });

  it('Escape closes the menu and returns to Move…; Tab through the items, then past the last, closes it', async () => {
    await twoChapters();
    openApp(`#/p/${pid}/corkboard`);
    const user = userEvent.setup();
    const button = await screen.findByRole('button', { name: 'Move… Low water' });
    button.focus();
    await user.keyboard('{Enter}');
    expect(screen.getByRole('button', { name: 'Move down' })).toHaveFocus(); // Move up is disabled
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('button', { name: 'Move down' })).toBeNull();
    expect(button).toHaveFocus();
    await user.keyboard('{Enter}');
    await user.tab();
    expect(screen.getByRole('button', { name: 'Move to Chapter 2 · The town' })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('button', { name: 'Move to No chapter' })).toHaveFocus();
    expect(screen.getByRole('button', { name: 'Move down' })).toBeVisible();
    await user.tab();
    expect(screen.queryByRole('button', { name: 'Move down' })).toBeNull();
  });

  it('says “stays where it is” when the write finds nothing to move', async () => {
    await twoChapters();
    openApp(`#/p/${pid}/corkboard`);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Move… Low water' }));
    const real = useProject.getState().placeScene;
    useProject.setState({ placeScene: vi.fn().mockResolvedValue('unchanged') });
    await user.click(screen.getByRole('button', { name: 'Move down' }));
    await waitFor(() =>
      expect(screen.getByRole('status', { name: 'Corkboard changes' })).toHaveTextContent('“Low water” stays where it is.'),
    );
    useProject.setState({ placeScene: real });
  });

  describe('placeScene at write time', () => {
    const binderOf = async () => (await store.loadManifest(pid)).binder;
    it('a scene that is gone: nothing moves', async () => {
      const { c } = await twoChapters();
      await useProject.getState().load(pid);
      const before = await binderOf();
      expect(await useProject.getState().placeScene('gone', null, null)).toBe('unchanged');
      expect(c).toBeTruthy();
      expect(await binderOf()).toEqual(before);
    });
    it('a group that is gone: nothing moves', async () => {
      const { a } = await twoChapters();
      await useProject.getState().load(pid);
      const before = await binderOf();
      expect(await useProject.getState().placeScene(a, 'gone', null)).toBe('unchanged');
      expect(await binderOf()).toEqual(before);
    });
    it('a “before” scene that is gone: the scene goes to the end of the group, nothing lost or doubled', async () => {
      const { a, b, c, two } = await twoChapters();
      await useProject.getState().load(pid);
      expect(await useProject.getState().placeScene(a, two, 'gone')).toBe('moved');
      const binder = await binderOf();
      expect(sceneIds(binder).sort()).toEqual([a, b, c].sort());
      const town = binder.find((n) => n.id === two) as Extract<BinderNode, { type: 'folder' }>;
      expect(town.children.map((n) => n.id)).toEqual([c, a]);
    });
    it('a scene already in place: unchanged, and no write', async () => {
      const { a, one } = await twoChapters();
      await useProject.getState().load(pid);
      const before = JSON.stringify(await binderOf());
      expect(await useProject.getState().placeScene(a, one, a)).toBe('unchanged');
      expect(JSON.stringify(await binderOf())).toBe(before);
    });
  });

  it('flushes unsaved typing when going to the Corkboard, and the card opens the latest text', async () => {
    const id = await addScene(store, pid, null, 'Low water', 'The river dropped.');
    openApp(`#/p/${pid}/s/${id}`);
    const { editor } = await findEditor();
    typeAtEnd(editor, ' Then it rose.');
    await userEvent.setup().click(screen.getByRole('link', { name: /corkboard/i }));
    const card = (await screen.findByRole('button', { name: 'Low water' })).closest('li')!;
    await waitFor(() => expect(card).toHaveTextContent('6 words'));
    await userEvent.setup().click(within(card).getByRole('button', { name: 'Low water' }));
    await userEvent.setup().click(within(await screen.findByRole('dialog', { name: 'Scene card' })).getByRole('link', { name: 'Open in Write' }));
    expect((await findEditor()).box).toHaveTextContent('The river dropped. Then it rose.');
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
      await user.click(screen.getByRole('button', { name: 'Move to Chapter 2 · The town' }));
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

describe('Corkboard: the scene card in place (owner, step 7)', () => {
  it('opening a card edits its scene card in a dialog: the Write page’s fields, saved to the scene; the text is untouched', async () => {
    const { a } = await twoChapters();
    openApp(`#/p/${pid}/corkboard`);
    const user = userEvent.setup();
    const open = await screen.findByRole('button', { name: 'Low water' });
    await user.click(open);
    const dialog = within(await screen.findByRole('dialog', { name: 'Scene card' }));
    expect(await dialog.findByLabelText('Scene title')).toHaveValue('Low water');
    expect(dialog.getByLabelText('Synopsis')).toHaveValue('Mara walks the dry bank.');
    expect(dialog.getByLabelText('Status')).toHaveValue('revised');
    for (const name of ['POV', 'Place', 'Word target', 'Complete']) expect(dialog.getByLabelText(name)).toBeInTheDocument();
    expect(dialog.getByRole('group', { name: 'Labels' })).toBeInTheDocument();
    expect(dialog.getByRole('group', { name: 'Facts' })).toBeInTheDocument();
    expect(dialog.getByRole('link', { name: 'Open in Write' })).toHaveAttribute('href', `#/p/${pid}/s/${a}`);

    await user.clear(dialog.getByLabelText('Synopsis'));
    await user.type(dialog.getByLabelText('Synopsis'), 'Mara finds the boat.');
    await user.selectOptions(dialog.getByLabelText('Status'), 'final');
    await user.clear(dialog.getByLabelText('Scene title'));
    await user.type(dialog.getByLabelText('Scene title'), 'Dry bank');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(async () => {
      const saved = await store.readScene(pid, a);
      expect(saved.meta).toMatchObject({ title: 'Dry bank', synopsis: 'Mara finds the boat.', status: 'final' });
      expect(saved.body).toBe('The river dropped.');
    });
    const card = (await screen.findByRole('button', { name: 'Dry bank' })).closest('li')!;
    await waitFor(() => expect(card).toHaveTextContent('Mara finds the boat.'));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Dry bank' })).toHaveFocus());
  });

  it('keyboard users open it from the card title; Move… and the note button stay', async () => {
    await twoChapters();
    openApp(`#/p/${pid}/corkboard`);
    const user = userEvent.setup();
    const open = await screen.findByRole('button', { name: 'Mud' });
    open.focus();
    await user.keyboard('{Enter}');
    expect(await screen.findByRole('dialog', { name: 'Scene card' })).toBeVisible();
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Close' }));
    const card = open.closest('li')!;
    expect(within(card).getByRole('button', { name: 'Move… Mud' })).toBeVisible();
    expect(within(card).getByRole('button', { name: 'Drag “Mud”' })).toBeVisible();
    expect(within(card).getByRole('button', { name: 'Add a note' })).toBeVisible();
  });
});

describe('Corkboard: the scene card is never stuck on “Opening…” (final review I3)', () => {
  it('Back with the card open closes it; coming forward again shows the board, not the card', async () => {
    const { a } = await twoChapters();
    openApp(`#/p/${pid}/s/${a}`);
    await findEditor();
    act(() => void (location.hash = `#/p/${pid}/corkboard`));
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Mud' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Scene card' }));
    expect(await dialog.findByLabelText('Scene title')).toHaveValue('Mud');
    // The browser's Back: the Write page again.
    act(() => void (location.hash = `#/p/${pid}/s/${a}`));
    await findEditor();
    expect(screen.queryByRole('dialog', { name: 'Scene card' })).toBeNull();
    // Forward: the corkboard, without the card.
    act(() => void (location.hash = `#/p/${pid}/corkboard`));
    expect(await screen.findByRole('button', { name: 'Mud' })).toBeVisible();
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole('dialog', { name: 'Scene card' })).toBeNull();
    expect(screen.queryByText('Opening…')).toBeNull();
  });

  it('a scene moved to the trash by a sync while its card is open: the card says so, and Close closes it', async () => {
    const { b } = await twoChapters();
    openApp(`#/p/${pid}/corkboard`);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Mud' }));
    const box = await screen.findByRole('dialog', { name: 'Scene card' });
    expect(await within(box).findByLabelText('Scene title')).toHaveValue('Mud');
    // What the sync does when another device trashed the open scene.
    act(() => useProject.getState().closeScene(pid, b));
    expect(await within(box).findByText('This scene is not here any more.')).toBeVisible();
    // Said to a screen reader, and focus stays in the dialog, on Close (step 7 N8).
    expect(within(box).getByRole('status')).toHaveTextContent('This scene is not here any more.');
    await waitFor(() => expect(within(box).getByRole('button', { name: 'Close' })).toHaveFocus());
    expect(within(box).queryByText('Opening…')).toBeNull();
    expect(within(box).queryByRole('link', { name: 'Open in Write' })).toBeNull();
    await user.click(within(box).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog', { name: 'Scene card' })).toBeNull();
  });
});
