// Notes on the plot grid and corkboard cards (Task 9): the number of open notes on a plot cell and a
// plot line, `Add a note on this cell` and `See its notes (<n>)` in the open cell, the plot line
// menu's `Add a note…` and `See its notes`, `?cell=` and `?line=`, and a corkboard card's newest
// notes and `Add a note…`. A cell's own text stays in project.json, untouched by its notes.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { addScene, freshStore, openApp } from './testing';
import { flushPendingSave } from './autosave';
import { bookHref, notesHref, noteTargetHref } from './router';
import { useNotes } from '../notes/useNotes';
import { parseNoteFile } from '../notes/noteFile';
import type { ProjectStore } from '../store/projectStore';
import type { NoteEvent, NoteTarget, PostitColour } from '../notes/types';

let store: ProjectStore;
let pid: string;
let low: string;
let mud: string;
let debt: string;
let romance: string;

beforeEach(async () => {
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
  const one = await store.createFolder(pid, null, 'The river', 'chapter');
  low = await addScene(store, pid, one, 'Low water', 'The river dropped.', { synopsis: 'Mara walks the dry bank.' });
  mud = await addScene(store, pid, one, 'Mud');
  debt = (await store.addPlotLine(pid, 'Debt')).id;
  romance = (await store.addPlotLine(pid, 'Romance')).id;
  await store.setCell(pid, low, debt, 'Owes Kell.');
});

afterEach(async () => {
  cleanup();
  await flushPendingSave();
});

let t = 0;
async function put(e: Partial<NoteEvent> & Pick<NoteEvent, 'id' | 'kind' | 'note'>): Promise<void> {
  t++;
  await store.addNoteEvent(pid, { source: 'writer', at: `2026-12-06T11:${String(Math.floor(t / 60) % 60).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}Z`, text: '', ...e });
  if (useNotes.getState().projectId === pid) await act(() => useNotes.getState().load(pid));
}
const noteOn = (id: string, target: NoteTarget, text = 'A thought', colour?: PostitColour) =>
  put({ id, kind: 'note', note: id, target, on: '', text, ...(colour ? { colour } : {}) });

async function events(): Promise<NoteEvent[]> {
  return (await store.listNoteFiles(pid)).map((f) => parseNoteFile(f.path, f.text)!);
}
const others = async () => ({
  files: (await store.db.files.where('projectId').equals(pid).toArray()).filter((r) => !r.path.startsWith('notes/')),
  index: await store.db.sceneIndex.where('projectId').equals(pid).toArray(),
  project: await store.db.projects.get(pid),
});
const projectJson = async () => (await store.db.files.where('projectId').equals(pid).toArray()).find((r) => r.path === 'project.json')?.text;

const openPlot = async (hash = `#/p/${pid}/plot`) => {
  openApp(hash);
  await screen.findByRole('table');
};
const openCork = async (hash = `#/p/${pid}/corkboard`) => {
  openApp(hash);
  await screen.findByRole('heading', { name: 'Make a Scene corkboard' });
};
const card = (title: string) => screen.getByRole('button', { name: title }).closest('li') as HTMLElement;

