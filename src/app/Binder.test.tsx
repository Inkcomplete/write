import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { addScene, findEditor, freshStore, openApp as open, typeAtEnd, typeText } from './testing';
import { flushPendingSave } from './autosave';
import { bookHref } from './router';
import type { ProjectStore } from '../store/projectStore';
import type { BinderNode } from '../project/types';

let store: ProjectStore;
let pid: string;

beforeEach(async () => {
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const binder = () => within(screen.getByRole('navigation', { name: 'Binder' }));
/** The binder as nested titles, read from the page. */
function outline(list: HTMLElement = binder().getAllByRole('list')[0]!): unknown[] {
  return [...list.children].map((li) => {
    const label = li.querySelector('a, .binder-folder')!.textContent;
    const sub = li.querySelector(':scope > ul');
    return sub ? [label, outline(sub as HTMLElement)] : label;
  });
}
async function openApp(hash: string) {
  open(hash);
  await screen.findByRole('navigation', { name: 'Binder' });
}
const stored = async (): Promise<BinderNode[]> => (await store.loadManifest(pid)).binder;

describe('Binder', () => {
  it('adds a chapter and a scene, and shows them in order', async () => {
    await openApp(bookHref(pid));
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Add chapter' }));
    await user.click(await binder().findByRole('button', { name: 'Untitled chapter' }));
    expect(binder().getByRole('button', { name: 'Untitled chapter' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(binder().getByRole('button', { name: 'Add scene' }));
    await findEditor();
    const [chapter] = await stored();
    const first = chapter!.type === 'folder' ? chapter!.children[0]!.id : '';
    expect(location.hash).toBe(bookHref(pid, first));

    // With no folder selected, a new scene joins the open scene's folder.
    await user.click(binder().getByRole('link', { name: 'Untitled scene' }));
    await user.click(binder().getByRole('button', { name: 'Add scene' }));
    await waitFor(() => expect(location.hash).not.toBe(bookHref(pid, first)));
    await user.click(binder().getByRole('button', { name: 'Add chapter' }));
    await waitFor(() =>
      expect(outline()).toEqual([
        ['Untitled chapter', ['Untitled scene', 'Untitled scene']],
        ['Untitled chapter', []],
      ]),
    );
    const tree = await stored();
    expect(tree.map((n) => n.type === 'folder' && n.level)).toEqual(['chapter', 'chapter']);
  });

  it('adds a scene at the top level when nothing is selected or open', async () => {
    await openApp(bookHref(pid));
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Add scene' }));
    await findEditor();
    expect(await stored()).toEqual([{ id: expect.any(String), type: 'scene' }]);
  });

  it('Move up / Move down reorder a scene and persist', async () => {
    const a = await addScene(store, pid, null, 'A');
    const b = await addScene(store, pid, null, 'B');
    const c = await addScene(store, pid, null, 'C');
    await openApp(bookHref(pid));
    const user = userEvent.setup();
    await user.click(await binder().findByRole('button', { name: 'Actions for C' }));
    await user.click(binder().getByRole('button', { name: 'Move up' }));
    await waitFor(() => expect(outline()).toEqual(['A', 'C', 'B']));
    expect((await stored()).map((n) => n.id)).toEqual([a, c, b]);
    expect(binder().getByRole('button', { name: 'Actions for C' })).toHaveFocus();

    await user.click(binder().getByRole('button', { name: 'Actions for A' }));
    expect(binder().getByRole('button', { name: 'Move up' })).toBeDisabled();
    await user.click(binder().getByRole('button', { name: 'Move down' }));
    await waitFor(() => expect(outline()).toEqual(['C', 'A', 'B']));
    expect((await stored()).map((n) => n.id)).toEqual([c, a, b]);
  });

  it('Move into… puts a scene last in another chapter and persists', async () => {
    const one = await store.createFolder(pid, null, 'One', 'chapter');
    const two = await store.createFolder(pid, null, 'Two', 'chapter');
    const a = await addScene(store, pid, one, 'A');
    const b = await addScene(store, pid, two, 'B');
    await openApp(bookHref(pid));
    const user = userEvent.setup();
    await user.click(binder().getByRole('button', { name: 'Actions for A' }));
    await user.click(binder().getByRole('button', { name: 'Move into…' }));
    const options = binder().getByRole('group', { name: 'Move A into' });
    // Its current parent is not offered.
    expect(within(options).getAllByRole('button').map((o) => o.textContent)).toEqual(['Top level', 'Two']);
    expect(within(options).getAllByRole('button')[0]).toHaveFocus();
    await user.click(within(options).getByRole('button', { name: 'Two' }));
    await waitFor(() => expect(outline()).toEqual([['One', []], ['Two', ['B', 'A']]]));
    const tree = await stored();
    expect(tree[1]).toMatchObject({ id: two, children: [{ id: b }, { id: a }] });
    expect(binder().getByRole('button', { name: 'Actions for A' })).toHaveFocus();
  });

  it('Move into… never offers a folder itself or its descendants', async () => {
    const one = await store.createFolder(pid, null, 'One', 'act');
    const inner = await store.createFolder(pid, one, 'Inner', 'chapter');
    await store.createFolder(pid, inner, 'Deep', 'chapter');
    await store.createFolder(pid, null, 'Other', 'chapter');
    await addScene(store, pid, null, 'Loose');
    await openApp(bookHref(pid));
    const user = userEvent.setup();
    await user.click(binder().getByRole('button', { name: 'Actions for One' }));
    await user.click(binder().getByRole('button', { name: 'Move into…' }));
    const names = within(binder().getByRole('group', { name: 'Move One into' }))
      .getAllByRole('button')
      .map((o) => o.textContent);
    expect(names).toEqual(['Other']); // not itself, its descendants, or Top level (its parent)

    await user.keyboard('{Escape}');
    await user.click(binder().getByRole('button', { name: 'Actions for Deep' }));
    await user.click(binder().getByRole('button', { name: 'Move into…' }));
    const options = within(binder().getByRole('group', { name: 'Move Deep into' })).getAllByRole('button');
    expect(options.map((o) => o.textContent)).toEqual(['Top level', 'One', 'Other']);
    // Indented by depth.
    expect(options.map((o) => o.style.paddingLeft)).toEqual(['0.5rem', '1.5rem', '1.5rem']);
  });

  it('Move into… says so when there is nowhere else to go', async () => {
    await addScene(store, pid, null, 'A');
    await openApp(bookHref(pid));
    const user = userEvent.setup();
    await user.click(binder().getByRole('button', { name: 'Actions for A' }));
    await user.click(binder().getByRole('button', { name: 'Move into…' }));
    const group = binder().getByRole('group', { name: 'Move A into' });
    expect(group).toHaveTextContent('No other places');
    expect(group).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(binder().getByRole('button', { name: 'Actions for A' })).toHaveFocus();
  });

  it('Escape closes Move into… without moving', async () => {
    const one = await store.createFolder(pid, null, 'One', 'chapter');
    await addScene(store, pid, one, 'A');
    await openApp(bookHref(pid));
    const before = await stored();
    const user = userEvent.setup();
    const trigger = binder().getByRole('button', { name: 'Actions for A' });
    await user.click(trigger);
    await user.click(binder().getByRole('button', { name: 'Move into…' }));
    await user.keyboard('{Escape}');
    expect(binder().queryByRole('group')).toBeNull();
    expect(trigger).toHaveFocus();
    expect(await stored()).toEqual(before);
  });

  it('Escape closes a row menu and returns focus to its button', async () => {
    await addScene(store, pid, null, 'A');
    await openApp(bookHref(pid));
    const user = userEvent.setup();
    const trigger = await binder().findByRole('button', { name: 'Actions for A' });
    await user.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    await user.keyboard('{Escape}');
    expect(binder().queryByRole('button', { name: 'Move up' })).toBeNull();
    expect(trigger).toHaveFocus();
  });

  it('renames a chapter inline: Enter commits, Escape cancels', async () => {
    const ch = await store.createFolder(pid, null, 'Untitled chapter', 'chapter');
    await openApp(bookHref(pid));
    const user = userEvent.setup();
    await user.click(await binder().findByRole('button', { name: 'Actions for Untitled chapter' }));
    await user.click(binder().getByRole('button', { name: 'Rename' }));
    const field = binder().getByRole('textbox', { name: 'Chapter title' });
    expect(field).toHaveFocus();
    await user.clear(field);
    await user.type(field, 'The Ford{Enter}');
    expect(await binder().findByRole('button', { name: 'The Ford' })).toHaveFocus();
    expect((await stored())[0]).toMatchObject({ id: ch, title: 'The Ford' });

    await user.click(binder().getByRole('button', { name: 'Actions for The Ford' }));
    await user.click(binder().getByRole('button', { name: 'Rename' }));
    await user.type(binder().getByRole('textbox', { name: 'Chapter title' }), ' again{Escape}');
    expect(binder().queryByRole('textbox')).toBeNull();
    expect(binder().getByRole('button', { name: 'The Ford' })).toBeVisible();
    expect((await stored())[0]).toMatchObject({ title: 'The Ford' });
  });

  it('offers Rename for scenes and sketchpads too, after Move into…', async () => {
    await addScene(store, pid, null, 'A');
    await store.createScene(pid, null, 'Scraps', 'note');
    await openApp(bookHref(pid));
    const user = userEvent.setup();
    for (const name of ['A', 'Scraps']) {
      await user.click(await binder().findByRole('button', { name: `Actions for ${name}` }));
      const items = within(document.querySelector<HTMLElement>('.row-menu')!)
        .getAllByRole('button')
        .map((b) => b.textContent);
      expect(items.indexOf('Rename')).toBe(items.indexOf('Move into…') + 1);
      await user.click(binder().getByRole('button', { name: `Actions for ${name}` }));
    }
  });

  it('renames a scene inline: Enter keeps, Escape does not, leaving keeps; focus goes back to its link', async () => {
    const a = await addScene(store, pid, null, 'Low water', 'The river dropped.');
    await addScene(store, pid, null, 'High tide');
    await openApp(bookHref(pid));
    const user = userEvent.setup();
    await user.click(await binder().findByRole('button', { name: 'Actions for Low water' }));
    await user.click(binder().getByRole('button', { name: 'Rename' }));
    const field = binder().getByRole('textbox', { name: 'Scene title' });
    expect(field).toHaveFocus();
    expect(field).toHaveValue('Low water');
    await user.clear(field);
    await user.type(field, 'Slack water{Enter}');
    expect(await binder().findByRole('link', { name: 'Slack water' })).toHaveFocus();
    await waitFor(async () => expect((await store.readScene(pid, a)).meta.title).toBe('Slack water'));
    expect((await store.readScene(pid, a)).body).toBe('The river dropped.');

    await user.click(binder().getByRole('button', { name: 'Actions for Slack water' }));
    await user.click(binder().getByRole('button', { name: 'Rename' }));
    await user.type(binder().getByRole('textbox', { name: 'Scene title' }), ' again{Escape}');
    expect(binder().queryByRole('textbox')).toBeNull();
    expect(binder().getByRole('link', { name: 'Slack water' })).toHaveFocus();
    expect((await store.readScene(pid, a)).meta.title).toBe('Slack water');

    await user.click(binder().getByRole('button', { name: 'Actions for Slack water' }));
    await user.click(binder().getByRole('button', { name: 'Rename' }));
    await user.type(binder().getByRole('textbox', { name: 'Scene title' }), ', later');
    await user.click(binder().getByRole('link', { name: 'High tide' }));
    await waitFor(async () => expect((await store.readScene(pid, a)).meta.title).toBe('Slack water, later'));
    expect(await binder().findByRole('link', { name: 'Slack water, later' })).toBeVisible();
  });

  it('renames a sketchpad inline, its field named Sketchpad title', async () => {
    const note = (await store.createScene(pid, null, 'Scraps', 'note')).id;
    await openApp(bookHref(pid));
    const user = userEvent.setup();
    await user.click(await binder().findByRole('button', { name: 'Actions for Scraps' }));
    await user.click(binder().getByRole('button', { name: 'Rename' }));
    const field = binder().getByRole('textbox', { name: 'Sketchpad title' });
    expect(field).toHaveFocus();
    await user.clear(field);
    await user.type(field, '  Harbour words  {Enter}');
    expect(await binder().findByRole('link', { name: 'Sketchpad Harbour words' })).toHaveFocus();
    await waitFor(async () => expect((await store.readScene(pid, note)).meta.title).toBe('Harbour words'));
    expect((await store.readScene(pid, note)).meta.page).toBe('note');
  });

  it('an untitled scene opens an empty field; an empty or unchanged name writes nothing', async () => {
    const a = await addScene(store, pid, null, '');
    const b = await addScene(store, pid, null, 'Named');
    const write = vi.spyOn(store, 'setSceneTitle');
    await openApp(bookHref(pid));
    const user = userEvent.setup();
    await user.click(await binder().findByRole('button', { name: 'Actions for Untitled scene' }));
    await user.click(binder().getByRole('button', { name: 'Rename' }));
    const field = binder().getByRole('textbox', { name: 'Scene title' });
    expect(field).toHaveValue('');
    await user.type(field, '   {Enter}');
    expect(await binder().findByRole('link', { name: 'Untitled scene' })).toHaveFocus();

    await user.click(binder().getByRole('button', { name: 'Actions for Named' }));
    await user.click(binder().getByRole('button', { name: 'Rename' }));
    await user.keyboard('{Enter}');
    expect(await binder().findByRole('link', { name: 'Named' })).toHaveFocus();
    expect(write).not.toHaveBeenCalled();
    expect((await store.readScene(pid, a)).meta.title).toBe('');
    expect((await store.readScene(pid, b)).meta.title).toBe('Named');
  });

  it('the open scene is renamed through its draft: the card shows it, and later typing keeps it and the words', async () => {
    const a = await addScene(store, pid, null, 'Low water', 'The river dropped.');
    await openApp(bookHref(pid, a));
    const { editor } = await findEditor();
    typeAtEnd(editor, ' Then it stopped.');
    const user = userEvent.setup();
    await user.click(binder().getByRole('button', { name: 'Actions for Low water' }));
    await user.click(binder().getByRole('button', { name: 'Rename' }));
    const field = binder().getByRole('textbox', { name: 'Scene title' });
    await user.clear(field);
    await user.type(field, 'Slack water{Enter}');
    const card = document.getElementById('card-title') as HTMLInputElement;
    expect(card).toHaveValue('Slack water');
    typeAtEnd(editor, ' Quiet.');
    await act(() => flushPendingSave());
    const { meta, body } = await store.readScene(pid, a);
    expect(body).toBe('The river dropped. Then it stopped. Quiet.');
    expect(meta.title).toBe('Slack water');
    expect(await binder().findByRole('link', { name: 'Slack water' })).toBeVisible();
  });

  it('a scene whose last changes could not be saved is not renamed, and a banner says so', async () => {
    const a = await addScene(store, pid, null, 'Low water', 'The river dropped.');
    await addScene(store, pid, null, 'High tide');
    await openApp(bookHref(pid, a));
    const { editor } = await findEditor();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const write = vi.spyOn(store, 'writeScene').mockRejectedValue(new Error('disk full'));
    typeAtEnd(editor, ' Then it stopped.');
    const user = userEvent.setup();
    await user.click(binder().getByRole('link', { name: 'High tide' }));
    await findEditor();
    await user.click(binder().getByRole('button', { name: 'Actions for Low water' }));
    await user.click(binder().getByRole('button', { name: 'Rename' }));
    const field = binder().getByRole('textbox', { name: 'Scene title' });
    await user.clear(field);
    await user.type(field, 'Slack water{Enter}');
    const banner = await screen.findByText(
      '“Low water” was not renamed: its last changes could not be saved on this device yet. Try again once they are saved.',
    );
    expect(banner).toHaveAttribute('role', 'alert');
    expect((await store.readScene(pid, a)).meta.title).toBe('Low water');
    expect(binder().getByRole('link', { name: 'Low water' })).toBeVisible();
    write.mockRestore();
    await act(() => flushPendingSave());
    await waitFor(() => expect(screen.queryByText(/was not renamed/)).toBeNull());
    expect((await store.readScene(pid, a)).body).toBe('The river dropped. Then it stopped.');
  });

  it('a screenplay scene has no Rename (its title is its scene heading); a screenplay’s sketchpad has', async () => {
    const script = (await store.createProject('Harbour Lights', 'screenplay')).id;
    await addScene(store, script, null, 'Dock', 'INT. DOCK - NIGHT\n\nRain.');
    await store.createScene(script, null, 'Ideas', 'note');
    await openApp(bookHref(script));
    const user = userEvent.setup();
    await user.click(await binder().findByRole('button', { name: 'Actions for INT. DOCK - NIGHT' }));
    expect(binder().queryByRole('button', { name: 'Rename' })).toBeNull();
    await user.click(binder().getByRole('button', { name: 'Actions for Ideas' }));
    await user.click(binder().getByRole('button', { name: 'Rename' }));
    expect(binder().getByRole('textbox', { name: 'Sketchpad title' })).toHaveValue('Ideas');
  });

  it('trashing a folder asks first and removes its scenes from the binder', async () => {
    const ch = await store.createFolder(pid, null, 'One', 'chapter');
    await addScene(store, pid, ch, 'A', 'Alpha beta.');
    await addScene(store, pid, ch, 'B', 'Gamma.');
    await addScene(store, pid, null, 'C', 'Delta.');
    await openApp(bookHref(pid));
    const user = userEvent.setup();
    await user.click(await binder().findByRole('button', { name: 'Actions for One' }));
    await user.click(binder().getByRole('button', { name: 'Move to trash' }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('Move “One” and its 2 scenes to trash?');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(outline()).toEqual([['One', ['A', 'B']], 'C']);

    await user.click(binder().getByRole('button', { name: 'Actions for One' }));
    await user.click(binder().getByRole('button', { name: 'Move to trash' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Move to trash' }));
    await waitFor(() => expect(outline()).toEqual(['C']));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(binder().getByText('1 word')).toBeVisible();
    expect((await store.sceneIndex(pid)).map((e) => e.title)).toEqual(['C']);
  });

  it('trashes an empty scene without asking, and leaves it if it was open', async () => {
    const a = await addScene(store, pid, null, 'A');
    await addScene(store, pid, null, 'B');
    await openApp(bookHref(pid, a));
    await findEditor();
    const user = userEvent.setup();
    await user.click(binder().getByRole('button', { name: 'Actions for A' }));
    await user.click(binder().getByRole('button', { name: 'Move to trash' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(outline()).toEqual(['B']));
    expect(location.hash).toBe(bookHref(pid));
    expect(await screen.findByText('Choose a scene from the binder.')).toBeVisible();
  });

  it('trashing a scene that has words asks first', async () => {
    const a = await addScene(store, pid, null, 'Low water', 'The river dropped.');
    await addScene(store, pid, null, 'B');
    await openApp(bookHref(pid));
    const user = userEvent.setup();
    await user.click(await binder().findByRole('button', { name: 'Actions for Low water' }));
    await user.click(binder().getByRole('button', { name: 'Move to trash' }));
    const dialog = screen.getByRole('dialog', { name: 'Move this scene to the trash?' });
    expect(dialog).toHaveTextContent('“Low water” has 3 words. You can get it back from the Trash page.');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(outline()).toEqual(['Low water', 'B']);

    await user.click(binder().getByRole('button', { name: 'Actions for Low water' }));
    await user.click(binder().getByRole('button', { name: 'Move to trash' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Move to trash' }));
    await waitFor(() => expect(outline()).toEqual(['B']));
    await expect(store.readScene(pid, a)).rejects.toThrow();
  });

  it('counts words typed but not yet saved when deciding to ask', async () => {
    const a = await addScene(store, pid, null, 'A');
    await openApp(bookHref(pid, a));
    const { editor } = await findEditor();
    typeText(editor, 'Fresh words here.');
    const user = userEvent.setup();
    await user.click(binder().getByRole('button', { name: 'Actions for A' }));
    await user.click(binder().getByRole('button', { name: 'Move to trash' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('“A” has 3 words.');
  });

  it('does not trash a scene whose last changes could not be saved', async () => {
    const a = await addScene(store, pid, null, 'A');
    await openApp(bookHref(pid, a));
    const { editor } = await findEditor();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(store, 'writeScene').mockRejectedValue(new Error('disk full'));
    typeText(editor, 'Unsaved.');
    const user = userEvent.setup();
    await user.click(binder().getByRole('button', { name: 'Actions for A' }));
    await user.click(binder().getByRole('button', { name: 'Move to trash' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Move to trash' }));
    expect(await screen.findByText('Could not save your last changes on this device.')).toBeVisible();
    expect(outline()).toEqual(['A']);
    expect(location.hash).toBe(bookHref(pid, a));
    expect((await findEditor()).box).toHaveTextContent('Unsaved.');
    expect((await store.readScene(pid, a)).meta.id).toBe(a);
  });

  it('shows untitled scenes as "Untitled scene"', async () => {
    await addScene(store, pid, null, '');
    await openApp(bookHref(pid));
    expect(await binder().findByRole('link', { name: 'Untitled scene' })).toBeVisible();
    expect(binder().getByRole('button', { name: 'Actions for Untitled scene' })).toBeVisible();
  });

  it('shows the manuscript total in the binder footer', async () => {
    const ch = await store.createFolder(pid, null, 'One', 'chapter');
    await addScene(store, pid, ch, 'A', 'word '.repeat(1200));
    await addScene(store, pid, null, 'B', 'The river dropped.');
    await openApp(bookHref(pid));
    expect(await binder().findByText('1,203 words')).toBeVisible();
  });
});
