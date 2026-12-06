import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { addScene, freshStore, openApp } from './testing';
import type { ProjectStore } from '../store/projectStore';

let store: ProjectStore;
let pid: string;
let scenes: string[];
let debt: string;
let romance: string;

beforeEach(async () => {
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
  const ch = await store.createFolder(pid, null, 'The river', 'chapter');
  scenes = [];
  for (const t of ['Low water', 'Mud', 'Ford', 'Rain', 'Market day', 'Quay']) scenes.push(await addScene(store, pid, ch, t));
  debt = (await store.addPlotLine(pid, 'Debt')).id;
  romance = (await store.addPlotLine(pid, 'Romance')).id;
});
afterEach(() => cleanup());

const open = async () => {
  openApp(`#/p/${pid}/plot`);
  await screen.findByRole('table');
};
const noticed = () => screen.queryByRole('region', { name: 'Noticed' });

describe('Plot grid: where a thread goes quiet', () => {
  it('shows nothing when no line has a quiet stretch', async () => {
    await store.setCell(pid, scenes[0]!, debt, 'a');
    await store.setCell(pid, scenes[3]!, debt, 'b');
    await store.setCell(pid, scenes[5]!, debt, 'c');
    await open();
    expect(noticed()).toBeNull();
    expect(document.querySelector('.plot-gap')).toBeNull();
  });

  it('says where a line is quiet in the middle, with links to the scenes', async () => {
    await store.setCell(pid, scenes[0]!, romance, 'Meet.');
    await store.setCell(pid, scenes[4]!, romance, 'Kiss.');
    await open();
    const sec = noticed()!;
    expect(within(sec).getByRole('heading', { name: 'Noticed' })).toBeVisible();
    const item = within(sec).getByRole('listitem');
    expect(item.textContent).toBe('“Romance” is not in 3 scenes in a row, from 1.2 Mud to 1.4 Rain.');
    expect(within(item).getByRole('link', { name: '1.2 Mud' })).toHaveAttribute('href', `#/p/${pid}/s/${scenes[1]}`);
    expect(within(item).getByRole('link', { name: '1.4 Rain' })).toHaveAttribute('href', `#/p/${pid}/s/${scenes[3]}`);
  });

  it('asks whether a line that stops will return', async () => {
    await store.setCell(pid, scenes[1]!, debt, 'Owes Kell.');
    await open();
    const item = within(noticed()!).getByRole('listitem');
    expect(item.textContent).toBe('“Debt” has no scene after 1.2 Mud. Does it return, or does it end there?');
    expect(within(item).getByRole('link', { name: '1.2 Mud' })).toBeVisible();
  });

  it('marks the quiet cells with a class, and with words a screen reader gets', async () => {
    await store.setCell(pid, scenes[0]!, romance, 'Meet.');
    await store.setCell(pid, scenes[4]!, romance, 'Kiss.');
    await open();
    const marked = document.querySelectorAll('td.plot-gap');
    expect(marked).toHaveLength(3);
    // Only the first cell of the stretch speaks, in its own name (heard when the arrow keys reach it), and says how long it is.
    const spoken = [...marked].map((td) => td.querySelector('button')!.getAttribute('aria-label'));
    expect(spoken).toEqual(['Romance, Mud: empty. Quiet stretch, 3 scenes', 'Romance, Ford: empty', 'Romance, Rain: empty']);
    expect(screen.getByRole('button', { name: 'Romance, Mud: empty. Quiet stretch, 3 scenes' }).closest('td')).toHaveClass('plot-gap');
    // While its note is being written, the cell still says so beside the box.
    await userEvent.click(screen.getByRole('button', { name: 'Romance, Mud: empty. Quiet stretch, 3 scenes' }));
    expect(screen.getByRole('textbox', { name: 'Romance, Mud' }).closest('td')!.querySelector('.sr-only')).toHaveTextContent('Quiet stretch, 3 scenes');
    expect(screen.getByRole('button', { name: 'Romance, Low water: Meet.' }).closest('td')).not.toHaveClass('plot-gap');
  });

  it('updates as notes change, without a reload', async () => {
    await store.setCell(pid, scenes[0]!, romance, 'Meet.');
    await store.setCell(pid, scenes[4]!, romance, 'Kiss.');
    await open();
    expect(noticed()).not.toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Romance, Ford: empty' }));
    await userEvent.type(screen.getByRole('textbox', { name: 'Romance, Ford' }), 'Hands.{Enter}');
    await waitFor(() => expect(noticed()).toBeNull());
    expect(document.querySelector('.plot-gap')).toBeNull();
  });
});
