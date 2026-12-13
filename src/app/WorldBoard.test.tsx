// Rule the World's Board (Task 6): the pure helpers (zoom about a point, fit, the nearest card in a
// direction), and the board as the keyboard and a screen reader meet it: cards in reading order with
// a four-part name, Alt+arrow moves written once and said, Delete and Ctrl+Z, Enter and Escape, an
// area moved with its cards in one undo step, an area deleted, the zoom readout and the view kept
// per board, and no transition when the writer asked for less motion.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { freshStore, openApp } from './testing';
import { flushPendingSave } from './autosave';
import { worldHref } from './router';
import { readWorldView, rememberWorldView } from './worldViewMemory';
import { useWorld } from './useWorld';
import { ZOOM, fitView, nearestInDirection, zoomAbout } from './WorldBoard';
import { buildWorld, type WorldCard } from '../world/model';
import type { ProjectStore } from '../store/projectStore';

vi.mock('../sync/syncScheduler', async (importOriginal) => ({ ...(await importOriginal<typeof import('../sync/syncScheduler')>()), requestSync: vi.fn() }));

const at = (x: number, y: number, id = `${x}-${y}`): WorldCard => ({
  id,
  title: id,
  body: '',
  words: 0,
  boardId: 'b',
  x,
  y,
  width: 'm',
  state: 'idea',
  bin: 'no',
  binAt: null,
  sideworld: null,
});

describe('the board’s arithmetic', () => {
  it('zoomAbout keeps the board point under the pointer where it was, and clamps to 25% and 200%', () => {
    const view = { x: 37, y: -12, zoom: 0.8 };
    const point = { x: 300, y: 210 };
    const under = { x: (point.x - view.x) / view.zoom, y: (point.y - view.y) / view.zoom };
    for (const zoom of [0.25, 0.5, 1.33, 2]) {
      const next = zoomAbout(view, point, zoom);
      expect(next.zoom).toBe(zoom);
      expect(Math.abs(next.x + under.x * next.zoom - point.x)).toBeLessThan(0.01);
      expect(Math.abs(next.y + under.y * next.zoom - point.y)).toBeLessThan(0.01);
    }
    expect(zoomAbout(view, point, 0.1).zoom).toBe(ZOOM.min);
    expect(zoomAbout(view, point, 9).zoom).toBe(ZOOM.max);
    const clamped = zoomAbout(view, point, 9);
    expect(Math.abs(clamped.x + under.x * clamped.zoom - point.x)).toBeLessThan(0.01);
  });

  it('fitView of an empty board is zoom 1 at the origin; content wider than the viewport fits inside at most 1', () => {
    expect(fitView(null, { w: 800, h: 600 })).toEqual({ x: 0, y: 0, zoom: 1 });
    const content = { x: -200, y: 100, w: 3000, h: 900 };
    const v = fitView(content, { w: 800, h: 600 });
    expect(v.zoom).toBeLessThanOrEqual(1);
    expect(v.zoom).toBeGreaterThanOrEqual(ZOOM.min);
    expect(v.x + content.x * v.zoom).toBeGreaterThanOrEqual(0);
    expect(v.y + content.y * v.zoom).toBeGreaterThanOrEqual(0);
    expect(v.x + (content.x + content.w) * v.zoom).toBeLessThanOrEqual(800);
    expect(v.y + (content.y + content.h) * v.zoom).toBeLessThanOrEqual(600);
    // Small content is not blown up past 100%.
    expect(fitView({ x: 0, y: 0, w: 100, h: 100 }, { w: 800, h: 600 }).zoom).toBe(1);
  });

  it('nearestInDirection picks the card to the right over a nearer one above', () => {
    const from = at(0, 400, 'from');
    const right = at(500, 400, 'right');
    const above = at(40, 200, 'above');
    const left = at(-400, 400, 'left');
    const cards = [from, right, above, left];
    expect(nearestInDirection(from, cards, 'right')?.id).toBe('right');
    expect(nearestInDirection(from, cards, 'up')?.id).toBe('above');
    expect(nearestInDirection(from, cards, 'left')?.id).toBe('left');
    expect(nearestInDirection(from, cards, 'down')).toBeNull();
  });
});

