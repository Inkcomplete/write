import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { addScene, findEditor, freshStore, openApp, typeAtEnd } from './testing';
import { bookHref } from './router';
import { flushPendingSave } from './autosave';
import { useProject } from './useProject';
import type { ProjectStore } from '../store/projectStore';
import type { BinderNode } from '../project/types';
import { ProjectStore as Store } from '../store/projectStore';
import { MemoryProvider, type MemoryBacking } from '../storage/memoryProvider';
import { setProviders } from '../storage/providers';
import { linkProject, openRemoteProject, syncOnce } from '../sync/syncEngine';
import { requestSync, whenSyncIdle } from '../sync/syncScheduler';

let store: ProjectStore;
let pid: string;
let ch: string;
let s1: string;
let s2: string;

beforeEach(async () => {
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
  ch = await store.createFolder(pid, null, 'The ferry', 'chapter');
  s1 = await addScene(store, pid, ch, 'Low water', 'The river dropped.');
  s2 = await addScene(store, pid, ch, 'High tide', 'It rose again.');
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const binder = () => within(screen.getByRole('navigation', { name: 'Binder' }));
const folderOf = async (id = ch) =>
  (await store.loadManifest(pid)).binder.find((n) => n.id === id) as Extract<BinderNode, { type: 'folder' }>;
async function openBook(hash = bookHref(pid)) {
  openApp(hash);
  await screen.findByRole('navigation', { name: 'Binder' });
  await binder().findByRole('link', { name: /Low water/ });
}
async function openMenu(name: string) {
  const user = userEvent.setup();
  await user.click(binder().getByRole('button', { name: `Actions for ${name}` }));
  return user;
}

describe('labels in the binder', () => {
  it('a screen reader hears a comma between two labels, not one run-together name', async () => {
    await store.setLabel(pid, s1, 'rework', true);
    await store.setLabel(pid, s1, 'needs-review', true);
    await openBook();
    expect(binder().getByRole('link', { name: 'Low water Rework, Needs review' })).toBeVisible();
    expect(within(binder().getByRole('link', { name: /^Low water/ })).getByText(',')).toHaveClass('sr-only');
  });

  it('shows a label after the title by name and a complete mark before it; an unknown label id is not shown', async () => {
    await store.setLabel(pid, s1, 'rework', true);
    await store.setLabel(pid, s1, 'gone-label', true);
    await store.setDone(pid, s1, true);
    await store.setLabel(pid, ch, 'sent-for-proofreading', true);
    await store.setFolderLabelNote(pid, ch, 'sent-for-proofreading', 'sent to Anna 3 March');
    await openBook();
    const link = binder().getByRole('link', { name: 'Complete Low water Rework' });
    expect(within(link).getByText('Rework')).toHaveClass('label-pill', 'label-red');
    expect(within(link).getByText('Complete')).toHaveClass('sr-only');
    expect(binder().getByRole('link', { name: 'High tide' })).toBeVisible();
    // A folder's label note is the pill's tooltip.
    const pill = within(binder().getByRole('button', { name: /^The ferry/ })).getByText('Sent for proofreading');
    expect(pill).toHaveAttribute('title', 'Sent for proofreading: sent to Anna 3 March');
  });

  it('Labels… on a chapter puts a label on it, takes it off, and keeps a note for it', async () => {
    await openBook();
    const user = await openMenu('The ferry');
    await user.click(binder().getByRole('button', { name: 'Labels…' }));
    const dialog = screen.getByRole('dialog', { name: 'Labels for “The ferry”' });
    const boxes = within(dialog).getAllByRole('checkbox');
    expect(boxes.map((b) => b.getAttribute('aria-label') ?? b.closest('label')!.textContent)).toEqual([
      'Needs review',
      'Rework',
      'Sent for proofreading',
    ]);
    expect(boxes[0]).toHaveFocus();
    // The tick shows at once, before the save lands (no flicker back to unticked).
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Sent for proofreading' }));
    expect(within(dialog).getByRole('checkbox', { name: 'Sent for proofreading' })).toBeChecked();
    await waitFor(async () => expect((await folderOf()).labels).toEqual(['sent-for-proofreading']));
    const note = within(dialog).getByRole('textbox', { name: 'Note for this label “Sent for proofreading”' });
    expect(within(dialog).getByText('Note for this label')).toBeVisible();
    await user.type(note, 'sent to Anna 3 March');
    await user.click(within(dialog).getByRole('button', { name: 'Done' }));
    await waitFor(async () => expect((await folderOf()).labelNotes).toEqual({ 'sent-for-proofreading': 'sent to Anna 3 March' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(binder().getByRole('button', { name: 'Actions for The ferry' })).toHaveFocus();
    expect(binder().getByRole('button', { name: /^The ferry/ })).toHaveTextContent('The ferry Sent for proofreading');
  });

  it('a note typed and left with Escape is kept, not thrown away', async () => {
    await store.setLabel(pid, ch, 'rework', true);
    await openBook();
    const user = await openMenu('The ferry');
    await user.click(binder().getByRole('button', { name: 'Labels…' }));
    await user.type(screen.getByRole('textbox', { name: 'Note for this label “Rework”' }), 'by Friday');
    await user.keyboard('{Escape}');
    await waitFor(async () => expect((await folderOf()).labelNotes).toEqual({ rework: 'by Friday' }));
  });

  it('a scene’s Labels… has no notes; ticking writes the scene file and leaves its text alone', async () => {
    await openBook();
    const user = await openMenu('Low water');
    await user.click(binder().getByRole('button', { name: 'Labels…' }));
    const dialog = screen.getByRole('dialog', { name: 'Labels for “Low water”' });
    await user.click(within(dialog).getByRole('checkbox', { name: 'Needs review' }));
    expect(within(dialog).queryByRole('textbox')).toBeNull();
    await waitFor(async () => expect((await store.readScene(pid, s1)).meta.labels).toEqual(['needs-review']));
    expect((await store.readScene(pid, s1)).body).toBe('The river dropped.');
    await user.click(within(dialog).getByRole('button', { name: 'Done' }));
    expect(await binder().findByRole('link', { name: 'Low water Needs review' })).toBeVisible();
  });

  it('Mark as complete and Mark as not complete, on a scene and a chapter', async () => {
    await openBook();
    let user = await openMenu('Low water');
    await user.click(binder().getByRole('button', { name: 'Mark as complete' }));
    expect(await binder().findByRole('link', { name: 'Complete Low water' })).toBeVisible();
    expect((await store.readScene(pid, s1)).meta.done).toBe(true);
    user = await openMenu('Low water');
    await user.click(binder().getByRole('button', { name: 'Mark as not complete' }));
    expect(await binder().findByRole('link', { name: 'Low water' })).toBeVisible();
    user = await openMenu('The ferry');
    await user.click(binder().getByRole('button', { name: 'Mark as complete' }));
    expect(await binder().findByRole('button', { name: 'Complete The ferry' })).toBeVisible();
    expect((await folderOf()).done).toBe(true);
  });

  it('a scene whose last typing could not be saved is not marked, and a banner says so until it is saved', async () => {
    await openBook(bookHref(pid, s1));
    const { editor } = await findEditor();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const write = vi.spyOn(store, 'writeScene').mockRejectedValue(new Error('disk full'));
    typeAtEnd(editor, ' Then it stopped.');
    const user = userEvent.setup();
    await user.click(binder().getByRole('link', { name: 'High tide' }));
    await findEditor();
    await (await openMenu('Low water')).click(binder().getByRole('button', { name: 'Mark as complete' }));
    const banner = await screen.findByText('“Low water” was not marked: its last changes could not be saved on this device yet. Try again once they are saved.');
    expect(banner).toHaveAttribute('role', 'alert');
    expect(banner).toBeVisible();
    expect((await store.readScene(pid, s1)).meta.done).toBeUndefined();
    expect(binder().getByRole('link', { name: 'Low water' })).toBeVisible();
    // Once the typing is saved, the banner goes.
    write.mockRestore();
    await act(() => flushPendingSave());
    await waitFor(() => expect(screen.queryByText(/was not marked/)).toBeNull());
    expect((await store.readScene(pid, s1)).body).toBe('The river dropped. Then it stopped.');
  });

  it('offers Mark chapter as complete once every scene in it is complete; one press marks it', async () => {
    await store.setDone(pid, s1, true);
    await openBook();
    expect(binder().queryByRole('button', { name: 'Mark chapter as complete' })).toBeNull();
    const user = await openMenu('High tide');
    await user.click(binder().getByRole('button', { name: 'Mark as complete' }));
    const hint = await binder().findByRole('button', { name: 'Mark chapter as complete' });
    await user.click(hint);
    await waitFor(async () => expect((await folderOf()).done).toBe(true));
    expect(binder().queryByRole('button', { name: 'Mark chapter as complete' })).toBeNull();
    expect(binder().getByRole('button', { name: 'Complete The ferry' })).toHaveFocus();
  });

  it('Show: one label dims the rows without it', async () => {
    await store.setLabel(pid, s1, 'rework', true);
    await openBook();
    const user = userEvent.setup();
    const show = binder().getByRole('combobox', { name: 'Show:' });
    expect([...show.querySelectorAll('option')].map((o) => o.textContent)).toEqual(['All', 'Needs review', 'Rework', 'Sent for proofreading']);
    expect(binder().getByRole('link', { name: 'High tide' }).closest('.binder-row')).not.toHaveClass('dimmed');
    await user.selectOptions(show, 'Rework');
    expect(binder().getByRole('link', { name: 'High tide' }).closest('.binder-row')).toHaveClass('dimmed');
    expect(binder().getByRole('link', { name: 'Low water Rework' }).closest('.binder-row')).not.toHaveClass('dimmed');
    await user.selectOptions(show, 'All');
    expect(binder().getByRole('link', { name: 'High tide' }).closest('.binder-row')).not.toHaveClass('dimmed');
  });

  it('the open scene is marked through its draft: words typed just before are kept, and the card shows the mark', async () => {
    await openBook(bookHref(pid, s1));
    const { editor } = await findEditor();
    typeAtEnd(editor, ' Then it stopped.');
    const user = await openMenu('Low water');
    await user.click(binder().getByRole('button', { name: 'Mark as complete' }));
    expect(screen.getByRole('checkbox', { name: 'Complete' })).toBeChecked();
    typeAtEnd(editor, ' Quiet.');
    await act(() => flushPendingSave());
    const { meta, body } = await store.readScene(pid, s1);
    expect(body).toBe('The river dropped. Then it stopped. Quiet.');
    expect(meta.done).toBe(true);
    expect(await binder().findByRole('link', { name: 'Complete Low water' })).toBeVisible();
  });

  it('works from the keyboard: the menu, the dialog, and focus back on the row’s button', async () => {
    await openBook();
    const user = userEvent.setup();
    binder().getByRole('button', { name: 'Actions for Low water' }).focus();
    await user.keyboard('{Enter}');
    binder().getByRole('button', { name: 'Labels…' }).focus();
    await user.keyboard('{Enter}');
    expect(screen.getByRole('checkbox', { name: 'Needs review' })).toHaveFocus();
    await user.keyboard(' ');
    await user.tab();
    await user.tab();
    await user.tab();
    expect(screen.getByRole('button', { name: 'Manage labels…' })).toHaveFocus();
    await user.tab();
    await user.tab();
    expect(screen.getByRole('checkbox', { name: 'Needs review' })).toHaveFocus(); // focus stays in the dialog
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(binder().getByRole('button', { name: /^Actions for Low water/ })).toHaveFocus();
    await waitFor(async () => expect((await store.readScene(pid, s1)).meta.labels).toEqual(['needs-review']));
  });
});

describe('managing labels', () => {
  async function openManager() {
    await openBook();
    const user = await openMenu('Low water');
    await user.click(binder().getByRole('button', { name: 'Labels…' }));
    await user.click(screen.getByRole('button', { name: 'Manage labels…' }));
    return { user, dialog: within(screen.getByRole('dialog', { name: 'Manage labels' })) };
  }

  it('Escape while a name is being typed puts the old name back and keeps the dialog; a second Escape closes it', async () => {
    const { user, dialog } = await openManager();
    const name = dialog.getByRole('textbox', { name: 'Name of the label “Rework”' });
    await user.clear(name);
    await user.type(name, 'Redo');
    await user.keyboard('{Escape}');
    expect(screen.getByRole('dialog', { name: 'Manage labels' })).toBeVisible();
    expect(name).toHaveValue('Rework');
    expect(name).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Manage labels' })).toBeNull();
    expect((await store.loadManifest(pid)).labels?.find((l) => l.id === 'rework')?.title ?? 'Rework').toBe('Rework');
  });

  it('renames, recolours and adds a label', async () => {
    const { user, dialog } = await openManager();
    const name = dialog.getByRole('textbox', { name: 'Name of the label “Rework”' });
    await user.clear(name);
    await user.type(name, 'Redo{Enter}');
    await user.selectOptions(await dialog.findByRole('combobox', { name: 'Colour of the label “Redo”' }), 'Violet');
    expect([...dialog.getByRole('combobox', { name: 'Colour of the label “Redo”' }).querySelectorAll('option')].map((o) => o.textContent)).toEqual([
      'Teal',
      'Amber',
      'Red',
      'Blue',
      'Violet',
      'Grey',
    ]);
    await user.click(dialog.getByRole('button', { name: 'Add a label' }));
    const added = await dialog.findByRole('textbox', { name: 'Name of the label “New label”' });
    await waitFor(() => expect(added).toHaveFocus());
    await user.keyboard('Ask Sam{Enter}');
    await waitFor(async () =>
      expect((await store.loadManifest(pid)).labels!.map((l) => [l.title, l.colour])).toEqual([
        ['Needs review', 'amber'],
        ['Redo', 'violet'],
        ['Sent for proofreading', 'blue'],
        ['Ask Sam', 'teal'],
      ]),
    );
    // Later saves leave focus where the writer put it (not back on the new label’s name).
    const del = dialog.getByRole('button', { name: 'Delete the label “Needs review”' });
    del.focus();
    await act(() => useProject.getState().renameLabel('sent-for-proofreading', 'Proofs'));
    await dialog.findByRole('textbox', { name: 'Name of the label “Proofs”' });
    expect(del).toHaveFocus();
    // Done goes back to the scene’s labels, which show the new names.
    await user.click(dialog.getByRole('button', { name: 'Done' }));
    expect(within(screen.getByRole('dialog', { name: 'Labels for “Low water”' })).getByRole('checkbox', { name: 'Ask Sam' })).toBeVisible();
  });

  it('an empty name keeps the old one', async () => {
    const { user, dialog } = await openManager();
    const name = dialog.getByRole('textbox', { name: 'Name of the label “Rework”' });
    await user.clear(name);
    await user.tab();
    expect(name).toHaveValue('Rework');
    expect((await store.loadManifest(pid)).labels!.map((l) => l.title)).toContain('Rework');
  });

  it('Delete asks first, counting the places the label is used, then deletes', async () => {
    await store.setLabel(pid, ch, 'rework', true);
    await store.setLabel(pid, s2, 'rework', true);
    const { user, dialog } = await openManager();
    await user.click(dialog.getByRole('button', { name: 'Delete the label “Rework”' }));
    const confirm = screen.getByRole('dialog', { name: 'Delete the label “Rework”? It is removed from 2 places.' });
    await user.click(within(confirm).getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('button', { name: 'Delete the label “Rework”' })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Delete the label “Needs review”' }));
    expect(screen.getByRole('dialog', { name: 'Delete the label “Needs review”? It is removed from 0 places.' })).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await store.setLabel(pid, s1, 'sent-for-proofreading', true);
    await user.click(screen.getByRole('button', { name: 'Delete the label “Rework”' }));
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(async () => expect((await store.loadManifest(pid)).labels!.map((l) => l.id)).not.toContain('rework'));
    expect((await folderOf()).labels).toBeUndefined();
    expect(screen.getByRole('button', { name: 'Add a label' })).toHaveFocus();
  });

  it('says 1 place, not 1 places', async () => {
    await store.setLabel(pid, ch, 'rework', true);
    const { user, dialog } = await openManager();
    await user.click(dialog.getByRole('button', { name: 'Delete the label “Rework”' }));
    expect(screen.getByRole('dialog', { name: 'Delete the label “Rework”? It is removed from 1 place.' })).toBeVisible();
  });
});

describe('labels and the complete mark on the scene card', () => {
  it('the card ticks the complete mark and labels through the draft; status stays the fixed five', async () => {
    await openBook(bookHref(pid, s1));
    await findEditor();
    const user = userEvent.setup();
    const card = within(screen.getByRole('complementary', { name: 'Inspector' }));
    expect([...card.getByLabelText('Status').querySelectorAll('option')].map((o) => o.textContent)).toEqual([
      'To write',
      'Outline',
      'First draft',
      'Revised',
      'Final',
    ]);
    await user.click(card.getByRole('checkbox', { name: 'Complete' }));
    const labels = card.getByRole('group', { name: 'Labels' });
    await user.click(within(labels).getByRole('checkbox', { name: 'Rework' }));
    await act(() => flushPendingSave());
    const { meta, body } = await store.readScene(pid, s1);
    expect(meta).toMatchObject({ done: true, labels: ['rework'], status: 'to-write' });
    expect(body).toBe('The river dropped.');
    await user.click(card.getByRole('button', { name: 'Manage labels…' }));
    expect(screen.getByRole('dialog', { name: 'Manage labels' })).toBeVisible();
  });
});

describe('labels on the corkboard and the plot grid', () => {
  it('cards show the complete mark and labels; the group header counts complete scenes', async () => {
    await store.setDone(pid, s1, true);
    await store.setLabel(pid, s2, 'needs-review', true);
    await store.setLabel(pid, ch, 'rework', true);
    openApp(`#/p/${pid}/corkboard`);
    const heading = await screen.findByRole('heading', { name: /The ferry/ });
    expect(heading).toHaveTextContent('Chapter 1 · The ferry · 2 scenes · 6 words · 1 of 2 complete');
    expect(within(heading.closest('section')!).getByText('Rework', { selector: '.label-pill' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Complete Low water' })).toBeVisible();
    const card = screen.getByRole('button', { name: 'High tide' }).closest('li')!;
    expect(within(card).getByText('Needs review')).toHaveClass('label-pill', 'label-amber');
  });

  it('plot grid rows show the complete mark and labels', async () => {
    await store.setDone(pid, s1, true);
    await store.setLabel(pid, s2, 'needs-review', true);
    openApp(`#/p/${pid}/plot`);
    const row = (await screen.findByRole('rowheader', { name: /Low water/ }));
    expect(row).toHaveTextContent('Complete');
    expect(within(row).getByRole('link', { name: 'Complete Low water' })).toBeVisible();
    expect(within(screen.getByRole('rowheader', { name: /High tide/ })).getByText('Needs review')).toHaveClass('label-pill');
  });
});

describe('labels on two devices, in the real editor', () => {
  afterEach(async () => {
    await whenSyncIdle();
    setProviders(null);
  });

  it('typing in the open scene while a pass joins the other device’s label: the words and both labels are kept', async () => {
    const backing: MemoryBacking = new Map();
    const provider = new MemoryProvider(backing, 'gdrive');
    setProviders({ gdrive: provider });
    const { ref } = await linkProject(store, provider, pid);
    await openBook(bookHref(pid, s1));
    const { editor } = await findEditor();
    await whenSyncIdle();
    // The other device puts a label on the scene and syncs.
    const other = new Store(`other-${Date.now()}`);
    await other.open();
    const otherProvider = new MemoryProvider(backing, 'gdrive');
    await openRemoteProject(other, otherProvider, ref);
    await other.setLabel(pid, s1, 'needs-review', true);
    await syncOnce(other, otherProvider, pid);
    // This device puts another label on it (through its card), and the writer types while the next pass reads the scene.
    await act(() => useProject.getState().setLabel(s1, 'rework', true));
    const read = provider.read.bind(provider);
    let typed = false;
    vi.spyOn(provider, 'read').mockImplementation(async (r, path) => {
      const got = await read(r, path);
      if (path === `manuscript/${s1}.md` && !typed) {
        typed = true;
        typeAtEnd(editor, ' Typed during the pass.');
      }
      return got;
    });
    requestSync('now');
    await whenSyncIdle();
    expect(typed).toBe(true);
    await act(() => flushPendingSave());
    expect(await store.listConflicts(pid)).toEqual([]);
    const scene = await store.readScene(pid, s1);
    expect(scene.body).toBe('The river dropped. Typed during the pass.');
    expect(new Set(scene.meta.labels)).toEqual(new Set(['rework', 'needs-review']));
    expect(await binder().findByRole('link', { name: /^Low water/ })).toHaveAccessibleName(/Needs review/);
  });
});
