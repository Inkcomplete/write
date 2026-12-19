// Notes on the storyline board and corkboard cards (Task 9; Plotris storylines): the number of open
// notes on a storyline and on a happening, their menus' `Add a note…` and `See its notes`, a
// happening's notes kept apart from its storyline's, `?happening=`, `?line=` and an old `?cell=`,
// and a corkboard card's newest notes and `Add a note…`. A happening's own text is untouched by its notes.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { addScene, freshStore, openApp } from './testing';
import { flushPendingSave } from './autosave';
import { bookHref, notesHref, noteTargetHref } from './router';
import { usePlot } from './usePlot';
import { useNotes } from '../notes/useNotes';
import { parseNoteFile } from '../notes/noteFile';
import { carriedHappeningId } from '../plot/carryOver';
import type { ProjectStore } from '../store/projectStore';
import type { NoteEvent, NoteTarget, PostitColour } from '../notes/types';

let store: ProjectStore;
let pid: string;
let low: string;
let mud: string;
let mira: string;
let tov: string;
let leaves: string;

beforeEach(async () => {
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
  const one = await store.createFolder(pid, null, 'The river', 'chapter');
  low = await addScene(store, pid, one, 'Low water', 'The river dropped.', { synopsis: 'Mara walks the dry bank.' });
  mud = await addScene(store, pid, one, 'Mud');
  const opening = await store.addPlotColumn(pid, { name: 'Opening' });
  mira = await store.addStoryline(pid, { name: 'Mira' });
  tov = await store.addStoryline(pid, { name: 'Tov' });
  leaves = await store.addHappening(pid, { columnId: opening, storylineId: mira, title: 'Leaves home', text: 'At dawn.' });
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

const openPlot = async (hash = `#/p/${pid}/plot`) => {
  openApp(hash);
  await screen.findByRole('table');
};
const openCork = async (hash = `#/p/${pid}/corkboard`) => {
  openApp(hash);
  await screen.findByRole('heading', { name: 'Make a Scene corkboard' });
};
const card = (title: string) => screen.getByRole('button', { name: title }).closest('li') as HTMLElement;
const happeningMenu = (title: string) => screen.getByRole('button', { name: `Options for the happening “${title}”` });
const storylineMenu = (name: string) => screen.getByRole('button', { name: `Options for the storyline “${name}”` });

describe('Plotris: notes on a happening', () => {
  it('a card without notes shows no number', async () => {
    await openPlot();
    expect(within(screen.getByRole('article', { name: 'Leaves home' })).queryByText(/note/)).toBeNull();
  });

  it('Add a note… writes one note on the happening, apart from its storyline; the count shows on the card only', async () => {
    const user = userEvent.setup();
    await openPlot();
    const before = await others();
    await user.click(happeningMenu('Leaves home'));
    await user.click(screen.getByRole('button', { name: 'Add a note…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add a note' });
    expect(dialog).toHaveTextContent('On the happening “Leaves home”');
    await user.type(within(dialog).getByRole('textbox', { name: 'Note' }), 'Too early?');
    await user.click(within(dialog).getByRole('button', { name: 'Add note' }));
    await waitFor(() => expect(happeningMenu('Leaves home')).toHaveFocus());
    const [e] = await events();
    expect(e).toMatchObject({ kind: 'note', target: { kind: 'plotline', id: mira, happening: leaves }, on: 'Leaves home', text: 'Too early?' });
    expect(await others()).toEqual(before);
    await waitFor(() => expect(within(screen.getByRole('article', { name: 'Leaves home' })).getByText('1 note', { exact: false })).toBeInTheDocument());
    // The storyline's own count is not the happening's.
    expect(within(screen.getByRole('rowheader', { name: /Mira/ })).queryByText(/note/)).toBeNull();
    await user.click(happeningMenu('Leaves home'));
    await user.click(screen.getByRole('button', { name: 'See its notes' }));
    await waitFor(() => expect(location.hash).toBe(notesHref(pid, { target: `happening:${leaves}` })));
  });

  it('a note on an old plot grid cell shows on the happening carried over from it', async () => {
    const old = (await store.createProject('The Grid', 'novel')).id;
    const ch = await store.createFolder(old, null, 'The river', 'chapter');
    const scene = await addScene(store, old, ch, 'Low water');
    const debt = (await store.addPlotLine(old, 'Debt')).id;
    await store.setCell(old, scene, debt, 'Owes Kell.');
    await store.addNoteEvent(old, { id: 'n1', kind: 'note', note: 'n1', target: { kind: 'cell', scene, line: debt }, on: '', text: 'Pay it back?', source: 'writer', at: '2026-12-06T11:00:00Z' });
    openApp(`#/p/${old}/plot`);
    const happening = await screen.findByRole('article', { name: 'Owes Kell.' });
    await waitFor(() => expect(within(happening).getByText(', 1 note')).toBeInTheDocument());
    expect(usePlot.getState().plot.happenings.has(carriedHappeningId(scene, debt))).toBe(true);
  });
});

describe('Plotris: Ctrl+Alt+M', () => {
  it('on a card opens the dialog for its happening; closing it puts focus back where it was', async () => {
    const user = userEvent.setup();
    await openPlot();
    screen.getByRole('button', { name: 'Leaves home' }).focus();
    await user.keyboard('{Control>}{Alt>}m{/Alt}{/Control}');
    const dialog = await screen.findByRole('dialog', { name: 'Add a note' });
    expect(dialog).toHaveTextContent('On the happening “Leaves home”');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Leaves home' })).toHaveFocus());
  });
});

describe('Plotris: notes on a storyline', () => {
  it('the row header shows the number; the menu has Add a note… and See its notes, before Remove storyline', async () => {
    await noteOn('n1', { kind: 'plotline', id: tov });
    await noteOn('n2', { kind: 'plotline', id: tov, happening: leaves });
    const user = userEvent.setup();
    await openPlot();
    const header = screen.getByRole('rowheader', { name: /Tov/ });
    await waitFor(() => expect(header).toHaveTextContent(/1/));
    expect(within(header).getByText(', 1 note')).toBeInTheDocument();
    await user.click(storylineMenu('Tov'));
    const menu = screen.getByRole('group', { name: 'Storyline “Tov”' });
    const names = within(menu).getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent);
    expect(names.slice(-3)).toEqual(['Add a note…', 'See its notes', 'Remove storyline']);
    await user.click(within(menu).getByRole('button', { name: 'See its notes' }));
    await waitFor(() => expect(location.hash).toBe(notesHref(pid, { target: `plotline:${tov}` })));
  });

  it('Add a note… writes one note on the storyline; focus goes back to its menu button', async () => {
    const user = userEvent.setup();
    await openPlot();
    await user.click(storylineMenu('Mira'));
    await user.click(screen.getByRole('button', { name: 'Add a note…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add a note' });
    expect(dialog).toHaveTextContent('On the storyline “Mira”');
    await user.type(within(dialog).getByRole('textbox', { name: 'Note' }), 'Where does she end?');
    await user.click(within(dialog).getByRole('button', { name: 'Add note' }));
    await waitFor(() => expect(storylineMenu('Mira')).toHaveFocus());
    const [e] = await events();
    expect(e).toMatchObject({ kind: 'note', target: { kind: 'plotline', id: mira }, on: 'Mira' });
    expect(e!.target).not.toHaveProperty('happening');
  });

  it('removing a storyline keeps its notes and those of its happenings: they are listed as No longer in the book', async () => {
    await noteOn('n1', { kind: 'plotline', id: mira }, 'On the line');
    await noteOn('n2', { kind: 'plotline', id: mira, happening: leaves }, 'On the happening');
    await store.removeStoryline(pid, mira);
    openApp(notesHref(pid));
    const gone = await screen.findByRole('region', { name: 'No longer in the book' });
    expect(within(gone).getAllByRole('article')).toHaveLength(2);
    expect(gone).toHaveTextContent('The storyline this note was on is not on the storyline board.');
    expect(gone).toHaveTextContent('The happening this note was on is not on the storyline board.');
  });
});

describe('Plotris: ?happening=, ?line= and an old ?cell=', () => {
  it('noteTargetHref goes to the happening and to the storyline', () => {
    expect(noteTargetHref('x', { id: 'n', target: { kind: 'plotline', id: 'p1', happening: 'h1' } } as never)).toBe('#/p/x/plot?happening=h1');
    expect(noteTargetHref('x', { id: 'n', target: { kind: 'plotline', id: 'p1' } } as never)).toBe('#/p/x/plot?line=p1');
  });

  it('?happening= focuses the card, ?line= the storyline’s menu button', async () => {
    await openPlot(`#/p/${pid}/plot?happening=${leaves}`);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Leaves home' })).toHaveFocus());
    cleanup();
    await openPlot(`#/p/${pid}/plot?line=${tov}`);
    await waitFor(() => expect(storylineMenu('Tov')).toHaveFocus());
  });

  it('Go to on a happening note in Procrastinote lands on the card', async () => {
    await noteOn('n1', { kind: 'plotline', id: mira, happening: leaves }, 'Go here');
    openApp(notesHref(pid));
    const user = userEvent.setup();
    const postIt = await screen.findByRole('article', { name: /Note on/ });
    await user.click(postIt);
    await user.click(within(postIt).getByRole('button', { name: /^Go to: / }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Leaves home' })).toHaveFocus());
    expect(usePlot.getState().plot.happenings.get(leaves)!.text).toBe('At dawn.');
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
    await noteOn('n5', { kind: 'plotline', id: mira, happening: leaves }, 'Not the card’s');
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