describe('Plotris: notes on a cell', () => {
  it('a grid without notes is as before: no number, names unchanged', async () => {
    await openPlot();
    expect(document.querySelector('.plot-table .postit-count')).toBeNull();
    expect(screen.getByRole('button', { name: 'Debt, Low water: Owes Kell.' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Romance, Low water: empty' })).toBeVisible();
    expect(screen.getByRole('columnheader', { name: /^Debt/ }).textContent?.replace('⋯', '').trim()).toBe('Debt');
  });

  it('shows the number in the cell and in its name, before a quiet stretch; live as notes change', async () => {
    await noteOn('n1', { kind: 'cell', scene: low, line: debt });
    await openPlot();
    const owes = await screen.findByRole('button', { name: 'Debt, Low water: Owes Kell. 1 note' });
    expect(owes.querySelector('.postit-count')).toHaveTextContent('1');
    expect(await screen.findByRole('button', { name: 'Romance, Low water: empty' })).toBeVisible();
    await noteOn('n3', { kind: 'cell', scene: low, line: debt });
    expect(await screen.findByRole('button', { name: 'Debt, Low water: Owes Kell. 2 notes' })).toBeVisible();
    await put({ id: 'r1', kind: 'resolve', note: 'n1' });
    await put({ id: 't1', kind: 'trash', note: 'n3' });
    expect(await screen.findByRole('button', { name: 'Debt, Low water: Owes Kell.' })).toBeVisible();
  });

  it('says a quiet stretch after the number of notes', async () => {
    const one = (await store.loadManifest(pid)).binder[0]!.id;
    await addScene(store, pid, one, 'Fog');
    await addScene(store, pid, one, 'Ice');
    await noteOn('n1', { kind: 'cell', scene: mud, line: debt });
    await openPlot();
    expect(await screen.findByRole('button', { name: 'Debt, Mud: empty. 1 note. Quiet stretch, 3 scenes' })).toBeVisible();
  });

  it('the open cell has Add a note on this cell: it saves the cell as Enter does, writes one cell note, and leaves the cell text alone', async () => {
    await openPlot();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Romance, Mud: empty' }));
    const box = screen.getByRole('textbox', { name: 'Romance, Mud' });
    await user.type(box, 'A look.');
    expect(screen.queryByRole('button', { name: /^See its notes/ })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Add a note on this cell' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add a note' });
    expect(dialog).toHaveTextContent('On the plot grid: Romance, scene 1.2 Mud');
    await waitFor(async () => expect((await store.loadManifest(pid)).cells[`${mud}:${romance}`]).toBe('A look.'));
    const before = await others();
    const json = await projectJson();
    await user.type(within(dialog).getByLabelText('Note'), 'Too soon?');
    await user.click(within(dialog).getByRole('button', { name: 'Add note' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const [e] = await events();
    expect(e).toMatchObject({ kind: 'note', target: { kind: 'cell', scene: mud, line: romance }, on: 'Romance, 1.2 Mud', text: 'Too soon?' });
    expect(await others()).toEqual(before);
    expect(await projectJson()).toBe(json);
    const cellBtn = await screen.findByRole('button', { name: 'Romance, Mud: A look. 1 note' });
    await waitFor(() => expect(cellBtn).toHaveFocus());
  });

  it('Tab from the field to the note buttons keeps the cell open; leaving them saves it', async () => {
    await noteOn('n1', { kind: 'cell', scene: low, line: debt });
    await openPlot();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Debt, Low water: Owes Kell. 1 note' }));
    const box = screen.getByRole('textbox', { name: 'Debt, Low water' });
    await user.type(box, ' Pays.');
    await user.tab();
    expect(screen.getByRole('button', { name: 'Add a note on this cell' })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('button', { name: 'See its notes (1)' })).toHaveFocus();
    expect(screen.getByRole('textbox', { name: 'Debt, Low water' })).toBeVisible();
    await user.click(screen.getByRole('heading', { name: 'Plotris plot grid' }));
    await waitFor(async () => expect((await store.loadManifest(pid)).cells[`${low}:${debt}`]).toBe('Owes Kell. Pays.'));
    await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Debt, Low water' })).toBeNull());
  });

  it('Escape on the note buttons closes the cell as it does in the field (ruling 9)', async () => {
    await noteOn('n1', { kind: 'cell', scene: low, line: debt });
    await openPlot();
    const user = userEvent.setup();
    for (const tabs of [1, 2]) {
      await user.click(await screen.findByRole('button', { name: 'Debt, Low water: Owes Kell. 1 note' }));
      for (let i = 0; i < tabs; i++) await user.tab();
      expect(document.activeElement?.closest('.plot-editor-notes')).not.toBeNull();
      await user.keyboard('{Escape}');
      expect(screen.queryByRole('textbox', { name: 'Debt, Low water' })).toBeNull();
      await waitFor(() => expect(screen.getByRole('button', { name: 'Debt, Low water: Owes Kell. 1 note' })).toHaveFocus());
    }
    expect((await store.loadManifest(pid)).cells[`${low}:${debt}`]).toBe('Owes Kell.');
  });

  it('See its notes (<n>) opens Procrastinote with that cell’s notes only', async () => {
    await noteOn('n1', { kind: 'cell', scene: low, line: debt }, 'On the cell');
    await noteOn('n2', { kind: 'plotline', id: debt }, 'On the line');
    await openPlot();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /^Debt, Low water: Owes Kell\. 1 note/ }));
    await user.click(screen.getByRole('button', { name: 'See its notes (1)' }));
    expect(location.hash).toBe(notesHref(pid, { target: `cell:${low}:${debt}` }));
    expect(await screen.findByText('On the cell')).toBeVisible();
    expect(screen.queryByText('On the line')).toBeNull();
    expect((await store.loadManifest(pid)).cells[`${low}:${debt}`]).toBe('Owes Kell.');
  });

  it('Ctrl+Alt+M on a cell opens the dialog; closing it puts focus back on the cell', async () => {
    await openPlot();
    const user = userEvent.setup();
    const btn = screen.getByRole('button', { name: 'Debt, Mud: empty' });
    btn.focus();
    fireEvent.keyDown(btn, { key: 'm', code: 'KeyM', ctrlKey: true, altKey: true });
    const dialog = await screen.findByRole('dialog', { name: 'Add a note' });
    expect(dialog).toHaveTextContent('On the plot grid: Debt, scene 1.2 Mud');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Debt, Mud: empty' })).toHaveFocus());
    expect(await events()).toEqual([]);
  });

  it('AltGr+M (a German layout’s µ) on a cell opens nothing, as in the editor (final review M5)', async () => {
    await openPlot();
    const btn = screen.getByRole('button', { name: 'Debt, Mud: empty' });
    btn.focus();
    const ev = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, code: 'KeyM', key: 'µ', ctrlKey: true, altKey: true, modifierAltGraph: true } as KeyboardEventInit);
    btn.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(false);
    expect(screen.queryByRole('dialog', { name: 'Add a note' })).toBeNull();
  });
});

