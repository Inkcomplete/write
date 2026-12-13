// Lines on the Board (Task 7): drawn between live cards only, tags for lines to another board that
// take the writer there, what one selected card touches, a line's label from a double-click, Flip
// and Delete on a selected line, and a line drawn from a card's handle taken back with Ctrl+Z.
// jsdom draws nothing: the viewport is at (0, 0), the view at 100%, and a card not measured counts
// as CARD_MAX_H / 2 tall, so the board's coordinates are the pointer's.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { freshStore, openApp } from './testing';
import { flushPendingSave } from './autosave';
import { worldHref } from './router';
import { rememberWorldView } from './worldViewMemory';
import { useWorld } from './useWorld';
import { buildWorld } from '../world/model';
import type { ProjectStore } from '../store/projectStore';

vi.mock('../sync/syncScheduler', async (importOriginal) => ({ ...(await importOriginal<typeof import('../sync/syncScheduler')>()), requestSync: vi.fn() }));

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
  localStorage.clear();
});

const card = (title: string, x: number, y: number, boardId = magic) => store.createCard(pid, { boardId, title, body: '', x, y });
const lines = async () => buildWorld(await store.worldFiles(pid)).lines;
const drawn = () => [...document.querySelectorAll<SVGElement>('[data-line]')].map((g) => g.dataset.line);
const item = (id: string) => document.querySelector<HTMLElement>(`[data-world-card-item="${id}"]`)!;
const viewport = () => screen.getByRole('region', { name: 'Board Magic' });

async function openBoard() {
  openApp(worldHref(pid));
  await screen.findByRole('region', { name: 'Board Magic' });
}

/** A click (pointer down and up, not moved) at a point of the board. */
function tap(target: HTMLElement, x: number, y: number, pointerId = 1) {
  fireEvent.pointerDown(target, { pointerId, button: 0, clientX: x, clientY: y, isPrimary: true });
  fireEvent.pointerUp(target, { pointerId, button: 0, clientX: x, clientY: y, isPrimary: true });
}

