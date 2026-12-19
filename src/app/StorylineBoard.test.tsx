// Plotris · storylines: the storyline board on screen (docs/superpowers/specs/2026-12-19-plotris-storylines-design.md).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { addScene, freshStore, openApp } from './testing';
import { resetProject } from './useProject';
import { usePlot } from './usePlot';
import { flushPendingSave } from './autosave';
import { reloadKeptEdits, resetKeptEdits, useKeptEdits } from './keptEdits';
import { EMPTY_DO, EMPTY_DRY } from './storylineWords';
import type { ProjectStore } from '../store/projectStore';

let store: ProjectStore;
let pid: string;

beforeEach(async () => {
  sessionStorage.clear();
  resetKeptEdits();
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
});
afterEach(async () => {
  await flushPendingSave();
  cleanup();
});

const heading = () => screen.findByRole('heading', { name: 'Plotris storylines', level: 2 });
const open = async () => {
  openApp(`#/p/${pid}/plot`);
  await heading();
  await waitFor(() => expect(usePlot.getState().loaded).toBe('ready'));
};
const reload = async () => {
  await flushPendingSave();
  cleanup();
  resetProject();
  await open();
};
const status = () => screen.getByRole('status', { name: 'Storyline board changes' });
const board = () => screen.getByRole('table');
const plot = () => usePlot.getState().plot;

/** A board of two columns, two storylines, and a happening in each storyline's first cell. */
async function seed() {
  const opening = await store.addPlotColumn(pid, { name: 'Opening' });
  const crossing = await store.addPlotColumn(pid, { name: 'The crossing' });
  const mira = await store.addStoryline(pid, { name: 'Mira' });
  const tov = await store.addStoryline(pid, { name: 'Tov' });
  const leaves = await store.addHappening(pid, { columnId: opening, storylineId: mira, title: 'Leaves home', text: 'At dawn.' });
  const deserts = await store.addHappening(pid, { columnId: opening, storylineId: tov, title: 'Deserts' });
  return { opening, crossing, mira, tov, leaves, deserts };
}

