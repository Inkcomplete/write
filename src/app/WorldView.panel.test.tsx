// Rule the World (Task 7 review m6): a card that goes to the trash while its panel is open closes
// its panel once what was typed is saved; a card opened meanwhile keeps its panel.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { freshStore, openApp } from './testing';
import { worldHref } from './router';
import { rememberWorldView } from './worldViewMemory';
import { resetWorld, useWorld } from './useWorld';
import { flushPendingSave } from './autosave';
import type { ProjectStore } from '../store/projectStore';

const flush = vi.hoisted(() => ({ hold: null as Promise<void> | null }));
vi.mock('./autosave', async (importOriginal) => {
  const real = await importOriginal<typeof import('./autosave')>();
  return { ...real, flushPendingSave: vi.fn(async () => (flush.hold ? flush.hold.then(() => real.flushPendingSave()) : real.flushPendingSave())) };
});
vi.mock('../sync/syncScheduler', async (importOriginal) => ({ ...(await importOriginal<typeof import('../sync/syncScheduler')>()), requestSync: vi.fn() }));

let store: ProjectStore;
let pid: string;
let a: string;

beforeEach(async () => {
  localStorage.clear();
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
  const magic = await store.createBoard(pid, 'Magic');
  a = await store.createCard(pid, { boardId: magic, title: 'Devourers', x: 80, y: 80 });
  await store.createCard(pid, { boardId: magic, title: 'Salt', x: 400, y: 80 });
  rememberWorldView(pid, { mode: 'outline', boardId: magic });
});

afterEach(() => {
  flush.hold = null;
  cleanup();
  localStorage.clear();
});

describe('the panel of a card that goes to the trash', () => {
  it('closes after the save, but a card opened while the save waited keeps its panel', async () => {
    openApp(worldHref(pid));
    const outline = await screen.findByRole('region', { name: 'Outline' });
    await userEvent.click(await within(outline).findByRole('button', { name: /^Devourers/ }));
    await within(await screen.findByRole('region', { name: 'Card' })).findByDisplayValue('Devourers');
    let release!: () => void;
    flush.hold = new Promise<void>((r) => (release = r));
    // Devourers goes to the trash (another device): its panel waits for the save.
    await useWorld.getState().act((s, p) => s.trashCards(p, [a]));
    await userEvent.click(await within(outline).findByRole('button', { name: /^Salt/ }));
    await within(screen.getByRole('region', { name: 'Card' })).findByDisplayValue('Salt');
    // The panel's close waits on the held save: release it and wait for that very save to end.
    const saves = vi.mocked(flushPendingSave).mock.results;
    expect(saves.length).toBeGreaterThan(0);
    release();
    await Promise.all(saves.map((r) => r.value));
    await waitFor(() => expect(within(screen.getByRole('region', { name: 'Card' })).getByDisplayValue('Salt')).toBeVisible());
  });
});

describe('a link to a card', () => {
  it('opens that card’s panel when the view is opened fresh at the link', async () => {
    resetWorld();
    // The world is read after the view is on the screen (a slow device).
    const real = store.worldFiles.bind(store);
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    vi.spyOn(store, 'worldFiles').mockImplementation(async (p) => {
      await held;
      return real(p);
    });
    openApp(worldHref(pid, { card: a }));
    await screen.findByRole('heading', { name: /Rule the World/ });
    release();
    const panel = await screen.findByRole('region', { name: 'Card' });
    expect(await within(panel).findByDisplayValue('Devourers')).toBeVisible();
  });
});