describe('lines on the Board', () => {
  it('a line to a card in the trash is not drawn, and is drawn again once the card is restored', async () => {
    const a = await card('Devourers', 60, 80);
    const b = await card('The Emptiness', 500, 80);
    await store.setLine(pid, a, b, { label: 'feeds' });
    await openBoard();
    await waitFor(() => expect(drawn()).toEqual([`${a}>${b}`]));
    expect(screen.getByText('feeds')).toBeVisible();
    await useWorld.getState().act((s, p) => s.trashCards(p, [b]));
    await waitFor(() => expect(drawn()).toEqual([]));
    expect(screen.queryByText('feeds')).toBeNull();
    await useWorld.getState().act((s, p) => s.restoreCard(p, b));
    await waitFor(() => expect(drawn()).toEqual([`${a}>${b}`]));
  });

  it('a line to another board is a tag named → The Emptiness · Multiverse, and activating it goes there and selects that card', async () => {
    const multiverse = await store.createBoard(pid, 'Multiverse');
    const a = await card('Devourers', 60, 80);
    const e = await card('The Emptiness', 300, 300, multiverse);
    const m = await card('Magic users', 2000, 2000, multiverse);
    await store.setLine(pid, a, e, {});
    await store.setLine(pid, m, a, { label: 'becomes' });
    await openBoard();
    expect(await screen.findByRole('button', { name: '← becomes, from Magic users · Multiverse' })).toBeVisible();
    await userEvent.click(await screen.findByRole('button', { name: '→ The Emptiness · Multiverse' }));
    const there = await screen.findByRole('region', { name: 'Board Multiverse' });
    const target = await within(there).findByRole('button', { name: /^The Emptiness\./ });
    await waitFor(() => expect(target).toHaveAttribute('aria-pressed', 'true'));
    await waitFor(() => expect(target).toHaveFocus());
    // And the tag back, on this board, is the incoming one.
    expect(within(there).getByRole('button', { name: '← Devourers · Magic' })).toBeVisible();
  });

  it('on a phone, a tag goes to the card on the Board without opening the panel over it, and the card has focus', async () => {
    window.matchMedia = ((query: string) => ({ matches: query.includes('max-width'), media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList) as typeof window.matchMedia;
    try {
      const multiverse = await store.createBoard(pid, 'Multiverse');
      const a = await card('Devourers', 60, 80);
      const e = await card('The Emptiness', 300, 300, multiverse);
      await store.setLine(pid, a, e, {});
      openApp(worldHref(pid));
      await userEvent.click(await screen.findByRole('button', { name: 'Board' }));
      await userEvent.click(await screen.findByRole('button', { name: '→ The Emptiness · Multiverse' }));
      const there = await screen.findByRole('region', { name: 'Board Multiverse' });
      const target = await within(there).findByRole('button', { name: /^The Emptiness\./ });
      await waitFor(() => expect(target).toHaveFocus());
      expect(target).toHaveAttribute('aria-pressed', 'true');
      expect(screen.queryByRole('region', { name: 'Card' })).toBeNull();
    } finally {
      delete (window as { matchMedia?: unknown }).matchMedia;
    }
  });

  it('selecting a card dims every card that is not at the other end of one of its lines', async () => {
    const a = await card('Devourers', 60, 80);
    const out = await card('The Emptiness', 500, 80);
    const into = await card('Mages', 60, 500);
    const none = await card('Tide', 500, 500);
    await store.setLine(pid, a, out, {});
    await store.setLine(pid, into, a, {});
    await openBoard();
    const dev = await screen.findByRole('button', { name: /^Devourers\./ });
    expect(document.querySelectorAll('.dim')).toHaveLength(0);
    dev.focus();
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(item(none)).toHaveClass('dim'));
    for (const id of [a, out, into]) expect(item(id)).not.toHaveClass('dim');
    // Its lines stay; a line between others would dim.
    for (const g of document.querySelectorAll('[data-line]')) expect(g).not.toHaveClass('dim');
    // Two selected: nothing is dimmed.
    fireEvent.pointerDown(item(none).firstElementChild!, { pointerId: 3, button: 0, clientX: 600, clientY: 560, shiftKey: true, isPrimary: true });
    fireEvent.pointerUp(item(none).firstElementChild!, { pointerId: 3, button: 0, clientX: 600, clientY: 560, shiftKey: true, isPrimary: true });
    await waitFor(() => expect(document.querySelectorAll('.dim')).toHaveLength(0));
  });

  it('double-clicking a line opens its label; Enter saves “becomes”, Escape leaves it as it was', async () => {
    const a = await card('Devourers', 60, 80);
    const b = await card('The Emptiness', 500, 80);
    await store.setLine(pid, a, b, {});
    await openBoard();
    await waitFor(() => expect(drawn()).toHaveLength(1));
    // The line runs from (320, 140) to (500, 140); a point 2 px off it.
    tap(viewport(), 410, 142);
    tap(viewport(), 410, 142);
    const field = await screen.findByRole('textbox', { name: 'Label of the line' });
    await waitFor(() => expect(field).toHaveFocus());
    await userEvent.type(field, 'becomes{Enter}');
    await waitFor(async () => expect(await lines()).toEqual([{ from: a, to: b, label: 'becomes' }]));
    await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Label of the line' })).toBeNull());
    tap(viewport(), 410, 146);
    tap(viewport(), 410, 146);
    const again = await screen.findByRole('textbox', { name: 'Label of the line' });
    await waitFor(() => expect(again).toHaveFocus());
    expect(again).toHaveValue('becomes');
    await userEvent.clear(again);
    await userEvent.type(again, 'starves{Escape}');
    await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Label of the line' })).toBeNull());
    expect(await lines()).toEqual([{ from: a, to: b, label: 'becomes' }]);
    // 9 px off the line is empty board: a tap there selects nothing.
    tap(viewport(), 410, 149);
    expect(screen.queryByRole('button', { name: 'Flip' })).toBeNull();
  });

  it('Flip on a selected line turns it, and says so when a line the other way exists', async () => {
    const a = await card('Devourers', 60, 80);
    const b = await card('The Emptiness', 500, 80);
    const c = await card('Salt', 60, 500);
    const d = await card('Iron', 500, 500);
    await store.setLine(pid, a, b, {});
    await store.setLine(pid, c, d, { label: 'feeds' });
    await store.setLine(pid, d, c, { label: 'rusts' });
    await openBoard();
    await waitFor(() => expect(drawn()).toHaveLength(3));
    tap(viewport(), 410, 140);
    const tools = await screen.findByRole('group', { name: 'The line from “Devourers” to “The Emptiness”' });
    await userEvent.click(within(tools).getByRole('button', { name: 'Flip' }));
    expect(await screen.findByText('The line now runs from “The Emptiness” to “Devourers”.')).toBeVisible();
    await waitFor(async () => expect((await lines()).filter((l) => l.from === b || l.to === b)).toEqual([{ from: b, to: a, label: '' }]));
    // One of a pair: the other way is taken.
    const chip = screen.getByText('feeds');
    tap(chip, 0, 0);
    const pair = await screen.findByRole('group', { name: 'The line from “Salt” to “Iron”' });
    await userEvent.click(within(pair).getByRole('button', { name: 'Flip' }));
    expect(await screen.findByText('There is already a line from “Iron” to “Salt”.')).toBeVisible();
    // Delete on the keyboard removes the selected line.
    tap(screen.getByText('feeds'), 0, 0);
    await screen.findByRole('group', { name: 'The line from “Salt” to “Iron”' });
    viewport().focus();
    await userEvent.keyboard('{Delete}');
    expect(await screen.findByText('Removed the line from “Salt” to “Iron”.')).toBeVisible();
    await waitFor(async () => expect((await lines()).some((l) => l.from === c && l.to === d)).toBe(false));
    expect((await lines()).some((l) => l.from === d && l.to === c)).toBe(true);
  });

  it('drawing a line and Ctrl+Z removes it', async () => {
    const a = await card('Devourers', 60, 80);
    const b = await card('The Emptiness', 500, 80);
    await openBoard();
    const handle = await waitFor(() => document.querySelector<HTMLElement>(`[data-world-handle="${a}"]`)!);
    fireEvent.pointerDown(handle, { pointerId: 1, button: 0, clientX: 320, clientY: 190, isPrimary: true });
    fireEvent.pointerMove(viewport(), { pointerId: 1, clientX: 450, clientY: 160, isPrimary: true });
    fireEvent.pointerMove(viewport(), { pointerId: 1, clientX: 600, clientY: 140, isPrimary: true });
    fireEvent.pointerUp(viewport(), { pointerId: 1, clientX: 600, clientY: 140, isPrimary: true });
    expect(await screen.findByText('Linked “Devourers” to “The Emptiness”.')).toBeVisible();
    await waitFor(async () => expect(await lines()).toEqual([{ from: a, to: b, label: '' }]));
    const field = await screen.findByRole('textbox', { name: 'Label of the line' });
    await waitFor(() => expect(field).toHaveFocus());
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Label of the line' })).toBeNull());
    await waitFor(() => expect(viewport()).toHaveFocus());
    await userEvent.keyboard('{Control>}z{/Control}');
    expect(await screen.findByText('Undone.')).toBeVisible();
    await waitFor(async () => expect(await lines()).toEqual([]));
    // Released on empty board, nothing is made.
    fireEvent.pointerDown(handle, { pointerId: 2, button: 0, clientX: 320, clientY: 190, isPrimary: true });
    fireEvent.pointerMove(viewport(), { pointerId: 2, clientX: 900, clientY: 900, isPrimary: true });
    fireEvent.pointerUp(viewport(), { pointerId: 2, clientX: 900, clientY: 900, isPrimary: true });
    expect(await lines()).toEqual([]);
  });

  it('drawing again onto a card already linked keeps its label, writes nothing and adds no undo step: the label field opens with it', async () => {
    const a = await card('Devourers', 60, 80);
    const b = await card('The Emptiness', 500, 80);
    await store.setLine(pid, a, b, { label: 'feeds' });
    await openBoard();
    const before = await store.worldFiles(pid);
    const handle = await waitFor(() => document.querySelector<HTMLElement>(`[data-world-handle="${a}"]`)!);
    fireEvent.pointerDown(handle, { pointerId: 1, button: 0, clientX: 320, clientY: 190, isPrimary: true });
    fireEvent.pointerMove(viewport(), { pointerId: 1, clientX: 450, clientY: 160, isPrimary: true });
    fireEvent.pointerMove(viewport(), { pointerId: 1, clientX: 600, clientY: 140, isPrimary: true });
    fireEvent.pointerUp(viewport(), { pointerId: 1, clientX: 600, clientY: 140, isPrimary: true });
    const field = await screen.findByRole('textbox', { name: 'Label of the line' });
    expect(field).toHaveValue('feeds');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Label of the line' })).toBeNull());
    expect(await lines()).toEqual([{ from: a, to: b, label: 'feeds' }]);
    expect(await store.worldFiles(pid)).toEqual(before);
    await waitFor(() => expect(viewport()).toHaveFocus());
    await userEvent.keyboard('{Control>}z{/Control}');
    expect(await screen.findByText('Nothing to undo.')).toBeVisible();
  });


  it('a label half typed is saved when its field goes because the line left the board', async () => {
    const a = await card('Devourers', 60, 80);
    const b = await card('The Emptiness', 500, 80);
    const multiverse = await store.createBoard(pid, 'Multiverse');
    await store.setLine(pid, a, b, {});
    await openBoard();
    await waitFor(() => expect(drawn()).toHaveLength(1));
    tap(viewport(), 410, 142);
    tap(viewport(), 410, 142);
    const field = await screen.findByRole('textbox', { name: 'Label of the line' });
    await waitFor(() => expect(field).toHaveFocus());
    await userEvent.type(field, 'fee');
    // Another device moves The Emptiness to another board: the line becomes a tag, the field goes.
    await useWorld.getState().act((s, p) => s.placeCards(p, [{ id: b, boardId: multiverse }]));
    await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Label of the line' })).toBeNull());
    await waitFor(async () => expect(await lines()).toEqual([{ from: a, to: b, label: 'fee' }]));
  });

});

describe('how a line runs', () => {
  const path = (key: string, cls = 'world-line-hit') => document.querySelector(`[data-line="${key}"] .${cls}`)?.getAttribute('d');
  const head = (key: string) => document.querySelector(`[data-line="${key}"] .world-line-head`)?.getAttribute('points');

  it('cards level with each other: one straight line between their facing sides, the head pointing into the left side', async () => {
    const a = await card('Devourers', 60, 80);
    const b = await card('The Emptiness', 500, 80);
    await store.setLine(pid, a, b, {});
    await openBoard();
    await waitFor(() => expect(path(`${a}>${b}`)).toBe('M320 140 L500 140'));
    expect(path(`${a}>${b}`, 'world-line')).toBe('M320 140 L495 140');
    expect(head(`${a}>${b}`)).toBe('500,140 490,145 490,135');
  });

  it('placed diagonally: an elbow with a rounded corner, the head pointing down into the top, the label on the longest segment', async () => {
    const a = await card('Devourers', 60, 80);
    const b = await card('The Emptiness', 500, 400);
    await store.setLine(pid, a, b, { label: 'feeds' });
    await openBoard();
    await waitFor(() => expect(path(`${a}>${b}`)).toBe('M320 140 L620 140 Q630 140 630 150 L630 400'));
    expect(path(`${a}>${b}`, 'world-line')).toBe('M320 140 L620 140 Q630 140 630 150 L630 395');
    expect(head(`${a}>${b}`)).toBe('630,400 625,390 635,390');
    // Along 310, then down 260: the label at the middle of the first.
    expect(document.querySelector<HTMLElement>(`[data-line-at="${a}>${b}"]`)!.style.transform).toBe('translate(475px, 140px)');
  });

  it('the head points up into a bottom side, and left into a right side', async () => {
    const a = await card('Devourers', 60, 400);
    const b = await card('The Emptiness', 500, 80);
    const c = await card('Salt', 1100, 800);
    const d = await card('Iron', 1100, 400);
    await store.setLine(pid, a, b, {});
    await store.setLine(pid, c, d, {});
    await store.setLine(pid, d, a, {});
    await openBoard();
    await waitFor(() => expect(drawn()).toHaveLength(3));
    // Both lines use Devourers' right side, so they are spread along it, 8 either side of its middle (460).
    expect(path(`${a}>${b}`)).toBe('M320 452 L620 452 Q630 452 630 442 L630 200');
    expect(head(`${a}>${b}`)).toBe('630,200 635,210 625,210');
    // Iron to Devourers, level: straight, into Devourers' right side.
    expect(path(`${d}>${a}`)).toBe('M1100 468 L320 468');
    expect(head(`${d}>${a}`)).toBe('320,468 330,463 330,473');
  });

  it('a click near any segment of an elbow, or on its corner, takes the line; the empty corner of the L does not', async () => {
    const a = await card('Devourers', 60, 80);
    const b = await card('The Emptiness', 500, 400);
    await store.setLine(pid, a, b, {});
    await openBoard();
    await waitFor(() => expect(drawn()).toHaveLength(1));
    const tools = () => screen.queryByRole('group', { name: 'The line from “Devourers” to “The Emptiness”' });
    for (const [x, y] of [
      [475, 145],
      [634, 300],
      [627, 143],
    ] as const) {
      tap(viewport(), x, y);
      await waitFor(() => expect(tools()).not.toBeNull());
      tap(viewport(), 900, 900);
      await waitFor(() => expect(tools()).toBeNull());
    }
    for (const [x, y] of [
      [560, 250],
      [330, 390],
    ] as const) {
      tap(viewport(), x, y);
      expect(tools()).toBeNull();
    }
  });

  it('three lines out of one side of a card leave it at their own points, 16 apart, in the order that keeps them from crossing', async () => {
    const a = await card('Devourers', 60, 400);
    const b = await card('The Emptiness', 500, 60);
    const c = await card('Salt', 500, 400);
    const d = await card('Iron', 500, 800);
    await store.setLine(pid, a, d, {});
    await store.setLine(pid, a, c, {});
    await store.setLine(pid, a, b, {});
    await openBoard();
    await waitFor(() => expect(drawn()).toHaveLength(3));
    expect(path(`${a}>${b}`)).toBe('M320 444 L620 444 Q630 444 630 434 L630 180');
    expect(path(`${a}>${c}`)).toBe('M320 460 L500 460');
    expect(path(`${a}>${d}`)).toBe('M320 476 L620 476 Q630 476 630 486 L630 800');
  });

  it('while a card is dragged, its line’s label keeps clear of the label of a line that is not moving', async () => {
    const a = await card('Devourers', 60, 400);
    const b = await card('The Emptiness', 900, 400);
    const c = await card('Salt', 480, 80);
    const d = await card('Iron', 480, 700);
    await store.setLine(pid, a, b, { label: 'feeds' });
    await store.setLine(pid, c, d, { label: 'rusts' });
    await openBoard();
    await waitFor(() => expect(drawn()).toHaveLength(2));
    const at = (key: string) => {
      const m = /translate\(([-\d.]+)px, ([-\d.]+)px\)/.exec(document.querySelector<HTMLElement>(`[data-line-at="${key}"]`)!.style.transform)!;
      return { x: Number(m[1]), y: Number(m[2]) };
    };
    // Both chips are 54 by 24 ("feeds" and "rusts", five letters each): apart when 54 across or 24 down.
    const apart = () => {
      const [p, q] = [at(`${a}>${b}`), at(`${c}>${d}`)];
      return Math.abs(p.x - q.x) >= 54 || Math.abs(p.y - q.y) >= 24;
    };
    expect(apart()).toBe(true);
    fireEvent.pointerDown(item(b), { pointerId: 1, button: 0, clientX: 1000, clientY: 420, isPrimary: true });
    fireEvent.pointerMove(viewport(), { pointerId: 1, clientX: 1010, clientY: 420, isPrimary: true });
    fireEvent.pointerMove(viewport(), { pointerId: 1, clientX: 1020, clientY: 420, isPrimary: true });
    await waitFor(() => expect(document.querySelector(`[data-line="${a}>${b}"] .world-line-hit`)?.getAttribute('d')).toBe('M320 460 L920 460'));
    expect(apart()).toBe(true);
    // Not snapped back to the middle of its line either.
    expect(at(`${a}>${b}`).x).not.toBe(620);
    fireEvent.pointerUp(viewport(), { pointerId: 1, clientX: 1020, clientY: 420, isPrimary: true });
    // The move is written before the test ends: its undo step would otherwise arrive after the page is gone.
    await waitFor(async () => expect(buildWorld(await store.worldFiles(pid)).cards.get(b)?.x).not.toBe(900));
    await new Promise((r) => setTimeout(r, 0));
  });
});