describe('the storyline board', () => {
  it('an empty board says what to do, with one dry line, and offers Add column and Add storyline', async () => {
    await open();
    expect(screen.getByText(EMPTY_DRY)).toHaveClass('dry-line');
    expect(screen.getByText(EMPTY_DO)).toBeVisible();
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.getByRole('button', { name: 'Add column' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Add storyline' })).toBeVisible();
    // Nothing of the old grid.
    expect(screen.queryByText(/Beat template/)).toBeNull();
    expect(screen.queryByRole('region', { name: 'Noticed' })).toBeNull();
  });

  it('is a table: columns across, storylines down, each card naming its storylines in words', async () => {
    const s = await seed();
    await store.setHappeningStorylines(pid, s.leaves, [s.mira, s.tov]);
    await open();
    const table = await screen.findByRole('table');
    expect(within(table).getAllByRole('columnheader').map((h) => h.querySelector('.sl-head-name')?.textContent ?? h.textContent)).toEqual(['Storylines', 'Opening', 'The crossing']);
    expect(within(table).getAllByRole('rowheader').map((h) => h.querySelector('.sl-head-name')?.textContent)).toEqual(['Mira', 'Tov']);
    const card = within(table).getByRole('article', { name: 'Leaves home' });
    expect(card).toHaveTextContent('At dawn.');
    expect(card.querySelector('.sl-on')!.textContent).toBe('On the storylines Mira and Tov');
  });

  it('builds a board with the keyboard only: column, storyline, a happening, a rename', async () => {
    const user = userEvent.setup();
    await open();
    await user.click(screen.getByRole('button', { name: 'Add column' }));
    const colName = await screen.findByRole('textbox', { name: 'Column name' });
    await waitFor(() => expect(colName).toHaveFocus());
    await user.clear(colName);
    await user.type(colName, 'Opening{Enter}');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Options for the column “Opening”' })).toHaveFocus());
    await user.click(screen.getByRole('button', { name: 'Add storyline' }));
    const rowName = await screen.findByRole('textbox', { name: 'Storyline name' });
    await user.clear(rowName);
    await user.type(rowName, 'Mira{Enter}');
    await screen.findByRole('button', { name: 'Options for the storyline “Mira”' });
    await user.click(screen.getByRole('button', { name: 'Add a happening to “Mira” in “Opening”' }));
    const field = await screen.findByRole('textbox', { name: 'New happening' });
    await waitFor(() => expect(field).toHaveFocus());
    await user.type(field, 'Leaves home{Enter}');
    await screen.findByRole('article', { name: 'Leaves home' });
    await waitFor(() => expect(status()).toHaveTextContent('Added the happening “Leaves home” to Mira in “Opening”.'));
    // The field stays for the next one; Escape closes it.
    expect(field).toHaveFocus();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Add a happening to “Mira” in “Opening”' })).toHaveFocus());
    await reload();
    expect(await screen.findByRole('article', { name: 'Leaves home' })).toBeVisible();
  });

  it('edits a title and text, saved when leaving the field, not on each key', async () => {
    const s = await seed();
    const user = userEvent.setup();
    await open();
    const edit = vi.spyOn(store, 'editHappening');
    await user.click(await screen.findByRole('button', { name: 'Leaves home' }));
    const title = await screen.findByRole('textbox', { name: 'Title' });
    await user.clear(title);
    await user.type(title, 'Runs away');
    expect(edit).not.toHaveBeenCalled();
    await user.click(screen.getByRole('textbox', { name: 'Text' }));
    await waitFor(() => expect(edit).toHaveBeenCalledTimes(1));
    await user.type(screen.getByRole('textbox', { name: 'Text' }), ' In the rain.');
    await user.click(screen.getByRole('button', { name: 'Done' }));
    await screen.findByRole('article', { name: 'Runs away' });
    await waitFor(() => expect(plot().happenings.get(s.leaves)).toMatchObject({ title: 'Runs away', text: 'At dawn. In the rain.' }));
    expect(edit).toHaveBeenCalledTimes(2);
  });

  it('a text ending in a new line or a title ending in a space is saved, and Done closes the card without a warning', async () => {
    const s = await seed();
    const user = userEvent.setup();
    await open();
    await user.click(await screen.findByRole('button', { name: 'Leaves home' }));
    const title = await screen.findByRole('textbox', { name: 'Title' });
    await user.type(title, ' ');
    const text = screen.getByRole('textbox', { name: 'Text' });
    await user.click(text);
    await user.type(text, ' She runs.{Enter}');
    await user.click(screen.getByRole('button', { name: 'Done' }));
    await screen.findByRole('article', { name: 'Leaves home' });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByText(/were not saved/)).toBeNull();
    expect(useKeptEdits.getState().edits).toEqual([]);
    expect(plot().happenings.get(s.leaves)).toMatchObject({ title: 'Leaves home', text: 'At dawn. She runs.' });
  });

  it('saving a title or a text says so on the status line', async () => {
    await seed();
    const user = userEvent.setup();
    await open();
    await user.click(await screen.findByRole('button', { name: 'Leaves home' }));
    const title = await screen.findByRole('textbox', { name: 'Title' });
    await user.clear(title);
    await user.type(title, 'Runs away');
    await user.click(screen.getByRole('textbox', { name: 'Text' }));
    await waitFor(() => expect(status()).toHaveTextContent('Saved the title of “Runs away”.'));
    await user.type(screen.getByRole('textbox', { name: 'Text' }), ' Barefoot.');
    await user.click(screen.getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(status()).toHaveTextContent('Saved the text of “Runs away”.'));
  });

  it('marks only the field that did not save', async () => {
    const s = await seed();
    const user = userEvent.setup();
    await open();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await user.click(await screen.findByRole('button', { name: 'Leaves home' }));
    const title = await screen.findByRole('textbox', { name: 'Title' });
    const text = screen.getByRole('textbox', { name: 'Text' });
    vi.spyOn(store, 'editHappening').mockRejectedValue(new Error('disk full'));
    await user.click(text);
    await user.type(text, ' Barefoot.');
    await user.click(title);
    expect(await screen.findByRole('alert')).toHaveTextContent('Not saved.');
    expect(text).toHaveAttribute('aria-invalid', 'true');
    expect(title).not.toHaveAttribute('aria-invalid');
    expect(text.getAttribute('aria-describedby')).toContain(screen.getByRole('alert').id);
    vi.mocked(store.editHappening).mockRestore();
    expect(s.leaves).toBeTruthy();
  });

  it('keeps what is typed straight after Add column or Add storyline, before the name field is there', async () => {
    const user = userEvent.setup();
    await open();
    screen.getByRole('button', { name: 'Add column' }).focus();
    await user.keyboard('{Enter}Opening{Enter}');
    await waitFor(() => expect(plot().columns.map((c) => c.name)).toEqual(['Opening']));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Options for the column “Opening”' })).toHaveFocus());
    screen.getByRole('button', { name: 'Add storyline' }).focus();
    await user.keyboard('{Enter}Mi');
    await user.keyboard('ra');
    expect(await screen.findByRole('textbox', { name: 'Storyline name' })).toHaveValue('Mira');
  });

  it('a warning kept by mistake for words the board already holds clears itself', async () => {
    const s = await seed();
    sessionStorage.setItem(
      'inkcomplete:plot-kept-happenings',
      JSON.stringify([{ projectId: pid, id: s.leaves, text: 'At dawn.\n', title: 'Leaves home ', problem: 'failed', label: 'Leaves home' }]),
    );
    reloadKeptEdits();
    await open();
    const card = await screen.findByRole('article', { name: 'Leaves home' });
    await waitFor(() => expect(useKeptEdits.getState().edits).toEqual([]));
    expect(within(card).queryByText(/were not saved/)).toBeNull();
  });

  it('a save that fails keeps the words in the field and says so', async () => {
    const s = await seed();
    const user = userEvent.setup();
    await open();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(store, 'editHappening').mockRejectedValue(new Error('disk full'));
    await user.click(await screen.findByRole('button', { name: 'Leaves home' }));
    const title = await screen.findByRole('textbox', { name: 'Title' });
    await user.clear(title);
    await user.type(title, 'Runs away{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent('Not saved. Your text is still here. Try again.');
    expect(title).toHaveValue('Runs away');
    expect(useKeptEdits.getState().edits).toEqual([expect.objectContaining({ id: s.leaves, title: 'Runs away' })]);
    vi.mocked(store.editHappening).mockRestore();
  });

  it('moves a happening with Move…, saying where it went', async () => {
    const s = await seed();
    const user = userEvent.setup();
    await open();
    await user.click(await screen.findByRole('button', { name: 'Options for the happening “Leaves home”' }));
    await user.click(screen.getByRole('button', { name: 'Move…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Move “Leaves home”' });
    await user.selectOptions(within(dialog).getByRole('combobox', { name: 'Column' }), 'The crossing');
    await user.selectOptions(within(dialog).getByRole('combobox', { name: 'Storyline' }), 'Tov');
    await user.click(within(dialog).getByRole('button', { name: 'Move' }));
    await waitFor(() => expect(status()).toHaveTextContent('Moved “Leaves home” to Tov in “The crossing”, 1 of 1.'));
    expect(plot().happenings.get(s.leaves)).toMatchObject({ columnId: s.crossing, home: s.tov });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Options for the happening “Leaves home”' })).toHaveFocus());
  });

  it('a move or a link that changes nothing says so, not that it was done', async () => {
    const s = await seed();
    const scene = await addScene(store, pid, null, 'Night ferry');
    await store.linkHappeningScene(pid, s.leaves, scene);
    const user = userEvent.setup();
    await open();
    await user.click(await screen.findByRole('button', { name: 'Options for the happening “Leaves home”' }));
    await user.click(screen.getByRole('button', { name: 'Move…' }));
    await user.click(within(await screen.findByRole('dialog', { name: 'Move “Leaves home”' })).getByRole('button', { name: 'Move' }));
    await waitFor(() => expect(status()).toHaveTextContent('“Leaves home” is already there.'));
    await user.click(await screen.findByRole('button', { name: 'Options for the happening “Leaves home”' }));
    await user.click(screen.getByRole('button', { name: 'Link another scene…' }));
    await user.click(within(await screen.findByRole('dialog', { name: 'Link “Leaves home” to a scene' })).getByRole('button', { name: 'Link' }));
    await waitFor(() => expect(status()).toHaveTextContent(/^“Leaves home” is already linked to the scene .*Night ferry\.$/));
  });

  it('joins and parts storylines: Storylines…, Merge with…, Split apart', async () => {
    const s = await seed();
    const user = userEvent.setup();
    await open();
    await user.click(await screen.findByRole('button', { name: 'Options for the happening “Leaves home”' }));
    await user.click(screen.getByRole('button', { name: 'Merge with…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Merge “Leaves home” with…' });
    await user.click(within(dialog).getByRole('button', { name: 'Merge' }));
    await waitFor(() => expect(status()).toHaveTextContent('Merged “Deserts” into “Leaves home”.'));
    const merged = plot().happenings.get(s.leaves)!;
    expect(merged.title).toBe('Leaves home / Deserts');
    expect(merged.storylines).toEqual([s.mira, s.tov]);
    await user.click(screen.getByRole('button', { name: 'Options for the happening “Leaves home / Deserts”' }));
    await user.click(screen.getByRole('button', { name: 'Split apart' }));
    await waitFor(() => expect(status()).toHaveTextContent('Split “Leaves home / Deserts” into 2 happenings, one on each storyline.'));
    expect([...plot().happenings.values()].map((h) => h.storylines)).toEqual(expect.arrayContaining([[s.mira], [s.tov]]));
    await user.click(screen.getAllByRole('button', { name: 'Options for the happening “Leaves home / Deserts”' })[0]!);
    await user.click(screen.getByRole('button', { name: 'Storylines…' }));
    const ticks = await screen.findByRole('dialog', { name: 'Storylines of “Leaves home / Deserts”' });
    await user.click(within(ticks).getByRole('checkbox', { name: 'Mira' }));
    await user.click(within(ticks).getByRole('button', { name: 'Save' }));
    expect(await within(ticks).findByRole('alert')).toHaveTextContent('Tick at least one storyline.');
    await user.click(within(ticks).getByRole('checkbox', { name: 'Tov' }));
    await user.click(within(ticks).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(status()).toHaveTextContent('“Leaves home / Deserts” is on Tov.'));
  });

  it('starts a new storyline at a happening', async () => {
    const s = await seed();
    const user = userEvent.setup();
    await open();
    await user.click(await screen.findByRole('button', { name: 'Options for the happening “Leaves home”' }));
    await user.click(screen.getByRole('button', { name: 'Start a new storyline here…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Start a new storyline at “Leaves home”' });
    await user.type(within(dialog).getByRole('textbox', { name: 'Storyline name' }), 'The debt{Enter}');
    await waitFor(() => expect(status()).toHaveTextContent('Started the storyline “The debt” at “Leaves home”.'));
    expect(plot().storylines.map((x) => x.name)).toEqual(['Mira', 'Tov', 'The debt']);
    expect(plot().happenings.get(s.leaves)!.storylines).toHaveLength(2);
  });

  it('removes a happening with Undo on the status line', async () => {
    const s = await seed();
    const user = userEvent.setup();
    await open();
    await user.click(await screen.findByRole('button', { name: 'Options for the happening “Leaves home”' }));
    await user.click(screen.getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(status()).toHaveTextContent('Removed the happening “Leaves home”.'));
    expect(screen.queryByRole('article', { name: 'Leaves home' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(await screen.findByRole('article', { name: 'Leaves home' })).toBeVisible();
    await waitFor(() => expect(status()).toHaveTextContent('Brought back the happening “Leaves home”.'));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Options for the happening “Leaves home”' })).toHaveFocus());
    expect(plot().happenings.has(s.leaves)).toBe(true);
  });

  it('asks before removing a column, and says where its happenings go', async () => {
    const s = await seed();
    const user = userEvent.setup();
    await open();
    await user.click(await screen.findByRole('button', { name: 'Options for the column “Opening”' }));
    await user.click(screen.getByRole('button', { name: 'Remove column' }));
    const dialog = await screen.findByRole('dialog', { name: 'Remove the column “Opening”?' });
    expect(dialog).toHaveTextContent('Its 2 happenings move to the column “The crossing”.');
    await user.click(within(dialog).getByRole('button', { name: 'Remove column' }));
    await waitFor(() => expect(status()).toHaveTextContent('Removed the column “Opening”. Its 2 happenings are now in “The crossing”.'));
    expect(plot().happenings.get(s.leaves)!.columnId).toBe(s.crossing);
    // The last column cannot go while it has happenings: said, and nothing asked.
    await user.click(screen.getByRole('button', { name: 'Options for the column “The crossing”' }));
    await user.click(screen.getByRole('button', { name: 'Remove column' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('“The crossing” is the only column and holds 2 happenings, so it cannot be removed. Add another column first, or remove its happenings.');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('asks before removing a storyline, saying how many happenings go with it and which stay', async () => {
    const s = await seed();
    await store.setHappeningStorylines(pid, s.deserts, [s.tov, s.mira]);
    const user = userEvent.setup();
    await open();
    await user.click(await screen.findByRole('button', { name: 'Options for the storyline “Mira”' }));
    await user.click(screen.getByRole('button', { name: 'Remove storyline' }));
    const dialog = await screen.findByRole('dialog', { name: 'Remove the storyline “Mira”?' });
    expect(dialog).toHaveTextContent('Its 1 happening goes with it. Its other 1 happening is also on another storyline, so it stays there.');
    await user.click(within(dialog).getByRole('button', { name: 'Remove storyline' }));
    await waitFor(() => expect(status()).toHaveTextContent('Removed the storyline “Mira”. 1 happening went with it.'));
    expect(plot().storylines.map((x) => x.name)).toEqual(['Tov']);
  });

  it('recolours and reorders storylines and columns from their menus', async () => {
    await seed();
    const user = userEvent.setup();
    await open();
    await user.click(await screen.findByRole('button', { name: 'Options for the storyline “Tov”' }));
    await user.click(screen.getByRole('button', { name: 'Move up' }));
    await waitFor(() => expect(status()).toHaveTextContent('Moved the storyline “Tov” to row 1 of 2.'));
    await user.click(screen.getByRole('button', { name: 'Options for the storyline “Tov”' }));
    await user.click(screen.getByRole('button', { name: 'Violet' }));
    await waitFor(() => expect(status()).toHaveTextContent('The storyline “Tov” is now violet.'));
    expect(plot().storylines[0]).toMatchObject({ name: 'Tov', colour: 'violet' });
    await user.click(screen.getByRole('button', { name: 'Options for the column “The crossing”' }));
    await user.click(screen.getByRole('button', { name: 'Move left' }));
    await waitFor(() => expect(status()).toHaveTextContent('Moved the column “The crossing” to place 1 of 2.'));
  });

  it('a linked scene shows as a link; a scene in the trash shows none', async () => {
    const s = await seed();
    const scene = await addScene(store, pid, null, 'Night ferry');
    await store.linkHappeningScene(pid, s.leaves, scene);
    await open();
    const card = await screen.findByRole('article', { name: 'Leaves home' });
    expect(within(card).getByRole('link', { name: '1 Night ferry' })).toHaveAttribute('href', `#/p/${pid}/s/${scene}`);
    await act(async () => {
      const { useProject } = await import('./useProject');
      await useProject.getState().trash(scene);
    });
    await waitFor(() => expect(within(screen.getByRole('article', { name: 'Leaves home' })).queryByRole('link')).toBeNull());
  });

  it('carries the old plot grid over when Plotris first opens', async () => {
    const one = await store.createFolder(pid, null, 'The river', 'chapter');
    const low = await addScene(store, pid, one, 'Low water');
    const debt = (await store.addPlotLine(pid, 'Debt')).id;
    await store.setCell(pid, low, debt, 'Owes Kell.\nAll of it.');
    await open();
    const card = await screen.findByRole('article', { name: 'Owes Kell.' });
    expect(card).toHaveTextContent('All of it.');
    expect(within(card).getByRole('link', { name: '1.1 Low water' })).toBeVisible();
    expect(within(board()).getAllByRole('columnheader').map((h) => h.querySelector('.sl-head-name')?.textContent ?? h.textContent)).toEqual(['Storylines', 'The river']);
    expect(within(board()).getAllByRole('rowheader').map((h) => h.querySelector('.sl-head-name')?.textContent)).toEqual(['Debt']);
    // The old grid is left as it was.
    expect((await store.loadManifest(pid)).cells).toEqual({ [`${low}:${debt}`]: 'Owes Kell.\nAll of it.' });
  });

  it('a carry-over that fails says so, offers no Add buttons, and is tried again after a reload', async () => {
    const debt = (await store.addPlotLine(pid, 'Debt')).id;
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const carry = vi.spyOn(store, 'carryOverPlotGrid').mockRejectedValueOnce(new Error('disk full'));
    await open();
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not bring the old plot grid onto the board on this device. Reload the page to try again.');
    // Adding anything now would stop the old grid from ever being carried over.
    expect(screen.queryByRole('button', { name: 'Add column' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add storyline' })).toBeNull();
    carry.mockRestore();
    await reload();
    expect(await screen.findByRole('button', { name: 'Options for the storyline “Debt”' })).toBeVisible();
    expect(plot().storylines.map((x) => x.id)).toEqual([debt]);
  });

  it('shows a waiting happening, says what is missing, and puts it on the board', async () => {
    const s = await seed();
    await store.removePlotColumn(pid, s.crossing);
    // A happening whose column is not on this device (as if not synced yet).
    const files = await store.plotFiles(pid);
    const leaves = files.find((f) => f.path.includes(s.leaves))!;
    await store.db.files.where({ projectId: pid, path: leaves.path }).modify({ text: leaves.text.replace(new RegExp(s.opening, 'g'), 'n0tthere0001') } as never);
    const user = userEvent.setup();
    await open();
    const section = await screen.findByRole('region', { name: 'Happenings waiting for a place' });
    expect(section).toHaveTextContent('Leaves home');
    expect(section).toHaveTextContent('Its column is not on this device.');
    await user.click(within(section).getByRole('button', { name: 'Put “Leaves home” on the board…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Put “Leaves home” on the board' });
    await user.click(within(dialog).getByRole('button', { name: 'Move' }));
    expect(await screen.findByRole('article', { name: 'Leaves home' })).toBeVisible();
    expect(screen.queryByRole('region', { name: 'Happenings waiting for a place' })).toBeNull();
  });
});
