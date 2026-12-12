// A note page is a "sketchpad" on screen (owner, sideworld-menu second task): its binder row carries a
// sketchpad icon and the words "Sketchpad" for screen readers, its title has a colour of its own (never
// the only sign: the icon is the other), and Add sketchpad carries the same icon. Stored files are as before.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { addScene, findEditor, freshStore, openApp } from './testing';
import { bookHref } from './router';
import { flushPendingSave } from './autosave';
import type { ProjectStore } from '../store/projectStore';

let store: ProjectStore;
let pid: string;

beforeEach(async () => {
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
});
afterEach(async () => {
  cleanup();
  await flushPendingSave();
});

const binder = () => within(screen.getByRole('navigation', { name: 'Binder' }));
async function openBook(hash = bookHref(pid)) {
  openApp(hash);
  await screen.findByRole('navigation', { name: 'Binder' });
}

describe('sketchpads in the binder', () => {
  it('Add sketchpad carries the sketchpad icon and makes “Untitled sketchpad”, stored as a note page', async () => {
    await openBook();
    const add = await binder().findByRole('button', { name: 'Add sketchpad' });
    expect(add.querySelector('svg[data-icon="sketchpad"][aria-hidden="true"]')).not.toBeNull();
    await userEvent.setup().click(add);
    const link = await binder().findByRole('link', { name: 'Sketchpad Untitled sketchpad' });
    await waitFor(() => expect(link).toHaveAttribute('aria-current', 'page'));
    const id = ((await store.loadManifest(pid)).binder.at(-1) as { id: string }).id;
    expect((await store.readScene(pid, id)).meta).toMatchObject({ page: 'note', title: 'Untitled sketchpad' });
    await findEditor('Sketchpad text');
  });

  it('a sketchpad row has the sketchpad icon, the words “Sketchpad” for screen readers and the row class; a scene row has neither', async () => {
    await addScene(store, pid, null, 'Low water', 'The river dropped.');
    const pad = (await store.createScene(pid, null, 'Plot ideas', 'note')).id;
    await openBook(bookHref(pid, pad));
    const link = await binder().findByRole('link', { name: 'Sketchpad Plot ideas' });
    expect(link.querySelector('svg[data-icon="sketchpad"][aria-hidden="true"]')).not.toBeNull();
    expect(within(link).getByText('Sketchpad')).toHaveClass('sr-only');
    expect(link.closest('.binder-row')).toHaveClass('sketchpad-row');
    const scene = binder().getByRole('link', { name: 'Low water' });
    expect(scene.closest('.binder-row')).not.toHaveClass('sketchpad-row');
    expect(scene.querySelector('svg[data-icon="sketchpad"]')).toBeNull();
  });

  it('an old page still titled “Untitled note” shows its stored title', async () => {
    await store.createScene(pid, null, 'Untitled note', 'note');
    await openBook();
    expect(await binder().findByRole('link', { name: 'Sketchpad Untitled note' })).toBeVisible();
  });
});

describe('the sketchpad colour', () => {
  const css = readFileSync(resolve(process.cwd(), 'src/app/app.css'), 'utf8');
  const darkStart = css.indexOf('@media (prefers-color-scheme: dark)');
  const blocks = {
    light: css.slice(0, darkStart),
    dark: css.slice(darkStart, css.indexOf('\n}\n', darkStart)),
    'dark (chosen)': css.slice(css.indexOf(":root[data-theme='dark'] {")),
  };
  /** A colour as the theme's block has it: its own value, or a `var(--other)` (here or in :root) read in the same block. */
  const token = (block: string, name: string): string => {
    const own = new RegExp(`--${name}:\\s*(#[0-9a-f]{6}|var\\(--([\\w-]+)\\))`, 'i').exec(block) ?? new RegExp(`--${name}:\\s*var\\(--([\\w-]+)\\)`, 'i').exec(blocks.light);
    if (!own) throw new Error(`--${name} is missing`);
    const ref = own[2] ?? (own[1]!.startsWith('#') ? undefined : own[1]);
    return ref ? token(block, ref) : own[1]!;
  };
  const lum = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  const contrast = (a: string, b: string) => {
    const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
    return (hi! + 0.05) / (lo! + 0.05);
  };

  it('the row, its hover and the current row use the sketchpad colour', () => {
    expect(css).toMatch(/\.sketchpad-row[^{]*\{[^}]*color:\s*var\(--sketchpad-fg\)/);
    expect(css).toMatch(/\.sketchpad-row:has\(> a\[aria-current='page'\]\)[^{]*\{[^}]*color:\s*var\(--sketchpad-fg\)/);
  });

  for (const [theme, block] of Object.entries(blocks)) {
    it(`is readable on the binder, a hovered row and the current row in the ${theme} theme, and is not the accent`, () => {
      const fg = token(block, 'sketchpad-fg');
      for (const bg of ['surface-sunk', 'hover', 'accent-soft']) expect(contrast(fg, token(block, bg)), bg).toBeGreaterThanOrEqual(4.5);
      for (const other of ['accent', 'accent-strong', 'danger', 'warn-fg', 'fg-row']) expect(fg).not.toBe(token(block, other));
    });
  }
});