let store: ProjectStore;
let pid: string;
let magic: string;

beforeEach(async () => {
  localStorage.clear();
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
  magic = await store.createBoard(pid, 'Magic');
  rememberWorldView(pid, { mode: 'board', boardId: magic });
});

afterEach(async () => {
  cleanup();
  await flushPendingSave();
  delete (window as { matchMedia?: unknown }).matchMedia;
  localStorage.clear();
});

const card = (title: string, x: number, y: number, extra: { boardId?: string; body?: string; state?: 'idea' | 'settled' | 'question' } = {}) =>
  store.createCard(pid, { boardId: extra.boardId ?? magic, title, body: extra.body ?? '', x, y, ...(extra.state ? { state: extra.state } : {}) });
const world = async () => buildWorld(await store.worldFiles(pid));
const placeOf = async (id: string) => {
  const c = (await world()).cards.get(id)!;
  return { x: c.x, y: c.y };
};

async function openBoard(name = 'Magic') {
  openApp(worldHref(pid));
  return screen.findByRole('region', { name: `Board ${name}` });
}
const cardButton = (name: RegExp | string) => screen.findByRole('button', { name });

describe('the Board', () => {
  it('cards are in the DOM in reading order with the four-part name', async () => {
    await store.setArea(pid, magic, 'area00000001', { name: 'Magic', rect: { x: 0, y: 0, w: 700, h: 400 } });
    const dev = await card('Devourers', 340, 70, { state: 'settled', body: 'They eat *salt*.' });
    const a = await card('First', 60, 80);
    const b = await card('Outside', 60, 900, { state: 'question' });
    const c = await card('Third', 60, 200);
    await store.setLine(pid, dev, a, { label: 'feeds' });
    await store.setLine(pid, b, dev, {});
    await store.setLine(pid, dev, c, {});
    await openBoard();
    const list = await screen.findByRole('list', { name: 'Cards on the board Magic' });
    await waitFor(() => expect(within(list).getAllByRole('button')).toHaveLength(4));
    expect(within(list).getAllByRole('button').map((el) => el.getAttribute('aria-label'))).toEqual([
      'First. Idea. In the area Magic. 1 connection.',
      'Devourers. Settled. In the area Magic. 3 connections.',
      'Third. Idea. In the area Magic. 1 connection.',
      'Outside. Open question. Not in an area. 1 connection.',
    ]);
    for (const el of within(list).getAllByRole('button')) expect(el).toHaveAttribute('tabindex', '0');
    // Its excerpt is plain text: the emphasis marks are gone.
    expect(within(list).getAllByRole('button')[1]).toHaveTextContent('They eat salt.');
    expect(screen.queryByText('The board is drawn in the next step.')).toBeNull();
  });

  it('a card with no lines says so, and a picture shows as its description', async () => {
    await card('Lonely', 60, 80, { body: 'Before.\n\n![A map of the coast](images/aaaaaaaaaaaa.jpg)' });
    await openBoard();
    const el = await cardButton('Lonely. Idea. Not in an area. No connections.');
    expect(el).toHaveTextContent('[Picture: A map of the coast]');
  });

  it('Alt+ArrowRight moves the focused card 20 px, writes once after the run, and says it moved', async () => {
    const id = await card('Devourers', 100, 100);
    await openBoard();
    const el = await cardButton(/^Devourers\./);
    const spy = vi.spyOn(store, 'placeCardsChecked');
    el.focus();
    await userEvent.keyboard('{Alt>}{ArrowRight}{ArrowRight}{ArrowRight}{/Alt}');
    const status = await screen.findByText('“Devourers” moved.');
    expect(status.closest('[role="status"]')).not.toBeNull();
    await waitFor(async () => expect(await placeOf(id)).toEqual({ x: 160, y: 100 }));
    expect(spy).toHaveBeenCalledTimes(1);
    expect(el).toHaveFocus();
  });

  it('moving a card into an area says so, and out of it', async () => {
    await store.setArea(pid, magic, 'area00000001', { name: 'Places', rect: { x: 400, y: 0, w: 400, h: 300 } });
    await card('Devourers', 200, 40);
    await openBoard();
    const el = await cardButton(/^Devourers\./);
    el.focus();
    await userEvent.keyboard('{Alt>}{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}{/Alt}');
    expect(await screen.findByText('“Devourers” moved into the area “Places”.')).toBeVisible();
    await waitFor(() => expect(el).toHaveAccessibleName('Devourers. Idea. In the area Places. No connections.'));
    await userEvent.keyboard('{Alt>}{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}{/Alt}');
    expect(await screen.findByText('“Devourers” moved out of its area.')).toBeVisible();
  });

  it('Delete trashes the card and Ctrl+Z brings it back', async () => {
    const id = await card('Devourers', 100, 100);
    await openBoard();
    const el = await cardButton(/^Devourers\./);
    el.focus();
    await userEvent.keyboard('{Delete}');
    expect(await screen.findByText('Moved “Devourers” to the trash.')).toBeVisible();
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Devourers\./ })).toBeNull());
    expect((await world()).cards.get(id)!.bin).toBe('trash');
    expect(screen.getByRole('region', { name: 'Board Magic' })).toHaveFocus();
    await userEvent.keyboard('{Control>}z{/Control}');
    expect(await screen.findByText('Undone.')).toBeVisible();
    expect(await cardButton(/^Devourers\./)).toBeVisible();
    expect((await world()).cards.get(id)!.bin).toBe('no');
    await userEvent.keyboard('{Shift>}{Control>}z{/Control}{/Shift}');
    expect(await screen.findByText('Redone.')).toBeVisible();
    await waitFor(async () => expect((await world()).cards.get(id)!.bin).toBe('trash'));
    await userEvent.keyboard('{Shift>}{Control>}z{/Control}{/Shift}');
    expect(await screen.findByText('Nothing to redo.')).toBeVisible();
  });

  it('a Markdown picture with a remote address stays typed text: no image on the board or in the card editor, no request', async () => {
    const remote = '![map](https://example.invalid/map.png)';
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    await card('Map', 100, 100, { body: remote });
    await openBoard();
    const el = await cardButton(/^Map\./);
    expect(el).toHaveTextContent('map');
    el.focus();
    await userEvent.keyboard('{Enter}');
    const panel = await screen.findByRole('region', { name: 'Card' });
    const text = await within(panel).findByRole('textbox', { name: 'Card text' });
    await waitFor(() => expect(text).toHaveTextContent(remote));
    for (const part of [screen.getByRole('region', { name: 'Board Magic' }), panel]) expect(part.querySelectorAll('img, picture, source, [data-picture]')).toHaveLength(0);
    expect(document.body.innerHTML).not.toContain('example.invalid/map.png"');
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it('Enter opens the panel and Escape returns focus to the card', async () => {
    await card('Devourers', 100, 100);
    await card('The Emptiness', 500, 100);
    await openBoard();
    const el = await cardButton(/^Devourers\./);
    el.focus();
    // Arrows go to the nearest card in that direction.
    await userEvent.keyboard('{ArrowRight}');
    const other = await cardButton(/^The Emptiness\./);
    expect(other).toHaveFocus();
    await userEvent.keyboard('{ArrowLeft}{Enter}');
    const panel = await screen.findByRole('region', { name: 'Card' });
    expect(await within(panel).findByRole('textbox', { name: 'Title' })).toHaveValue('Devourers');
    within(panel).getByRole('textbox', { name: 'Title' }).focus();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Card' })).toBeNull());
    await waitFor(() => expect(el).toHaveFocus());
  });

  it('dragging an area’s name bar moves its cards with it, in one undo step', async () => {
    await store.setArea(pid, magic, 'area00000001', { name: 'Places', rect: { x: 400, y: 0, w: 400, h: 300 } });
    const inside = await card('Harbour', 450, 40);
    const outside = await card('Road', 0, 600);
    await openBoard();
    await cardButton(/^Harbour\./);
    const bar = document.querySelector<HTMLElement>('[data-area-bar="area00000001"]')!;
    fireEvent.pointerDown(bar, { pointerId: 1, button: 0, clientX: 500, clientY: 10, isPrimary: true });
    fireEvent.pointerMove(bar, { pointerId: 1, clientX: 540, clientY: 40, isPrimary: true });
    fireEvent.pointerMove(bar, { pointerId: 1, clientX: 600, clientY: 70, isPrimary: true });
    fireEvent.pointerUp(bar, { pointerId: 1, clientX: 600, clientY: 70, isPrimary: true });
    await waitFor(async () => expect(await placeOf(inside)).toEqual({ x: 550, y: 100 }));
    expect((await world()).boards[0]!.areas[0]).toMatchObject({ x: 500, y: 60 });
    expect(await placeOf(outside)).toEqual({ x: 0, y: 600 });
    expect(await screen.findByText('The area “Places” moved.')).toBeVisible();
    screen.getByRole('region', { name: 'Board Magic' }).focus();
    await userEvent.keyboard('{Control>}z{/Control}');
    await waitFor(async () => expect(await placeOf(inside)).toEqual({ x: 450, y: 40 }));
    expect((await world()).boards[0]!.areas[0]).toMatchObject({ x: 400, y: 0 });
  });

  it('Ctrl+Z after an area move leaves an area another device moved since where it is', async () => {
    await store.setArea(pid, magic, 'area00000001', { name: 'Places', rect: { x: 400, y: 0, w: 400, h: 300 } });
    await openBoard();
    const bar = await waitFor(() => document.querySelector<HTMLElement>('[data-area-bar="area00000001"]')!);
    fireEvent.pointerDown(bar, { pointerId: 1, button: 0, clientX: 500, clientY: 10, isPrimary: true });
    fireEvent.pointerMove(bar, { pointerId: 1, clientX: 540, clientY: 40, isPrimary: true });
    fireEvent.pointerMove(bar, { pointerId: 1, clientX: 600, clientY: 70, isPrimary: true });
    fireEvent.pointerUp(bar, { pointerId: 1, clientX: 600, clientY: 70, isPrimary: true });
    expect(await screen.findByText('The area “Places” moved.')).toBeVisible();
    // Another device moves the area.
    await useWorld.getState().act((s, p) => s.setArea(p, magic, 'area00000001', { rect: { x: 900, y: 900, w: 400, h: 300 } }));
    screen.getByRole('region', { name: 'Board Magic' }).focus();
    await userEvent.keyboard('{Control>}z{/Control}');
    expect(await screen.findByText('That could not be undone.')).toBeVisible();
    expect((await world()).boards[0]!.areas[0]).toMatchObject({ x: 900, y: 900 });
  });

  it('Shift+Ctrl+Z after an area move was undone leaves an area another device moved since where it is', async () => {
    await store.setArea(pid, magic, 'area00000001', { name: 'Places', rect: { x: 400, y: 0, w: 400, h: 300 } });
    await openBoard();
    const bar = await waitFor(() => document.querySelector<HTMLElement>('[data-area-bar="area00000001"]')!);
    fireEvent.pointerDown(bar, { pointerId: 1, button: 0, clientX: 500, clientY: 10, isPrimary: true });
    fireEvent.pointerMove(bar, { pointerId: 1, clientX: 540, clientY: 40, isPrimary: true });
    fireEvent.pointerMove(bar, { pointerId: 1, clientX: 600, clientY: 70, isPrimary: true });
    fireEvent.pointerUp(bar, { pointerId: 1, clientX: 600, clientY: 70, isPrimary: true });
    expect(await screen.findByText('The area “Places” moved.')).toBeVisible();
    const region = screen.getByRole('region', { name: 'Board Magic' });
    region.focus();
    await userEvent.keyboard('{Control>}z{/Control}');
    expect(await screen.findByText('Undone.')).toBeVisible();
    await waitFor(async () => expect((await world()).boards[0]!.areas[0]).toMatchObject({ x: 400, y: 0 }));
    await useWorld.getState().act((s, p) => s.setArea(p, magic, 'area00000001', { rect: { x: 900, y: 900, w: 400, h: 300 } }));
    region.focus();
    await userEvent.keyboard('{Shift>}{Control>}z{/Control}{/Shift}');
    expect(await screen.findByText('That could not be redone.')).toBeVisible();
    expect((await world()).boards[0]!.areas[0]).toMatchObject({ x: 900, y: 900 });
  });

  it('a pointer capture lost mid-drag ends the drag: nothing is written, the card goes back, and the next drag works', async () => {
    const id = await card('Harbour', 100, 100);
    await openBoard();
    const el = await cardButton(/^Harbour\./);
    const item = el.closest<HTMLElement>('[data-world-card-item]')!;
    const spy = vi.spyOn(store, 'placeCardsChecked');
    fireEvent.pointerDown(el, { pointerId: 1, button: 0, clientX: 150, clientY: 150, isPrimary: true });
    fireEvent.pointerMove(el, { pointerId: 1, clientX: 200, clientY: 190, isPrimary: true });
    fireEvent.pointerMove(el, { pointerId: 1, clientX: 250, clientY: 230, isPrimary: true });
    fireEvent.lostPointerCapture(screen.getByRole('region', { name: 'Board Magic' }), { pointerId: 1 });
    await waitFor(() => expect(item.style.transform).toBe('translate(100px, 100px)'));
    expect(item.classList.contains('dragging')).toBe(false);
    expect(spy).not.toHaveBeenCalled();
    // A second pointer later is a drag of its own, not a pinch with the lost one.
    fireEvent.pointerDown(el, { pointerId: 2, button: 0, clientX: 150, clientY: 150, isPrimary: true });
    fireEvent.pointerMove(el, { pointerId: 2, clientX: 170, clientY: 160, isPrimary: true });
    fireEvent.pointerUp(el, { pointerId: 2, clientX: 190, clientY: 170, isPrimary: true });
    await waitFor(async () => expect(await placeOf(id)).toEqual({ x: 140, y: 120 }));
  });

  it('lifting a pinching finger while a third stays down ends the pinch there', async () => {
    await card('Harbour', 100, 100);
    const region = await openBoard();
    expect(await screen.findByText('100%')).toBeVisible();
    const touch = (id: number, x: number, y: number) => ({ pointerId: id, pointerType: 'touch', button: 0, clientX: x, clientY: y });
    fireEvent.pointerDown(region, touch(1, 100, 100));
    fireEvent.pointerDown(region, touch(2, 300, 100));
    fireEvent.pointerMove(region, touch(2, 500, 100));
    fireEvent.pointerDown(region, touch(3, 50, 50));
    fireEvent.pointerUp(region, touch(1, 100, 100));
    // The pinch ended with the finger, the other two still down: its view is kept (remembered within a second).
    expect(await screen.findByText('200%')).toBeVisible();
    await waitFor(() => expect(readWorldView(pid).boards[magic]?.zoom).toBe(2), { timeout: 2500 });
    // The fingers still down move nothing.
    fireEvent.pointerMove(region, touch(2, 700, 300));
    fireEvent.pointerMove(region, touch(3, 90, 400));
    expect(screen.getByText('200%')).toBeVisible();
    fireEvent.pointerUp(region, touch(2, 700, 300));
    fireEvent.pointerUp(region, touch(3, 90, 400));
    expect(screen.getByText('200%')).toBeVisible();
    // The next pinch works from there.
    fireEvent.pointerDown(region, touch(4, 100, 100));
    fireEvent.pointerDown(region, touch(5, 300, 100));
    fireEvent.pointerMove(region, touch(5, 200, 100));
    fireEvent.pointerUp(region, touch(5, 200, 100));
    fireEvent.pointerUp(region, touch(4, 100, 100));
    expect(await screen.findByText('100%')).toBeVisible();
  });

  it('a card a sync pass moved to another board mid-drag is not placed by the drop', async () => {
    const places = await store.createBoard(pid, 'Places');
    const id = await card('Harbour', 100, 100);
    await openBoard();
    const el = await cardButton(/^Harbour\./);
    fireEvent.pointerDown(el, { pointerId: 1, button: 0, clientX: 150, clientY: 150, isPrimary: true });
    fireEvent.pointerMove(el, { pointerId: 1, clientX: 200, clientY: 190, isPrimary: true });
    // Another device's move arrives while the pointer is still down.
    await store.placeCards(pid, [{ id, boardId: places, x: 900, y: 900 }]);
    fireEvent.pointerUp(el, { pointerId: 1, clientX: 250, clientY: 230, isPrimary: true });
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Harbour\./ })).toBeNull());
    expect((await world()).cards.get(id)).toMatchObject({ boardId: places, x: 900, y: 900 });
  });

  it('Alt+ArrowRight then Ctrl+Z at once puts that card back and touches nothing else', async () => {
    const a = await card('Harbour', 100, 100);
    const b = await card('Road', 100, 600);
    await openBoard();
    const road = await cardButton(/^Road\./);
    road.focus();
    await userEvent.keyboard('{Alt>}{ArrowRight}{/Alt}');
    await waitFor(async () => expect(await placeOf(b)).toEqual({ x: 120, y: 600 }));
    await screen.findByText('“Road” moved.');
    const harbour = await cardButton(/^Harbour\./);
    harbour.focus();
    await userEvent.keyboard('{Alt>}{ArrowRight}{ArrowRight}{/Alt}{Control>}z{/Control}');
    expect(await screen.findByText('Undone.')).toBeVisible();
    await waitFor(async () => expect(await placeOf(a)).toEqual({ x: 100, y: 100 }));
    expect(await placeOf(b)).toEqual({ x: 120, y: 600 });
  });

  it('Ctrl+Z after a move leaves a card another device moved since where it is, and says so', async () => {
    const a = await card('Harbour', 100, 100);
    await openBoard();
    const el = await cardButton(/^Harbour\./);
    el.focus();
    await userEvent.keyboard('{Alt>}{ArrowRight}{/Alt}');
    await screen.findByText('“Harbour” moved.');
    await waitFor(async () => expect(await placeOf(a)).toEqual({ x: 120, y: 100 }));
    // Another device moves it (a newer change).
    await useWorld.getState().act((s, p) => s.placeCards(p, [{ id: a, x: 700, y: 400 }]));
    el.focus();
    await userEvent.keyboard('{Control>}z{/Control}');
    expect(await screen.findByText('That could not be undone.')).toBeVisible();
    expect(await placeOf(a)).toEqual({ x: 700, y: 400 });
  });

  it('Ctrl+Z after a move leaves a card a sync pass put on another board there (the undo half’s onBoard)', async () => {
    const a = await card('Harbour', 100, 100);
    const places = await store.createBoard(pid, 'Places');
    await openBoard();
    const el = await cardButton(/^Harbour\./);
    el.focus();
    await userEvent.keyboard('{Alt>}{ArrowRight}{/Alt}');
    await screen.findByText('“Harbour” moved.');
    await waitFor(async () => expect(await placeOf(a)).toEqual({ x: 120, y: 100 }));
    await useWorld.getState().act((s, p) => s.placeCards(p, [{ id: a, boardId: places }]));
    await userEvent.click(screen.getByRole('button', { name: 'Fit' }));
    await userEvent.keyboard('{Control>}z{/Control}');
    expect(await screen.findByText('That could not be undone.')).toBeVisible();
    expect((await world()).cards.get(a)).toMatchObject({ boardId: places, x: 120, y: 100 });
  });

  it('a move whose every card a sync pass took away meanwhile is no step and says nothing moved', async () => {
    const a = await card('Harbour', 100, 100);
    const places = await store.createBoard(pid, 'Places');
    await openBoard();
    const el = await cardButton(/^Harbour\./);
    // The card leaves this board between the key and the write.
    const real = store.placeCardsChecked.bind(store);
    vi.spyOn(store, 'placeCardsChecked').mockImplementationOnce(async (p, changes) => {
      await store.placeCards(p, [{ id: a, boardId: places }]);
      return real(p, changes);
    });
    el.focus();
    await userEvent.keyboard('{Alt>}{ArrowRight}{/Alt}');
    expect(await screen.findByText('“Harbour” could not be moved.')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Fit' }));
    await userEvent.keyboard('{Control>}z{/Control}');
    expect(await screen.findByText('Nothing to undo.')).toBeVisible();
  });

  it('the board’s one ResizeObserver is made again only when its cards change, not on every change to the world', async () => {
    const a = await card('Harbour', 100, 100);
    let made = 0;
    class Counting {
      constructor() {
        made++;
      }
      observe() {}
      disconnect() {}
    }
    vi.stubGlobal('ResizeObserver', Counting);
    try {
      await openBoard();
      await cardButton(/^Harbour\./);
      const first = made;
      await useWorld.getState().act((s, p) => s.placeCards(p, [{ id: a, state: 'settled' }]));
      await waitFor(async () => expect((await cardButton(/^Harbour\./)).getAttribute('aria-label')).toMatch(/Settled/));
      expect(made).toBe(first);
      await card('Road', 400, 100);
      await useWorld.getState().load(pid);
      await cardButton(/^Road\./);
      await waitFor(() => expect(made).toBe(first + 1));
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('Delete then Ctrl+Z at once restores that card', async () => {
    const a = await card('Harbour', 100, 100);
    const b = await card('Road', 100, 600);
    await openBoard();
    const road = await cardButton(/^Road\./);
    road.focus();
    await userEvent.keyboard('{Alt>}{ArrowRight}{/Alt}');
    await waitFor(async () => expect(await placeOf(b)).toEqual({ x: 120, y: 600 }));
    await screen.findByText('“Road” moved.');
    (await cardButton(/^Harbour\./)).focus();
    await userEvent.keyboard('{Delete}{Control>}z{/Control}');
    expect(await screen.findByText('Undone.')).toBeVisible();
    await waitFor(async () => expect((await world()).cards.get(a)!.bin).toBe('no'));
    expect(await placeOf(b)).toEqual({ x: 120, y: 600 });
  });

  it('Escape on the toolbar stops drawing an area', async () => {
    await card('Harbour', 80, 80);
    await openBoard();
    await userEvent.click(await screen.findByRole('button', { name: 'Area' }));
    expect(await screen.findByText('Drag on the board to draw the area. Escape stops.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Area' })).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByText('Drag on the board to draw the area. Escape stops.')).toBeNull());
    expect(screen.getByRole('button', { name: 'Area' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('a drag whose write fails puts the card back and says so', async () => {
    await card('Harbour', 100, 100);
    await openBoard();
    const el = await cardButton(/^Harbour\./);
    vi.spyOn(store, 'placeCardsChecked').mockRejectedValueOnce(new Error('disk full'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    fireEvent.pointerDown(el, { pointerId: 1, button: 0, clientX: 150, clientY: 150, isPrimary: true });
    fireEvent.pointerMove(el, { pointerId: 1, clientX: 200, clientY: 190, isPrimary: true });
    fireEvent.pointerUp(el, { pointerId: 1, clientX: 250, clientY: 230, isPrimary: true });
    expect(await screen.findByText('“Harbour” could not be moved.')).toBeVisible();
    await waitFor(() => expect(el.closest<HTMLElement>('[data-world-card-item]')!.style.transform).toBe('translate(100px, 100px)'));
  });

  it('a remembered zoom out of range is clamped', async () => {
    await card('Harbour', 80, 80);
    rememberWorldView(pid, { boards: { [magic]: { x: 0, y: 0, zoom: 0 } } });
    await openBoard();
    expect(await screen.findByText('25%')).toBeVisible();
  });

  it('deleting an area leaves its cards where they are', async () => {
    await store.setArea(pid, magic, 'area00000001', { name: 'Places', rect: { x: 400, y: 0, w: 400, h: 300 } });
    const inside = await card('Harbour', 450, 40);
    await openBoard();
    await userEvent.click(await screen.findByRole('button', { name: 'Menu for the area “Places”' }));
    await userEvent.click(screen.getByRole('button', { name: 'Delete area' }));
    expect(await screen.findByText('Deleted the area “Places”. Its cards stay where they are.')).toBeVisible();
    await waitFor(async () => expect((await world()).boards[0]!.areas).toEqual([]));
    expect(await placeOf(inside)).toEqual({ x: 450, y: 40 });
    expect(await cardButton('Harbour. Idea. Not in an area. No connections.')).toBeVisible();
  });

  it('Area by keyboard makes one at the free spot with its name field focused', async () => {
    await card('Harbour', 80, 80);
    await openBoard();
    const area = await screen.findByRole('button', { name: 'Area' });
    area.focus();
    await userEvent.keyboard('{Enter}');
    const name = await screen.findByRole('textbox', { name: 'Name of the area' });
    await waitFor(() => expect(name).toHaveFocus());
    await waitFor(async () => expect((await world()).boards[0]!.areas[0]).toMatchObject({ x: 420, y: 80, w: 480, h: 320, name: 'Untitled area' }));
  });

  it('the readout follows the zoom and the view is remembered per board', async () => {
    const places = await store.createBoard(pid, 'Places');
    await card('Harbour', 80, 80);
    await openBoard();
    expect(await screen.findByText('100%')).toBeVisible();
    await userEvent.click(await screen.findByRole('button', { name: 'Zoom in' }));
    expect(await screen.findByText('125%')).toBeVisible();
    await waitFor(() => expect(readWorldView(pid).boards[magic]?.zoom).toBe(1.25));
    const view = screen.getByRole('region', { name: 'Board Magic' });
    view.focus();
    await userEvent.keyboard('-');
    await userEvent.keyboard('-');
    expect(await screen.findByText('75%')).toBeVisible();
    await waitFor(() => expect(readWorldView(pid).boards[magic]?.zoom).toBe(0.75));
    await userEvent.click(within(screen.getByRole('navigation', { name: 'Boards' })).getByRole('button', { name: 'Places' }));
    await screen.findByRole('region', { name: 'Board Places' });
    expect(screen.getByText('100%')).toBeVisible();
    expect(readWorldView(pid).boards[places]).toBeUndefined();
    await userEvent.click(within(screen.getByRole('navigation', { name: 'Boards' })).getByRole('button', { name: 'Magic' }));
    await screen.findByRole('region', { name: 'Board Magic' });
    expect(screen.getByText('75%')).toBeVisible();
  });

  it('with prefers-reduced-motion the surface has no transition', async () => {
    window.matchMedia = ((query: string) =>
      ({ matches: query.includes('prefers-reduced-motion'), media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList) as typeof window.matchMedia;
    await card('Harbour', 80, 80);
    await openBoard();
    await userEvent.click(await screen.findByRole('button', { name: 'Zoom in' }));
    const surface = (await screen.findByRole('region', { name: 'Board Magic' })).querySelector<HTMLElement>('.world-surface')!;
    expect(await screen.findByText('125%')).toBeVisible();
    expect(surface.style.transition).toBe('none');
    // Without the wish, a button's zoom eases.
    cleanup();
    delete (window as { matchMedia?: unknown }).matchMedia;
    await openBoard();
    await userEvent.click(await screen.findByRole('button', { name: 'Zoom in' }));
    expect(await screen.findByText('150%')).toBeVisible();
    expect((await screen.findByRole('region', { name: 'Board Magic' })).querySelector<HTMLElement>('.world-surface')!.style.transition).not.toBe('none');
  });
});
