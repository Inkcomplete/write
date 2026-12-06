import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { addScene, freshStore, openApp } from './testing';
import { useProject } from './useProject';
import { cellKey } from '../project/manifest';
import { BEAT_TEMPLATES } from '../project/beats';
import type { ProjectStore } from '../store/projectStore';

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
  const two = await store.createFolder(pid, null, 'The town', 'chapter');
  low = await addScene(store, pid, one, 'Low water');
  mud = await addScene(store, pid, one, 'Mud');
  await addScene(store, pid, two, 'Market day');
  debt = (await store.addPlotLine(pid, 'Debt')).id;
  romance = (await store.addPlotLine(pid, 'Romance')).id;
});
afterEach(() => cleanup());

const cell = (line: string, scene: string, text = 'empty') => screen.findByRole('button', { name: `${line}, ${scene}: ${text}` });
const manifest = () => store.loadManifest(pid);
const open = async () => {
  openApp(`#/p/${pid}/plot`);
  await screen.findByRole('table');
};
const headers = () => within(screen.getByRole('table')).getAllByRole('columnheader').map((h) => h.textContent ?? '');

describe('Plot grid: structure', () => {
  it('is a table with a hidden caption, column headers, and a linked row header per scene', async () => {
    await open();
    expect(screen.getByRole('heading', { name: 'Plot grid', level: 2 })).toBeVisible();
    expect(
      screen.getByText('Rows are scenes. Columns are plot lines. Empty cells show where a thread goes quiet.'),
    ).toBeVisible();
    const table = screen.getByRole('table');
    const caption = table.querySelector('caption')!;
    expect(caption).toHaveClass('sr-only');
    expect(caption.textContent).toMatch(/Plot grid/);
    expect(headers().map((h) => h.replace('⋯', '').trim())).toEqual(['Scene', 'Debt', 'Romance']);
    for (const th of table.querySelectorAll('thead th')) expect(th).toHaveAttribute('scope', 'col');
    const rows = within(table).getAllByRole('rowheader');
    expect(rows.map((r) => r.textContent)).toEqual(['1.1 Low water', '1.2 Mud', '2.1 Market day']);
    for (const th of rows) expect(th).toHaveAttribute('scope', 'row');
    expect(within(rows[0]!).getByRole('link', { name: 'Low water' })).toHaveAttribute('href', `#/p/${pid}/s/${low}`);
  });

  it('names each cell by plot line, scene and text, and shows · when empty', async () => {
    await store.setCell(pid, low, debt, 'Owes Kell.');
    await open();
    const full = await cell('Debt', 'Low water', 'Owes Kell.');
    expect(full).toHaveTextContent('Owes Kell.');
    const empty = await cell('Romance', 'Low water');
    expect(empty).toHaveTextContent('·');
    expect(empty).toHaveClass('empty');
  });

  it('shows no notes of scenes in the trash and does not crash on notes of scenes that are gone', async () => {
    await store.setCell(pid, mud, debt, 'Soon trashed.');
    const m = await manifest();
    await store.saveManifest(pid, { ...m, cells: { ...m.cells, [cellKey('ghost', debt)]: 'Ghost note.' }, beats: { ghost: 'x' } });
    await store.trash(pid, mud);
    await open();
    expect(screen.queryByText('Soon trashed.')).toBeNull();
    expect(screen.queryByText('Ghost note.')).toBeNull();
    expect(within(screen.getByRole('table')).getAllByRole('rowheader')).toHaveLength(2);
  });

  it('says so with no scenes, and with no plot lines', async () => {
    const empty = (await store.createProject('Empty', 'novel')).id;
    openApp(`#/p/${empty}/plot`);
    expect(await screen.findByText('No scenes yet.')).toBeVisible();
    expect(
      screen.getByText('No plot lines yet. Add one for each thread you want to follow, such as a debt, a romance or a secret.'),
    ).toBeVisible();
    expect(screen.getByRole('button', { name: 'Add plot line' })).toBeEnabled();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('with scenes but no plot lines, still shows the scenes and the empty-state sentence', async () => {
    await store.removePlotLine(pid, debt);
    await store.removePlotLine(pid, romance);
    await open();
    expect(screen.getByText(/^No plot lines yet\./)).toBeVisible();
    expect(within(screen.getByRole('table')).getAllByRole('rowheader')).toHaveLength(3);
  });
});

describe('Plot grid: beats', () => {
  it('offers the templates, hides the Beat column for None, and shows a select per scene otherwise', async () => {
    await open();
    const template = screen.getByLabelText('Beat template');
    expect(within(template).getAllByRole('option').map((o) => o.textContent)).toEqual([
      'None',
      ...BEAT_TEMPLATES.map((t) => t.title),
    ]);
    expect(screen.queryByRole('combobox', { name: /^Beat for/ })).toBeNull();
    const user = userEvent.setup();
    await user.selectOptions(template, 'Three acts');
    await waitFor(() => expect(headers().map((h) => h.replace('⋯', '').trim())).toEqual(['Scene', 'Beat', 'Debt', 'Romance']));
    expect((await manifest()).beatTemplate).toBe('three-acts');
    const select = screen.getByRole('combobox', { name: 'Beat for Low water' });
    expect(within(select).getAllByRole('option').map((o) => o.textContent)).toEqual([
      '—',
      ...BEAT_TEMPLATES[0]!.beats.map((b) => b.title),
    ]);
  });

  it('saves a chosen beat, shows it again after a reload, and keeps beats when the template is set to None', async () => {
    await store.setBeatTemplate(pid, 'three-acts');
    await open();
    const user = userEvent.setup();
    const first = BEAT_TEMPLATES[0]!.beats[1]!;
    await user.selectOptions(screen.getByRole('combobox', { name: 'Beat for Mud' }), first.title);
    await waitFor(async () => expect((await manifest()).beats).toEqual({ [mud]: first.id }));
    cleanup();
    await open();
    expect(await screen.findByRole('combobox', { name: 'Beat for Mud' })).toHaveValue(first.id);
    await user.selectOptions(screen.getByLabelText('Beat template'), 'None');
    await waitFor(() => expect(screen.queryByRole('combobox', { name: /^Beat for/ })).toBeNull());
    expect((await manifest()).beats).toEqual({ [mud]: first.id });
  });

  it('shows a beat from another template as —', async () => {
    await store.setBeatTemplate(pid, 'three-acts');
    await store.setBeat(pid, low, 'midpoint-not-here');
    await open();
    expect(screen.getByRole('combobox', { name: 'Beat for Low water' })).toHaveValue('');
  });
});

describe('Plot grid: editing a note', () => {
  it('turns a cell into a textarea; Enter saves it, focus returns to the cell', async () => {
    await open();
    const user = userEvent.setup();
    await user.click(await cell('Debt', 'Low water'));
    const box = screen.getByRole('textbox', { name: 'Debt, Low water' });
    expect(box.tagName).toBe('TEXTAREA');
    expect(box).toHaveFocus();
    await user.type(box, 'Owes Kell.{Enter}');
    const saved = await cell('Debt', 'Low water', 'Owes Kell.');
    await waitFor(() => expect(saved).toHaveFocus());
    expect((await manifest()).cells[cellKey(low, debt)]).toBe('Owes Kell.');
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('Shift+Enter makes a new line and keeps editing', async () => {
    await open();
    const user = userEvent.setup();
    await user.click(await cell('Debt', 'Low water'));
    await user.type(screen.getByRole('textbox'), 'One{Shift>}{Enter}{/Shift}Two');
    expect(screen.getByRole('textbox')).toHaveValue('One\nTwo');
    await user.keyboard('{Enter}');
    await waitFor(async () => expect((await manifest()).cells[cellKey(low, debt)]).toBe('One\nTwo'));
  });

  it('Escape cancels and keeps the old note', async () => {
    await store.setCell(pid, low, debt, 'Old.');
    await open();
    const user = userEvent.setup();
    await user.click(await cell('Debt', 'Low water', 'Old.'));
    await user.type(screen.getByRole('textbox'), ' New.{Escape}');
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(await cell('Debt', 'Low water', 'Old.')).toHaveFocus();
    expect((await manifest()).cells[cellKey(low, debt)]).toBe('Old.');
  });

  it('saves on blur', async () => {
    await open();
    const user = userEvent.setup();
    await user.click(await cell('Romance', 'Mud'));
    await user.type(screen.getByRole('textbox'), 'A glance.');
    await user.click(screen.getByRole('button', { name: 'Add plot line' }));
    await waitFor(async () => expect((await manifest()).cells[cellKey(mud, romance)]).toBe('A glance.'));
  });

  it('saves on pagehide and when the page is hidden, while still editing', async () => {
    await open();
    const user = userEvent.setup();
    await user.click(await cell('Debt', 'Low water'));
    await user.type(screen.getByRole('textbox'), 'Typed.');
    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    await waitFor(async () => expect((await manifest()).cells[cellKey(low, debt)]).toBe('Typed.'));
    await user.type(screen.getByRole('textbox'), ' More.');
    const hidden = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await waitFor(async () => expect((await manifest()).cells[cellKey(low, debt)]).toBe('Typed. More.'));
    hidden.mockRestore();
    expect(screen.getByRole('textbox')).toHaveValue('Typed. More.');
  });

  it('saves a note being typed when the writer leaves the Plot tab', async () => {
    await open();
    const user = userEvent.setup();
    await user.click(await cell('Debt', 'Low water'));
    await user.type(screen.getByRole('textbox'), 'Before I go.');
    await user.click(within(screen.getByRole('navigation', { name: 'Views' })).getByRole('link', { name: 'Write' }));
    await waitFor(async () => expect((await manifest()).cells[cellKey(low, debt)]).toBe('Before I go.'));
  });

  it('clearing a note removes it', async () => {
    await store.setCell(pid, low, debt, 'Old.');
    await open();
    const user = userEvent.setup();
    await user.click(await cell('Debt', 'Low water', 'Old.'));
    await user.clear(screen.getByRole('textbox'));
    await user.keyboard('{Enter}');
    await cell('Debt', 'Low water');
    expect((await manifest()).cells).toEqual({});
  });

  it('keeps the typed text and says why when the plot line was removed on another device', async () => {
    await open();
    const user = userEvent.setup();
    await user.click(await cell('Debt', 'Low water'));
    await user.type(screen.getByRole('textbox'), 'Precious words.');
    await store.removePlotLine(pid, debt); // another tab or a sync; this view does not know yet
    await user.keyboard('{Enter}');
    expect(await screen.findByText(/^This plot line was removed on another device/)).toBeVisible();
    expect(screen.getByRole('textbox')).toHaveValue('Precious words.');
  });

  it('keeps the typed text and says why when the scene was removed', async () => {
    await open();
    const user = userEvent.setup();
    await user.click(await cell('Debt', 'Mud'));
    await user.type(screen.getByRole('textbox'), 'Precious words.');
    await store.trash(pid, mud);
    await user.keyboard('{Enter}');
    expect(await screen.findByText(/^This scene was removed/)).toBeVisible();
    expect(screen.getByRole('textbox')).toHaveValue('Precious words.');
  });

  it('keeps the text in a note box with a Discard button when its column or row disappears while typing', async () => {
    await open();
    const user = userEvent.setup();
    await user.click(await cell('Debt', 'Low water'));
    await user.type(screen.getByRole('textbox'), 'Still here.');
    await act(async () => {
      await store.removePlotLine(pid, debt);
      await useProject.getState().renamePlotLine(romance, 'Romance'); // any action refreshes the view
    });
    const box = await screen.findByRole('textbox');
    expect(box).toHaveValue('Still here.');
    expect(screen.getByText(/^This plot line was removed on another device/)).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Discard this note' }));
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('keeps the text and says it could not save when the store fails', async () => {
    await open();
    const user = userEvent.setup();
    await user.click(await cell('Debt', 'Low water'));
    await user.type(screen.getByRole('textbox'), 'Keep me.');
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(store, 'setCell').mockRejectedValueOnce(new Error('disk'));
    await user.keyboard('{Enter}');
    expect(await screen.findByText('Could not save this note. Your text is still here. Try again.')).toBeVisible();
    expect(screen.getByRole('textbox')).toHaveValue('Keep me.');
    err.mockRestore();
    useProject.setState({ failed: false });
    await user.keyboard('{Enter}');
    await cell('Debt', 'Low water', 'Keep me.');
  });

  it('stops typing at 2,000 characters and says why', async () => {
    await open();
    const user = userEvent.setup();
    await user.click(await cell('Debt', 'Low water'));
    const box = screen.getByRole('textbox');
    expect(box).toHaveAttribute('maxlength', '2000');
    await user.click(box);
    await user.paste('x'.repeat(2100));
    expect((box as HTMLTextAreaElement).value).toHaveLength(2000);
    expect(screen.getByText('A note can be up to 2,000 characters. Typing stops here.')).toBeVisible();
  });

  it('shows a merged note longer than 2,000 characters whole, with its line breaks, and lets the writer shorten it', async () => {
    const a = 'A'.repeat(1300);
    const b = 'B'.repeat(1200);
    const m = await manifest();
    await store.saveManifest(pid, { ...m, cells: { [cellKey(low, debt)]: `${a}\n\n${b}` } });
    await open();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /^Debt, Low water: A+ B+$/ }));
    const box = screen.getByRole('textbox') as HTMLTextAreaElement;
    expect(box.value).toBe(`${a}\n\n${b}`);
    expect(box).toHaveAttribute('maxlength', '2502');
    expect(
      screen.getByText(
        'This note is longer than 2,000 characters because two versions were joined. You can shorten it, but not make it longer.',
      ),
    ).toBeVisible();
    // Nothing stops the writer saving it as it is; shortening works too.
    await user.click(box);
    await user.keyboard('{Control>}{End}{/Control}');
    await user.keyboard('{Backspace>1300/}{Enter}');
    await waitFor(async () => expect((await manifest()).cells[cellKey(low, debt)]).toHaveLength(1200 + 2 + 100 - 100));
  });

  it('does not save when the text is unchanged', async () => {
    await store.setCell(pid, low, debt, 'Same.');
    await open();
    const before = (await store.loadManifest(pid)).cells;
    const spy = vi.spyOn(store, 'setCell');
    const user = userEvent.setup();
    await user.click(await cell('Debt', 'Low water', 'Same.'));
    await user.keyboard('{Enter}');
    expect(spy).not.toHaveBeenCalled();
    expect((await manifest()).cells).toEqual(before);
  });
});

describe('Plot grid: keyboard', () => {
  it('has one tab stop among the notes, and arrow keys move between cells', async () => {
    await open();
    const user = userEvent.setup();
    const cells = screen.getAllByRole('button', { name: /^(Debt|Romance), / });
    expect(cells.filter((c) => c.tabIndex === 0)).toHaveLength(1);
    const a = await cell('Debt', 'Low water');
    act(() => a.focus());
    await user.keyboard('{ArrowRight}');
    expect(await cell('Romance', 'Low water')).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(await cell('Romance', 'Mud')).toHaveFocus();
    await user.keyboard('{ArrowLeft}');
    expect(await cell('Debt', 'Mud')).toHaveFocus();
    await user.keyboard('{ArrowUp}{ArrowUp}');
    expect(await cell('Debt', 'Low water')).toHaveFocus();
    await user.keyboard('{End}');
    expect(await cell('Romance', 'Low water')).toHaveFocus();
    await user.keyboard('{Home}');
    expect(await cell('Debt', 'Low water')).toHaveFocus();
    await user.keyboard('{ArrowLeft}');
    expect(await cell('Debt', 'Low water')).toHaveFocus();
    expect((await cell('Debt', 'Low water')).tabIndex).toBe(0);
    expect((await cell('Romance', 'Mud')).tabIndex).toBe(-1);
  });

  it('Enter on a focused cell starts editing, and arrow keys then move the caret instead of the cell', async () => {
    await open();
    const user = userEvent.setup();
    act(() => void (document.querySelector('[data-cell]') as HTMLElement).focus());
    await user.keyboard('{Enter}');
    const box = screen.getByRole('textbox');
    expect(box).toHaveFocus();
    await user.keyboard('ab{ArrowLeft}');
    expect(box).toHaveFocus();
  });
});

describe('Plot grid: plot lines', () => {
  it('Add plot line appends a column named “Plot line 3” and puts focus in its name to rename it', async () => {
    await open();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Add plot line' }));
    const name = await screen.findByRole('textbox', { name: 'Plot line name' });
    await waitFor(() => expect(name).toHaveFocus());
    expect(name).toHaveValue('Plot line 3');
    await user.clear(name);
    await user.type(name, 'A secret{Enter}');
    await waitFor(() => expect(headers().map((h) => h.replace('⋯', '').trim())).toEqual(['Scene', 'Debt', 'Romance', 'A secret']));
    expect((await manifest()).plotLines.map((p) => p.title)).toEqual(['Debt', 'Romance', 'A secret']);
    expect(screen.getByRole('button', { name: 'Options for plot line “A secret”' })).toHaveFocus();
  });

  it('an empty name keeps the old one', async () => {
    await open();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Options for plot line “Debt”' }));
    await user.click(screen.getByRole('button', { name: 'Rename' }));
    const name = screen.getByRole('textbox', { name: 'Plot line name' });
    expect(name).toHaveFocus();
    await user.clear(name);
    await user.keyboard('{Enter}');
    expect((await manifest()).plotLines.map((p) => p.title)).toEqual(['Debt', 'Romance']);
    expect(screen.queryByRole('textbox', { name: 'Plot line name' })).toBeNull();
  });

  it('renames from the menu, and Escape cancels a rename', async () => {
    await open();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Options for plot line “Debt”' }));
    await user.click(screen.getByRole('button', { name: 'Rename' }));
    await user.type(screen.getByRole('textbox', { name: 'Plot line name' }), ' to Kell{Escape}');
    expect((await manifest()).plotLines[0]!.title).toBe('Debt');
    await user.click(screen.getByRole('button', { name: 'Options for plot line “Debt”' }));
    await user.click(screen.getByRole('button', { name: 'Rename' }));
    const name = screen.getByRole('textbox', { name: 'Plot line name' });
    await user.clear(name);
    await user.type(name, 'Money{Enter}');
    await waitFor(async () => expect((await manifest()).plotLines[0]!.title).toBe('Money'));
    expect(screen.getByRole('status', { name: 'Plot grid changes' })).toHaveTextContent('Renamed the plot line to “Money”.');
  });

  it('moves a column left and right; the first cannot go left and the last cannot go right', async () => {
    await open();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Options for plot line “Debt”' }));
    expect(screen.getByRole('button', { name: 'Move left' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Move right' })).toBeEnabled();
    await user.click(screen.getByRole('button', { name: 'Move right' }));
    await waitFor(async () => expect((await manifest()).plotLines.map((p) => p.title)).toEqual(['Romance', 'Debt']));
    expect(screen.getByRole('button', { name: 'Options for plot line “Debt”' })).toHaveFocus();
    expect(screen.getByRole('status', { name: 'Plot grid changes' })).toHaveTextContent('Moved the plot line “Debt” to position 2 of 2.');
    await user.click(screen.getByRole('button', { name: 'Options for plot line “Debt”' }));
    expect(screen.getByRole('button', { name: 'Move right' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Move left' }));
    await waitFor(async () => expect((await manifest()).plotLines.map((p) => p.title)).toEqual(['Debt', 'Romance']));
  });

  it('the menu is keyboard-operable: opens on Enter, arrows move, Escape returns to its button', async () => {
    await open();
    const user = userEvent.setup();
    const toggle = screen.getByRole('button', { name: 'Options for plot line “Romance”' });
    act(() => toggle.focus());
    await user.keyboard('{Enter}');
    expect(screen.getByRole('button', { name: 'Rename' })).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('button', { name: 'Move left' })).toHaveFocus();
    await user.keyboard('{ArrowUp}{ArrowUp}');
    expect(screen.getByRole('button', { name: 'Delete plot line' })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('button', { name: 'Rename' })).toBeNull();
    expect(toggle).toHaveFocus();
  });

  it('asks before deleting a line that has notes, with real plurals; Cancel keeps it', async () => {
    await store.setCell(pid, low, debt, 'One.');
    await store.setCell(pid, mud, debt, 'Two.');
    await store.setCell(pid, low, romance, 'Other line.');
    await open();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Options for plot line “Debt”' }));
    await user.click(screen.getByRole('button', { name: 'Delete plot line' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('Delete the plot line “Debt” and its 2 notes?');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect((await manifest()).plotLines).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Options for plot line “Debt”' })).toHaveFocus();

    await user.click(screen.getByRole('button', { name: 'Options for plot line “Romance”' }));
    await user.click(screen.getByRole('button', { name: 'Delete plot line' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('Delete the plot line “Romance” and its 1 note?');
    await user.click(screen.getByRole('button', { name: 'Delete plot line' }));
    await waitFor(async () => expect((await manifest()).plotLines.map((p) => p.title)).toEqual(['Debt']));
    expect((await manifest()).cells).toEqual({ [cellKey(low, debt)]: 'One.', [cellKey(mud, debt)]: 'Two.' });
    expect(screen.getByRole('button', { name: 'Add plot line' })).toHaveFocus();
    expect(screen.getByRole('status', { name: 'Plot grid changes' })).toHaveTextContent('Deleted the plot line “Romance”.');
  });

  it('deletes a line with no notes at once and returns focus to Add plot line', async () => {
    await open();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Options for plot line “Debt”' }));
    await user.click(screen.getByRole('button', { name: 'Delete plot line' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(async () => expect((await manifest()).plotLines.map((p) => p.title)).toEqual(['Romance']));
    expect(screen.getByRole('button', { name: 'Add plot line' })).toHaveFocus();
  });

  it('notes survive a reload', async () => {
    await open();
    const user = userEvent.setup();
    await user.click(await cell('Romance', 'Market day'));
    await user.type(screen.getByRole('textbox'), 'They part.{Enter}');
    await cell('Romance', 'Market day', 'They part.');
    cleanup();
    await open();
    expect(await cell('Romance', 'Market day', 'They part.')).toBeVisible();
  });
});
