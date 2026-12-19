// `Attach to…` (Task 9b): every note in the margin and in Procrastinote can be moved onto a scene or
// note page, a chapter or section, a story bible entry, a storyline, a happening, or made loose.
// Each move is one new `attach` file under notes/; nothing else in the book changes.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { addScene, freshStore, openApp } from './testing';
import { flushPendingSave } from './autosave';
import { bookHref, notesHref } from './router';
import { attachChoices } from './AttachDialog';
import { bookShapeNow } from './bookShape';
import { useProject } from './useProject';
import { useNotes } from '../notes/useNotes';
import { parseNoteFile } from '../notes/noteFile';
import { makeAnchor } from '../notes/anchor';
import type { ProjectStore } from '../store/projectStore';
import type { NoteEvent, NoteTarget } from '../notes/types';

let store: ProjectStore;
let pid: string;
let ferry: string;
let landfall: string;
let ideas: string;
let mara: string;
let keep: string;
let debt: string;
let signs: string;

const BODY = 'The lamp was dark.\n\nShe counted the boats.';

beforeEach(async () => {
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
  await store.updateBinder(pid, (b) => [
    ...b,
    {
      id: 'ch1',
      type: 'folder',
      title: 'The Storm',
      level: 'chapter',
      children: [{ id: 'sec1', type: 'folder', title: 'Landing', level: 'section', children: [] }],
    },
  ]);
  ferry = await addScene(store, pid, 'ch1', 'Night ferry', BODY);
  landfall = await addScene(store, pid, 'sec1', 'Landfall', 'Sand.');
  ideas = (await store.createScene(pid, null, 'Ideas', 'note')).id;
  mara = (await store.createBibleEntry(pid, 'character', 'Mara')).id;
  keep = (await store.createBibleEntry(pid, 'place', 'The Keep')).id;
  const opening = await store.addPlotColumn(pid, { name: 'Opening' });
  debt = await store.addStoryline(pid, { name: 'Debt' });
  signs = await store.addHappening(pid, { columnId: opening, storylineId: debt, title: 'Signs' });
});

afterEach(async () => {
  cleanup();
  await flushPendingSave();
});

let t = 0;
async function put(e: Partial<NoteEvent> & Pick<NoteEvent, 'id' | 'kind' | 'note'>): Promise<void> {
  t++;
  await store.addNoteEvent(pid, { source: 'writer', at: `2026-12-06T12:00:${String(t % 60).padStart(2, '0')}Z`, text: '', ...e });
  if (useNotes.getState().projectId === pid) await act(() => useNotes.getState().load(pid));
}
const noteOn = (id: string, target: NoteTarget | null, text: string) => put({ id, kind: 'note', note: id, target, on: '', text });
const onWords = (quote: string): NoteTarget => {
  const plain = 'The lamp was dark.\nShe counted the boats.';
  const at = plain.indexOf(quote);
  return { kind: 'scene', id: ferry, anchor: makeAnchor(plain, at, at + quote.length) };
};

async function files() {
  return store.listNoteFiles(pid);
}
const others = async () => ({
  files: (await store.db.files.where('projectId').equals(pid).toArray()).filter((r) => !r.path.startsWith('notes/')),
  index: await store.db.sceneIndex.where('projectId').equals(pid).toArray(),
  project: await store.db.projects.get(pid),
});

async function openNotes() {
  openApp(notesHref(pid));
  await screen.findByRole('heading', { level: 2, name: 'Procrastinote notes' });
}
const live = () => screen.getByRole('status', { name: 'Note changes' });

/** Opens the post-it and its `Attach to…`, and returns the dialog. */
async function attachDialog(article: RegExp | string) {
  const user = userEvent.setup();
  const postIt = await screen.findByRole('article', { name: article });
  await user.click(postIt);
  await user.click(within(postIt).getByRole('button', { name: /^Attach to…: / }));
  return { user, postIt, dialog: await screen.findByRole('dialog', { name: 'Attach this note' }) };
}

