// The shared screens in a screenplay (Task 9): binder rows, Make a Scene and Plotris use the scene
// heading as the title (F11, F34, F38); the scene card has no word target; import is a Fountain file.
// Each assertion has a novel-side twin.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { addScene, findEditor, freshStore, openApp } from './testing';
import { bookHref, progressHref } from './router';
import type { ProjectStore } from '../store/projectStore';

let store: ProjectStore;
beforeEach(async () => {
  store = await freshStore();
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  localStorage.clear();
});

async function screenplay() {
  const pid = (await store.createProject('Harbour Lights', 'screenplay')).id;
  const a = await addScene(store, pid, null, 'Stored one', 'INT. DOCK - NIGHT\n\nRain.\n');
  const b = await addScene(store, pid, null, '', 'Mara waits.\n');
  return { pid, a, b };
}
async function novel() {
  const pid = (await store.createProject('The Salt Road', 'novel')).id;
  const a = await addScene(store, pid, null, 'Low water', 'The river dropped.');
  return { pid, a };
}
const binder = () => within(document.querySelector<HTMLElement>('.binder')!);

describe('a screenplay on the shared screens', () => {
  it('the binder shows each scene’s heading only: no number, no “Scenes” heading', async () => {
    const { pid, a } = await screenplay();
    openApp(bookHref(pid, a));
    await findEditor();
    const link = await binder().findByRole('link', { name: /INT\. DOCK - NIGHT/ });
    expect(link.textContent).toBe('INT. DOCK - NIGHT');
    expect(binder().queryByText('Stored one')).toBeNull();
    expect(binder().queryByRole('heading', { name: /^Scenes$/ })).toBeNull();
    expect(binder().queryByText(/^\d+ · /)).toBeNull();
  });

  it('Make a Scene cards use the heading, with the Untitled scene fallback for display only', async () => {
    const { pid, b } = await screenplay();
    openApp(`#/p/${pid}/corkboard`);
    expect(await screen.findByRole('button', { name: /^INT\. DOCK - NIGHT/ })).toBeVisible();
    expect(screen.getByRole('button', { name: /^Untitled scene/ })).toBeVisible();
    expect((await store.readScene(pid, b)).meta.title).toBe('');
  });

  it('Plotris names linked scenes by the heading, with the Untitled scene fallback', async () => {
    const { pid, a, b } = await screenplay();
    const column = await store.addPlotColumn(pid, { name: 'Act one' });
    const storyline = await store.addStoryline(pid, { name: 'Mara' });
    await store.addHappening(pid, { columnId: column, storylineId: storyline, title: 'Rain', sceneId: a });
    await store.addHappening(pid, { columnId: column, storylineId: storyline, title: 'Waits', sceneId: b });
    openApp(`#/p/${pid}/plot`);
    const heading = await screen.findByRole('link', { name: /INT\. DOCK - NIGHT/ });
    expect(heading).toHaveAttribute('href', bookHref(pid, a));
    expect(screen.getByRole('link', { name: /Untitled scene/ })).toBeVisible();
  });

  it('the scene card hides Word target and keeps synopsis, status, POV and place', async () => {
    const { pid, a } = await screenplay();
    openApp(bookHref(pid, a));
    await findEditor();
    const card = within(document.querySelector<HTMLElement>('.inspector')!);
    expect(card.queryByLabelText('Word target')).toBeNull();
    for (const name of ['Synopsis', 'Status', 'POV', 'Place']) expect(card.getByLabelText(name)).toBeTruthy();
  });

  it('a folder’s menu has no Add scene (owner, 8 Dec), and still has Add note page', async () => {
    const { pid, a } = await screenplay();
    await store.createFolder(pid, null, 'Act one', 'chapter');
    openApp(bookHref(pid, a));
    await findEditor();
    await userEvent.setup().click(await binder().findByRole('button', { name: 'Actions for Act one' }));
    const menu = within(document.querySelector<HTMLElement>('.row-menu')!);
    expect(menu.getByRole('button', { name: 'Add sketchpad' })).toBeVisible();
    expect(menu.queryByRole('button', { name: 'Add scene' })).toBeNull();
  });

  it('Wordict: the same page and left-column line, in words, while the binder still shows pages (step 10, F36)', async () => {
    const { pid } = await screenplay();
    openApp(progressHref(pid));
    expect(await screen.findByRole('heading', { level: 1, name: 'Wordict progress' })).toBeVisible();
    expect(binder().getByRole('link', { name: 'Wordict progress' })).toHaveAttribute('aria-current', 'page');
    expect(binder().getByText('0 words today')).toBeVisible();
    await waitFor(() => expect(document.querySelector('.binder-total')!.textContent).toMatch(/^\d+ pages?$/));
  });

  it('Import a manuscript is absent', async () => {
    const { pid, a } = await screenplay();
    openApp(bookHref(pid, a));
    await findEditor();
    expect(screen.queryByLabelText('Import a manuscript')).toBeNull();
    expect(screen.getByLabelText('Import a Fountain file')).toBeTruthy();
  });
});

describe('a novel on the same screens is unchanged', () => {
  it('binder shows the title; Word target and Import a manuscript stay', async () => {
    const { pid, a } = await novel();
    openApp(bookHref(pid, a));
    await findEditor();
    expect(await binder().findByRole('link', { name: 'Low water' })).toBeVisible();
    const card = within(document.querySelector<HTMLElement>('.inspector')!);
    expect(card.getByLabelText('Word target')).toBeTruthy();
    expect(screen.getByLabelText('Import a manuscript')).toBeTruthy();
    expect(screen.queryByLabelText('Import a Fountain file')).toBeNull();
  });

  it('Make a Scene shows the title', async () => {
    const { pid } = await novel();
    openApp(`#/p/${pid}/corkboard`);
    expect(await screen.findByRole('button', { name: /^Low water/ })).toBeVisible();
  });

  it('Plotris shows the title', async () => {
    const { pid, a } = await novel();
    const column = await store.addPlotColumn(pid, { name: 'Part one' });
    const storyline = await store.addStoryline(pid, { name: 'Debt' });
    await store.addHappening(pid, { columnId: column, storylineId: storyline, title: 'Owes Kell', sceneId: a });
    openApp(`#/p/${pid}/plot`);
    expect(await screen.findByRole('link', { name: /Low water/ })).toBeVisible();
  });
});
