// Pinned Sideworld entries (brief: sideworld-menu): which entries float in panels over the Write
// view, and each panel's place and size. Per book, on this device only (localStorage
// `inkcomplete.pins.<projectId>`): never written to the book, never synced, never sent anywhere.
// Reading and writing never throw: storage that refuses leaves the pins in memory for this tab.
import { useMemo } from 'react';
import { create } from 'zustand';

/** One pinned entry: its panel's top-left corner in the window, and its size once the writer resized it. */
export interface Pin {
  id: string;
  x: number;
  y: number;
  w?: number;
  h?: number;
}

export const MAX_PINS = 3;
export const PIN_LIMIT_MESSAGE = 'Three entries can be pinned at once. Unpin one first.';
/** A new panel's size, and its smallest. */
export const PANEL_WIDTH = 340;
export const PANEL_HEIGHT = 360;
export const MIN_WIDTH = 240;
export const MIN_HEIGHT = 160;
/** A new panel opens this far from the last one, so they do not sit exactly on top of each other. */
const OFFSET = 32;
/** The step of the Move button's arrow keys. */
export const MOVE_STEP = 16;

const keyOf = (projectId: string) => `inkcomplete.pins.${projectId}`;

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function read(projectId: string): Pin[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(keyOf(projectId)) ?? '[]');
    if (!Array.isArray(raw)) return [];
    const pins: Pin[] = [];
    for (const p of raw as Record<string, unknown>[]) {
      if (!p || typeof p.id !== 'string' || !num(p.x) || !num(p.y) || pins.some((q) => q.id === p.id)) continue;
      const pin: Pin = { id: p.id, x: p.x, y: p.y };
      if (num(p.w) && num(p.h)) Object.assign(pin, { w: p.w, h: p.h });
      pins.push(pin);
      if (pins.length === MAX_PINS) break;
    }
    return pins;
  } catch {
    return [];
  }
}

function write(projectId: string, pins: Pin[]): void {
  try {
    localStorage.setItem(keyOf(projectId), JSON.stringify(pins));
  } catch {
    // Kept in memory for this tab.
  }
}

interface PinState {
  /** Per book, once read or changed in this tab. */
  books: Record<string, Pin[]>;
  /** Bumped each time a pin is refused, with the book it was refused in. */
  refused: { projectId: string; n: number } | null;
}

const usePinStore = create<PinState>(() => ({ books: {}, refused: null }));

const current = (projectId: string): Pin[] => usePinStore.getState().books[projectId] ?? read(projectId);

function set(projectId: string, pins: Pin[]): void {
  usePinStore.setState((s) => ({ books: { ...s.books, [projectId]: pins } }));
  write(projectId, pins);
}


/** The book's pins, in the order they were pinned. */
export function usePins(projectId: string): Pin[] {
  const pins = usePinStore((s) => s.books[projectId]);
  return useMemo(() => pins ?? read(projectId), [pins, projectId]);
}

/** Whether a pin was refused in this book since the last pin or unpin (a number that changes with each refusal), or 0. */
export function usePinRefused(projectId: string): number {
  return usePinStore((s) => (s.refused?.projectId === projectId ? s.refused.n : 0));
}

export function isPinned(pins: readonly Pin[], id: string): boolean {
  return pins.some((p) => p.id === id);
}

/** Keeps a panel of size w × h wholly inside the window. */
export function clampTo(x: number, y: number, w: number, h: number): { x: number; y: number } {
  const maxX = Math.max(0, window.innerWidth - w);
  const maxY = Math.max(0, window.innerHeight - h);
  return { x: Math.round(Math.min(Math.max(0, x), maxX)), y: Math.round(Math.min(Math.max(0, y), maxY)) };
}

/** Pins an entry; false (and the refusal said) when three are pinned already. */
export function pinEntry(projectId: string, id: string): boolean {
  const pins = current(projectId);
  if (isPinned(pins, id)) return true;
  if (pins.length >= MAX_PINS) {
    usePinStore.setState((s) => ({ refused: { projectId, n: (s.refused?.n ?? 0) + 1 } }));
    return false;
  }
  const last = pins[pins.length - 1];
  const h = Math.min(PANEL_HEIGHT, Math.round(window.innerHeight * 0.6));
  const at = last
    ? clampTo(last.x - OFFSET, last.y + OFFSET, PANEL_WIDTH, h)
    : clampTo(window.innerWidth - PANEL_WIDTH - 24, 96, PANEL_WIDTH, h);
  usePinStore.setState({ refused: null });
  set(projectId, [...pins, { id, ...at }]);
  return true;
}

export function unpinEntry(projectId: string, id: string): void {
  const pins = current(projectId);
  usePinStore.setState({ refused: null });
  if (isPinned(pins, id)) set(projectId, pins.filter((p) => p.id !== id));
}

/** A panel moved or resized. */
export function placePin(projectId: string, id: string, place: Partial<Omit<Pin, 'id'>>): void {
  const pins = current(projectId);
  const at = pins.findIndex((p) => p.id === id);
  if (at < 0) return;
  const next = { ...pins[at]!, ...place };
  const old = pins[at]!;
  if (next.x === old.x && next.y === old.y && next.w === old.w && next.h === old.h) return;
  set(projectId, pins.map((p, i) => (i === at ? next : p)));
}

/** A deleted book's pins go from this device and from this tab. */
export function forgetPins(projectId: string): void {
  try {
    localStorage.removeItem(keyOf(projectId));
  } catch {
    // Nothing kept that can be removed.
  }
  const books = { ...usePinStore.getState().books };
  delete books[projectId];
  usePinStore.setState({ books });
}

/** Test-only: forget what this tab read. */
export function resetPinsForTests(): void {
  usePinStore.setState({ books: {}, refused: null }, true);
}