describe('the dialog', () => {
  it('offers the six kinds, starts on where the note is, and names things as the binder does', async () => {
    await noteOn('n1', null, 'Loose thought');
    await openNotes();
    const { dialog } = await attachDialog('Loose note');
    const kinds = within(dialog).getByRole('group', { name: 'Attach it to' });
    expect(within(kinds).getAllByRole('radio').map((r) => r.closest('label')!.textContent)).toEqual([
      'A scene or sketchpad',
      'A chapter or section',
      'A story bible entry',
      'A storyline',
      'A happening',
      'Nothing: make it a loose note',
    ]);
    expect(within(kinds).getByRole('radio', { name: 'Nothing: make it a loose note' })).toBeChecked();
    expect(within(kinds).getByRole('radio', { name: 'Nothing: make it a loose note' })).toHaveFocus();
    expect(within(dialog).getByRole('button', { name: 'Attach' })).toBeVisible();
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeVisible();

    const user = userEvent.setup();
    await user.click(within(kinds).getByRole('radio', { name: 'A scene or sketchpad' }));
    expect(within(within(dialog).getByRole('combobox', { name: 'Scene' })).getAllByRole('option').map((o) => o.textContent)).toEqual([
      '1.1.1 Landfall',
      '1.2 Night ferry',
      'Ideas',
    ]);
    await user.click(within(kinds).getByRole('radio', { name: 'A chapter or section' }));
    expect(within(within(dialog).getByRole('combobox', { name: 'Chapter or section' })).getAllByRole('option').map((o) => o.textContent)).toEqual([
      'Chapter 1: The Storm',
      'Section 1.1: Landing',
    ]);
    await user.click(within(kinds).getByRole('radio', { name: 'A story bible entry' }));
    const entry = within(dialog).getByRole('combobox', { name: 'Entry' });
    expect([...entry.querySelectorAll('optgroup')].map((g) => g.label)).toEqual(['Characters', 'Places']);
    expect(within(entry).getAllByRole('option').map((o) => o.textContent)).toEqual(['Mara', 'The Keep']);
    await user.click(within(kinds).getByRole('radio', { name: 'A storyline' }));
    expect(within(within(dialog).getByRole('combobox', { name: 'Storyline' })).getAllByRole('option').map((o) => o.textContent)).toEqual(['Debt']);
    await user.click(within(kinds).getByRole('radio', { name: 'A happening' }));
    expect(within(within(dialog).getByRole('combobox', { name: 'Happening' })).getAllByRole('option').map((o) => o.textContent)).toEqual(['Signs · Opening']);
  });

  it('a kind the book has none of cannot be chosen', async () => {
    await store.removeStoryline(pid, debt);
    await noteOn('n1', null, 'Loose thought');
    await openNotes();
    const { dialog } = await attachDialog('Loose note');
    expect(within(dialog).getByRole('radio', { name: 'A storyline' })).toBeDisabled();
    expect(within(dialog).getByRole('radio', { name: 'A happening' })).toBeDisabled();
    expect(within(dialog).getByRole('radio', { name: 'A scene or sketchpad' })).toBeEnabled();
  });

  it('Cancel writes nothing and puts focus back on Attach to…', async () => {
    await noteOn('n1', null, 'Loose thought');
    await openNotes();
    const { user, postIt, dialog } = await attachDialog('Loose note');
    const before = await files();
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(await files()).toEqual(before);
    await waitFor(() => expect(within(postIt).getByRole('button', { name: /^Attach to…: / })).toHaveFocus());
  });

  it('a note on an old plot grid cell not on the board starts on a place, never on making it loose', async () => {
    await noteOn('n1', { kind: 'cell', scene: ferry, line: 'oldline00001' }, 'On a cell');
    await openNotes();
    const { dialog } = await attachDialog(/^Note on /);
    expect(within(dialog).getByRole('radio', { name: 'Nothing: make it a loose note' })).not.toBeChecked();
    expect(within(dialog).getByRole('radio', { name: 'A scene or sketchpad' })).toBeChecked();
    expect(within(dialog).getByRole('combobox', { name: 'Scene' })).toHaveValue(ferry);
  });

  it('attaching to where it is already writes nothing', async () => {
    await noteOn('n1', { kind: 'folder', id: 'ch1' }, 'On the chapter');
    await openNotes();
    const { user, dialog } = await attachDialog(/^Note on /);
    expect(within(dialog).getByRole('radio', { name: 'A chapter or section' })).toBeChecked();
    expect(within(dialog).getByRole('combobox', { name: 'Chapter or section' })).toHaveValue('ch1');
    const before = await files();
    await user.click(within(dialog).getByRole('button', { name: 'Attach' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await files()).toEqual(before);
  });
});

describe('attaching writes one attach file and nothing else', () => {
  async function attachTo(article: RegExp | string, kind: string, picks: [string, string][]) {
    const { user, dialog } = await attachDialog(article);
    await user.click(within(dialog).getByRole('radio', { name: kind }));
    for (const [label, value] of picks) await user.selectOptions(within(dialog).getByRole('combobox', { name: label }), value);
    const before = { files: await files(), others: await others() };
    await user.click(within(dialog).getByRole('button', { name: 'Attach' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(async () => expect((await files()).length).toBe(before.files.length + 1));
    const now = await files();
    // Every note file there before is there still, byte for byte; the one new file is an attach.
    for (const f of before.files) expect(now.find((g) => g.path === f.path)?.text).toBe(f.text);
    expect(await others()).toEqual(before.others);
    expect(live()).toHaveTextContent('Note attached.');
    const added = now.filter((f) => !before.files.some((g) => g.path === f.path));
    expect(added).toHaveLength(1);
    return parseNoteFile(added[0]!.path, added[0]!.text)!;
  }

  it('two clicks on Attach before it redraws write one attach (Task 10 review I1)', async () => {
    await noteOn('n1', null, 'Loose thought');
    await openNotes();
    const { user, dialog } = await attachDialog('Loose note');
    await user.click(within(dialog).getByRole('radio', { name: 'A scene or sketchpad' }));
    const before = (await files()).length;
    const button = within(dialog).getByRole('button', { name: 'Attach' });
    act(() => {
      button.click();
      button.click();
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(live()).toHaveTextContent('Note attached.'));
    expect((await files()).length).toBe(before + 1);
  });

  it('a failed write is said inside the dialog and in Note changes; Attach can be pressed again (final review I3)', async () => {
    await noteOn('n1', null, 'Loose thought');
    await openNotes();
    const { user, dialog } = await attachDialog('Loose note');
    await user.click(within(dialog).getByRole('radio', { name: 'A scene or sketchpad' }));
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const spy = vi.spyOn(store, 'addNoteEvent').mockRejectedValueOnce(new Error('storage full'));
    const button = within(dialog).getByRole('button', { name: 'Attach' });
    await user.click(button);
    await waitFor(() => expect(live()).toHaveTextContent('Could not save this note. Try again.'));
    expect(within(dialog).getByText('Could not save this note. Try again.')).toBeInTheDocument();
    expect(button).toBeEnabled();
    await user.click(button);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(live()).toHaveTextContent('Note attached.'));
    spy.mockRestore();
    error.mockRestore();
  });

  it('a loose note onto a scene', async () => {
    await noteOn('n1', null, 'Loose thought');
    await openNotes();
    const e = await attachTo('Loose note', 'A scene or sketchpad', [['Scene', '1.1.1 Landfall']]);
    expect(e).toMatchObject({ kind: 'attach', note: 'n1', target: { kind: 'scene', id: landfall }, on: '1.1.1 Landfall' });
    expect(await screen.findByRole('article', { name: /^Note on scene 1\.1\.1 Landfall|^Note on/ })).toHaveTextContent('Loose thought');
  });

  it('a note on words: the dialog says it will leave its words once another place is chosen (ruling 5)', async () => {
    await noteOn('n1', onWords('lamp was dark'), 'Why dark?');
    await openNotes();
    const { user, dialog } = await attachDialog(/^Note on /);
    const LINE = 'The note will leave the words it is on.';
    expect(within(dialog).queryByText(LINE)).toBeNull();
    await user.click(within(dialog).getByRole('radio', { name: 'A chapter or section' }));
    expect(within(dialog).getByText(LINE)).toBeVisible();
    await user.click(within(dialog).getByRole('radio', { name: 'A scene or sketchpad' }));
    expect(within(dialog).queryByText(LINE)).toBeNull();
  });

  it('a loose note never says it will leave words', async () => {
    await noteOn('n1', null, 'Loose thought');
    await openNotes();
    const { user, dialog } = await attachDialog('Loose note');
    await user.click(within(dialog).getByRole('radio', { name: 'A chapter or section' }));
    expect(within(dialog).queryByText('The note will leave the words it is on.')).toBeNull();
  });

  it('a note on words onto a chapter: its words are left behind', async () => {
    await noteOn('n1', onWords('lamp was dark'), 'Why dark?');
    await openNotes();
    const e = await attachTo(/^Note on “lamp was dark”|^Note on /, 'A chapter or section', [['Chapter or section', 'Chapter 1: The Storm']]);
    expect(e).toMatchObject({ kind: 'attach', note: 'n1', target: { kind: 'folder', id: 'ch1' }, on: 'Chapter 1: The Storm' });
    expect((e.target as { anchor?: unknown }).anchor).toBeUndefined();
  });

  it('onto a story bible entry, a storyline, a happening, and loose again', async () => {
    await noteOn('n1', { kind: 'scene', id: ferry }, 'Wandering note');
    await openNotes();
    let e = await attachTo(/^Note on /, 'A story bible entry', [['Entry', 'The Keep']]);
    expect(e).toMatchObject({ target: { kind: 'entry', id: keep }, on: 'The Keep' });
    e = await attachTo(/^Note on /, 'A storyline', [['Storyline', 'Debt']]);
    expect(e).toMatchObject({ target: { kind: 'plotline', id: debt }, on: 'Debt' });
    e = await attachTo(/^Note on /, 'A happening', [['Happening', 'Signs · Opening']]);
    // On the happening, apart from its storyline: an older build shows it on the storyline.
    expect(e).toMatchObject({ target: { kind: 'plotline', id: debt, happening: signs }, on: 'Signs' });
    e = await attachTo(/^Note on /, 'Nothing: make it a loose note', []);
    expect(e).toMatchObject({ target: null, on: '' });
    expect(await screen.findByRole('article', { name: 'Loose note' })).toHaveTextContent('Wandering note');
  });

  it('in the margin: a scene note moved to another scene leaves the margin, and focus goes to the empty line', async () => {
    await noteOn('n1', { kind: 'scene', id: ferry }, 'Belongs elsewhere');
    openApp(bookHref(pid, ferry));
    // A narrow pane: the margin is a panel behind its button.
    await userEvent.setup().click(await screen.findByRole('button', { name: /^Notes, / }));
    const e = await attachTo('Note on the whole scene', 'A scene or sketchpad', [['Scene', 'Ideas']]);
    expect(e).toMatchObject({ target: { kind: 'scene', id: ideas }, on: 'Ideas' });
    await waitFor(() => expect(screen.queryByRole('article', { name: 'Note on the whole scene' })).toBeNull());
    await waitFor(() => expect(document.activeElement).toHaveAttribute('data-postit-empty'));
  });
});

describe('the dialog from the margin (final review M3)', () => {
  it('a click on the dialog’s own text keeps the post-it open; Cancel puts focus back on Attach to…', async () => {
    await noteOn('n1', { kind: 'scene', id: ferry }, 'Stays here');
    openApp(bookHref(pid, ferry));
    await userEvent.setup().click(await screen.findByRole('button', { name: /^Notes, / }));
    const { user, dialog } = await attachDialog('Note on the whole scene');
    await user.click(within(dialog).getByRole('heading', { name: 'Attach this note' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.getByRole('button', { name: /^Attach to…: / })).toHaveFocus());
  });
});

describe('the dialog keeps focus (final review M4)', () => {
  it('after a click on its own text, Escape still closes it and Tab stays inside', async () => {
    await noteOn('n1', null, 'Loose thought');
    await openNotes();
    const { user, dialog } = await attachDialog('Loose note');
    await user.click(within(dialog).getByRole('heading', { name: 'Attach this note' }));
    expect(document.activeElement).not.toBe(document.body);
    await user.tab({ shift: true });
    expect(dialog.contains(document.activeElement)).toBe(true);
    await user.click(within(dialog).getByRole('heading', { name: 'Attach this note' }));
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('attachChoices', () => {
  it('leaves out scenes in the trash', async () => {
    await act(() => useProject.getState().load(pid));
    await act(() => useProject.getState().trash(landfall));
    const c = attachChoices(bookShapeNow());
    expect(c.scenes.map((s) => s.id)).toEqual([ferry, ideas]);
    expect(c.entries.flatMap((g) => g.items.map((i) => i.id))).toEqual([mara, keep]);
  });
});