describe('Plotris: notes on a plot line', () => {
  it('the header shows the number; the menu has Add a note… and See its notes, before Delete plot line', async () => {
    await noteOn('n1', { kind: 'plotline', id: debt });
    await openPlot();
    const head = await screen.findByRole('columnheader', { name: /^Debt/ });
    await waitFor(() => expect(head.querySelector('.postit-count')).toHaveTextContent('1'));
    expect(head).toHaveAccessibleName(expect.stringContaining('Debt, 1 note'));
    const user = userEvent.setup();
    await user.click(within(head).getByRole('button', { name: 'Options for plot line “Debt”' }));
    const menu = within(head).getByRole('group', { name: 'Plot line “Debt”' });
    expect(within(menu).getAllByRole('button').map((b) => b.textContent)).toEqual([
      'Rename',
      'Move left',
      'Move right',
      'Add a note…',
      'See its notes',
      'Delete plot line',
    ]);
    await user.click(within(menu).getByRole('button', { name: 'See its notes' }));
    expect(location.hash).toBe(notesHref(pid, { target: `plotline:${debt}` }));
  });

  it('Add a note… writes one note on the line; focus goes back to its menu button', async () => {
    await openPlot();
    const user = userEvent.setup();
    const head = screen.getByRole('columnheader', { name: /^Romance/ });
    expect(head.querySelector('.postit-count')).toBeNull();
    await user.click(within(head).getByRole('button', { name: 'Options for plot line “Romance”' }));
    expect(within(head).queryByRole('button', { name: 'See its notes' })).toBeNull();
    const before = await others();
    await user.click(within(head).getByRole('button', { name: 'Add a note…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add a note' });
    expect(dialog).toHaveTextContent('On the plot line “Romance”');
    await user.type(within(dialog).getByLabelText('Note'), 'Where does it go?');
    await user.click(within(dialog).getByRole('button', { name: 'Add note' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await events()).toEqual([expect.objectContaining({ target: { kind: 'plotline', id: romance }, on: 'Romance', text: 'Where does it go?' })]);
    expect(await others()).toEqual(before);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Options for plot line “Romance”' })).toHaveFocus());
  });

  it('deleting a plot line keeps its notes and those of its cells: they are listed as No longer in the book', async () => {
    await noteOn('n1', { kind: 'plotline', id: debt }, 'Line thought');
    await noteOn('n2', { kind: 'cell', scene: low, line: debt }, 'Cell thought');
    await openPlot();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Options for plot line “Debt”' }));
    await user.click(screen.getByRole('button', { name: 'Delete plot line' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete plot line' }));
    await waitFor(async () => expect((await store.loadManifest(pid)).plotLines.map((l) => l.id)).toEqual([romance]));
    expect((await events()).map((e) => e.id).sort()).toEqual(['n1', 'n2']);
    cleanup();
    openApp(notesHref(pid));
    await waitFor(() => {
      const gone = screen.getByRole('region', { name: /No longer in the book/ });
      expect(within(gone).getByText('Line thought')).toBeVisible();
      expect(within(gone).getByText('Cell thought')).toBeVisible();
    });
  });
});

describe('Plotris: ?cell= and ?line=', () => {
  it('noteTargetHref goes to the cell and to the plot line', () => {
    expect(noteTargetHref('x', { id: 'n', target: { kind: 'cell', scene: 's1', line: 'p1' } } as never)).toBe('#/p/x/plot?cell=s1%3Ap1');
    expect(noteTargetHref('x', { id: 'n', target: { kind: 'plotline', id: 'p1' } } as never)).toBe('#/p/x/plot?line=p1');
  });

  it('?cell= focuses the cell, ?line= the plot line’s menu button', async () => {
    await openPlot(`#/p/${pid}/plot?cell=${encodeURIComponent(`${mud}:${romance}`)}`);
    await waitFor(() => expect(screen.getByRole('button', { name: /^Romance, Mud: empty/ })).toHaveFocus());
    cleanup();
    await openPlot(`#/p/${pid}/plot?line=${romance}`);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Options for plot line “Romance”' })).toHaveFocus());
  });

  it('Go to on a cell note in Procrastinote lands on the cell', async () => {
    await noteOn('n1', { kind: 'cell', scene: mud, line: debt }, 'Go here');
    openApp(notesHref(pid));
    const user = userEvent.setup();
    const postIt = await screen.findByRole('article', { name: /Note on/ });
    await user.click(postIt);
    await user.click(within(postIt).getByRole('button', { name: /^Go to: / }));
    await waitFor(() => expect(screen.getByRole('button', { name: /^Debt, Mud: empty\. 1 note/ })).toHaveFocus());
  });
});

describe('Make a Scene: notes on a card', () => {
  it('a card without notes shows no number and no snippets', async () => {
    await openCork();
    const c = card('Low water');
    expect(c.querySelector('.postit-count')).toBeNull();
    expect(c.querySelector('.cork-postits')).toBeNull();
    // An icon-sized button, so the card's buttons stay on one line (ruling 2).
    const add = within(c).getByRole('button', { name: 'Add a note' });
    expect(add).toBeVisible();
    expect(add).toHaveClass('cork-note-add');
    expect(add.textContent).toBe('+');
  });

  it('shows the two newest open notes on the scene, 60 characters each, in their colours, then and <n> more', async () => {
    await noteOn('n1', { kind: 'scene', id: low }, 'Oldest note');
    await noteOn('n2', { kind: 'scene', id: low, anchor: { quote: 'river', prefix: 'The ', suffix: ' dropped', start: 4 } }, 'Middle note', 'green');
    await noteOn('n3', { kind: 'scene', id: low }, 'Newest: '.padEnd(80, 'x'), 'pink');
    await noteOn('n4', { kind: 'scene', id: low }, 'Resolved one');
    await put({ id: 'r4', kind: 'resolve', note: 'n4' });
    await noteOn('n5', { kind: 'cell', scene: low, line: debt }, 'Not the card’s');
    await openCork();
    const c = await waitFor(() => {
      const el = card('Low water');
      expect(el.querySelector('.postit-count')).toHaveTextContent('3');
      return el;
    });
    const links = within(c.querySelector('.cork-postits') as HTMLElement).getAllByRole('link');
    expect(links.map((a) => a.textContent)).toEqual([`Newest: ${'x'.repeat(52)}…`, 'Middle note', 'and 1 more']);
    expect(links[0]).toHaveClass('postit-pink');
    expect(links[1]).toHaveClass('postit-green');
    expect(links[0]).toHaveAttribute('href', `${bookHref(pid, low)}?note=n3`);
    expect(links[2]).toHaveAttribute('href', notesHref(pid, { target: `scene:${low}` }));
    expect(screen.queryByText('Resolved one')).toBeNull();
    expect(screen.queryByText('Not the card’s')).toBeNull();
  });

  it('Add a note on a card writes one whole-scene note; focus goes back to the button', async () => {
    await openCork();
    const user = userEvent.setup();
    const before = await others();
    await user.click(within(card('Mud')).getByRole('button', { name: 'Add a note' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add a note' });
    expect(dialog).toHaveTextContent('On scene 1.2 Mud');
    await user.type(within(dialog).getByLabelText('Note'), 'Cut?');
    await user.click(within(dialog).getByRole('button', { name: 'Add note' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await events()).toEqual([expect.objectContaining({ target: { kind: 'scene', id: mud }, on: '1.2 Mud', text: 'Cut?' })]);
    expect(await others()).toEqual(before);
    await waitFor(() => expect(within(card('Mud')).getByRole('button', { name: 'Add a note' })).toHaveFocus());
    expect(within(card('Mud')).getByRole('link', { name: 'Cut?' })).toBeVisible();
  });

  it('screenplay cards show their notes the same way', async () => {
    const sp = (await store.createProject('Harbour Lights', 'screenplay')).id;
    const s = await addScene(store, sp, null, '', 'INT. DOCK - NIGHT\n\nRain.\n');
    await store.addNoteEvent(sp, { id: 'k1', kind: 'note', note: 'k1', source: 'writer', at: '2026-12-06T11:00:00Z', target: { kind: 'scene', id: s }, on: '', text: 'Wetter.' });
    openApp(`#/p/${sp}/corkboard`);
    const title = await screen.findByRole('button', { name: /^INT\. DOCK - NIGHT/ });
    const c = title.closest('li') as HTMLElement;
    expect(await within(c).findByRole('link', { name: 'Wetter.' })).toBeVisible();
    expect(c.querySelector('.postit-count')).toHaveTextContent('1');
    expect(within(c).getByRole('button', { name: 'Add a note' })).toBeVisible();
  });
});
