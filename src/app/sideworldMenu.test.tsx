// The Sideworld row menu (Rename…, Pin open, Move to trash), the pinned panels, and the entry
// editor's Move to trash beside Add a note (brief: sideworld-menu).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { flushPendingSave } from './autosave';
import { addScene, findEditor, freshStore, openApp, typeAtEnd } from './testing';
import { bookHref } from './router';
import { PIN_LIMIT_MESSAGE, resetPinsForTests } from './pins';
import { useFocus } from '../focus/useFocus';
import { DEFAULT_FOCUS, setFocusPrefs, usePrefs } from '../goals/prefs';
import type { ProjectStore } from '../store/projectStore';

let store: ProjectStore;
let pid: string;
let mara: string;
let keep: string;
let scene: string;

beforeEach(async () => {
  resetPinsForTests();
  usePrefs.getState().reread();
  setFocusPrefs({ ...DEFAULT_FOCUS, fullScreen: false });
  useFocus.setState({ on: false });
  window.scrollBy = vi.fn() as unknown as typeof window.scrollBy;
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
  scene = await addScene(store, pid, null, 'Low water', 'The river dropped.');
  const m = await store.createBibleEntry(pid, 'character', 'Mara');
  await store.writeBibleEntry(pid, { ...m, aliases: ['Mar', 'The ferrywoman'] }, 'She keeps the **lamp**.');
  mara = m.id;
  keep = (await store.createBibleEntry(pid, 'place', 'The Keep')).id;
});

afterEach(async () => {
  cleanup();
  await useFocus.getState().leave();
  await flushPendingSave();
  delete (window as { matchMedia?: unknown }).matchMedia;
  vi.restoreAllMocks();
});

const binder = () => within(screen.getByRole('navigation', { name: 'Binder' }));
const menuOf = (title: string) => within(binder().getByRole('group', { name: `Actions for ${title}` }));
async function openBook(hash = bookHref(pid, scene)) {
  openApp(hash);
  await screen.findByRole('navigation', { name: 'Binder' });
  await binder().findByRole('link', { name: /^Mara/ });
}
async function openMenu(user: ReturnType<typeof userEvent.setup>, title: string) {
  await user.click(binder().getByRole('button', { name: `Actions for ${title}` }));
  return menuOf(title);
}
const items = (menu: ReturnType<typeof menuOf>) => menu.getAllByRole('button').map((b) => b.textContent);
const panel = (title: string) => screen.findByRole('dialog', { name: `Pinned: ${title}` });

describe('the Sideworld row menu', () => {
  it('offers Add a note…, Rename…, Pin open and Move to trash, in that order; See its notes only with notes', async () => {
    await store.addNoteEvent(pid, {
      id: 'n1',
      kind: 'note',
      note: 'n1',
      source: 'writer',
      at: '2026-12-06T11:00:00Z',
      target: { kind: 'entry', id: keep },
      on: '',
      text: 'Taller?',
    });
    await openBook();
    const user = userEvent.setup();
    expect(items(await openMenu(user, 'Mara'))).toEqual(['Add a note…', 'Rename…', 'Pin open', 'Move to trash']);
    await user.keyboard('{Escape}');
    await binder().findByRole('link', { name: 'The Keep, 1 note' });
    expect(items(await openMenu(user, 'The Keep'))).toEqual(['Add a note…', 'See its notes', 'Rename…', 'Pin open', 'Move to trash']);
    // The arrow keys still step through it; Escape closes it and focus goes back to ⋯.
    await user.keyboard('{End}');
    expect(menuOf('The Keep').getByRole('button', { name: 'Move to trash' })).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(menuOf('The Keep').getByRole('button', { name: 'Add a note…' })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(binder().getByRole('button', { name: 'Actions for The Keep' })).toHaveFocus();
  });
});

describe('Rename… from the menu', () => {
  it('renames the open entry: its title field, the list and the store follow; focus returns to ⋯', async () => {
    await openBook(bookHref(pid, { bibleId: mara }));
    expect(await screen.findByLabelText('Title')).toHaveValue('Mara');
    const user = userEvent.setup();
    await user.click((await openMenu(user, 'Mara')).getByRole('button', { name: 'Rename…' }));
    const field = binder().getByRole('textbox', { name: 'Entry title' });
    expect(field).toHaveFocus();
    expect(field).toHaveValue('Mara');
    await user.clear(field);
    await user.type(field, 'Mara Venn{Enter}');
    await waitFor(() => expect(screen.getByLabelText('Title')).toHaveValue('Mara Venn'));
    expect(await binder().findByRole('link', { name: 'Mara Venn' })).toBeVisible();
    await waitFor(async () => expect((await store.readBibleEntry(pid, mara)).meta.title).toBe('Mara Venn'));
    // The text was not touched.
    expect((await store.readBibleEntry(pid, mara)).body).toBe('She keeps the **lamp**.');
    await waitFor(() => expect(binder().getByRole('button', { name: 'Actions for Mara Venn' })).toHaveFocus());
  });

  it('renames an entry that is not open, keeping its text and other names', async () => {
    await openBook();
    const user = userEvent.setup();
    await user.click((await openMenu(user, 'Mara')).getByRole('button', { name: 'Rename…' }));
    const field = binder().getByRole('textbox', { name: 'Entry title' });
    await user.clear(field);
    await user.type(field, '  Old Mara  {Enter}');
    expect(await binder().findByRole('link', { name: 'Old Mara' })).toBeVisible();
    const saved = await store.readBibleEntry(pid, mara);
    expect(saved.meta.title).toBe('Old Mara');
    expect(saved.meta.aliases).toEqual(['Mar', 'The ferrywoman']);
    expect(saved.body).toBe('She keeps the **lamp**.');
    expect(location.hash).toBe(bookHref(pid, scene));
    await waitFor(() => expect(binder().getByRole('button', { name: 'Actions for Old Mara' })).toHaveFocus());
  });

  it('Escape and an empty title change nothing', async () => {
    await openBook();
    const user = userEvent.setup();
    await user.click((await openMenu(user, 'Mara')).getByRole('button', { name: 'Rename…' }));
    await user.type(binder().getByRole('textbox', { name: 'Entry title' }), 'xx{Escape}');
    expect(binder().getByRole('link', { name: 'Mara' })).toBeVisible();
    await waitFor(() => expect(binder().getByRole('button', { name: 'Actions for Mara' })).toHaveFocus());
    await user.click((await openMenu(user, 'Mara')).getByRole('button', { name: 'Rename…' }));
    await user.clear(binder().getByRole('textbox', { name: 'Entry title' }));
    await user.keyboard('{Enter}');
    expect(binder().getByRole('link', { name: 'Mara' })).toBeVisible();
    await act(() => flushPendingSave());
    expect((await store.readBibleEntry(pid, mara)).meta.title).toBe('Mara');
  });
});

describe('Move to trash from the menu', () => {
  it('for the open entry: asks, trashes, announces and leaves the entry, as the editor’s button does', async () => {
    await openBook(bookHref(pid, { bibleId: mara }));
    await screen.findByLabelText('Title');
    const user = userEvent.setup();
    await user.click((await openMenu(user, 'Mara')).getByRole('button', { name: 'Move to trash' }));
    const dialog = await screen.findByRole('dialog', { name: 'Move “Mara” to the trash?' });
    await user.click(within(dialog).getByRole('button', { name: 'Move to trash' }));
    await waitFor(() => expect(location.hash).toBe(bookHref(pid)));
    await waitFor(() => expect(document.body).toHaveTextContent('Moved “Mara” to the trash.'));
    expect((await store.bibleIndex(pid)).map((e) => e.id)).toEqual([keep]);
    const trashed = (await store.listFiles(pid)).filter((f) => f.path.startsWith('trash/'));
    expect(trashed.some((f) => f.text.includes('She keeps the **lamp**.'))).toBe(true);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Add to story bible' })).toHaveFocus());
  });

  it('for an entry that is not open: the open scene stays open', async () => {
    await openBook();
    await findEditor();
    const user = userEvent.setup();
    await user.click((await openMenu(user, 'The Keep')).getByRole('button', { name: 'Move to trash' }));
    await user.click(within(await screen.findByRole('dialog', { name: 'Move “The Keep” to the trash?' })).getByRole('button', { name: 'Move to trash' }));
    await waitFor(() => expect(binder().queryByRole('link', { name: 'The Keep' })).toBeNull());
    await waitFor(() => expect(document.body).toHaveTextContent('Moved “The Keep” to the trash.'));
    expect(location.hash).toBe(bookHref(pid, scene));
    expect((await findEditor()).box).toHaveTextContent('The river dropped.');
    expect((await store.bibleIndex(pid)).map((e) => e.id)).toEqual([mara]);
  });

  it('Cancel keeps the entry and returns focus to its ⋯ button', async () => {
    await openBook();
    const user = userEvent.setup();
    await user.click((await openMenu(user, 'The Keep')).getByRole('button', { name: 'Move to trash' }));
    await user.click(await screen.findByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(binder().getByRole('button', { name: 'Actions for The Keep' })).toHaveFocus());
    expect(await store.bibleIndex(pid)).toHaveLength(2);
  });
});

describe('Pin open', () => {
  it('pins an entry in a panel that is not modal; the menu then reads Unpin; Unpin closes it', async () => {
    await openBook();
    const user = userEvent.setup();
    await user.click((await openMenu(user, 'Mara')).getByRole('button', { name: 'Pin open' }));
    const pinned = await panel('Mara');
    expect(pinned).not.toHaveAttribute('aria-modal');
    expect(within(pinned).getByRole('heading', { name: 'Mara' })).toBeVisible();
    expect(pinned).toHaveTextContent('Character');
    expect(pinned).toHaveTextContent('Also called: Mar, The ferrywoman');
    expect(await within(pinned).findByText('lamp')).toContainHTML('<strong>lamp</strong>');
    await waitFor(() => expect(binder().getByRole('button', { name: 'Actions for Mara' })).toHaveFocus());
    await openMenu(user, 'Mara');
    await waitFor(() => expect(items(menuOf('Mara'))).toContain('Unpin'));
    await user.click(menuOf('Mara').getByRole('button', { name: 'Unpin' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Pinned: Mara' })).toBeNull());
    await openMenu(user, 'Mara');
    await waitFor(() => expect(items(menuOf('Mara'))).toContain('Pin open'));
  });

  it('shows the entry’s lists, struck and underlined text', async () => {
    await store.writeBibleEntry(pid, (await store.readBibleEntry(pid, mara)).meta, '<!-- list -->\n\n- the **lamp**\n\n    1. its ~~oil~~\n\n- the <u>key</u>');
    await openBook();
    const user = userEvent.setup();
    await user.click((await openMenu(user, 'Mara')).getByRole('button', { name: 'Pin open' }));
    const pinned = await panel('Mara');
    const list = (await within(pinned).findAllByRole('list', {}, { timeout: 5000 }))[0]!;
    expect(list.tagName).toBe('UL');
    expect(within(list).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['the lampits oil', 'its oil', 'the key']);
    expect(within(list).getByRole('list').tagName).toBe('OL');
    expect(within(list).getByText('oil').closest('s')).not.toBeNull();
    expect(within(list).getByText('key').closest('u')).not.toBeNull();
    expect(pinned).not.toHaveTextContent('<!--');
  });

  it('the text behind takes typing while a panel is open', async () => {
    await openBook();
    const user = userEvent.setup();
    await user.click((await openMenu(user, 'Mara')).getByRole('button', { name: 'Pin open' }));
    await panel('Mara');
    const { box, editor } = await findEditor();
    await user.click(box);
    typeAtEnd(editor, ' Then it rose.');
    await user.keyboard('!');
    expect(box).toHaveTextContent('Then it rose.!');
    await act(() => flushPendingSave());
    expect((await store.readScene(pid, scene)).body).toContain('Then it rose.');
  });

  it('refuses a fourth pin with the exact message', async () => {
    await store.createBibleEntry(pid, 'note', 'Tides');
    await store.createBibleEntry(pid, 'research', 'Lamps');
    await openBook();
    const user = userEvent.setup();
    for (const title of ['Mara', 'The Keep', 'Tides']) {
      await user.click((await openMenu(user, title)).getByRole('button', { name: 'Pin open' }));
      await panel(title);
    }
    await user.click((await openMenu(user, 'Lamps')).getByRole('button', { name: 'Pin open' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(PIN_LIMIT_MESSAGE);
    expect(PIN_LIMIT_MESSAGE).toBe('Three entries can be pinned at once. Unpin one first.');
    expect(screen.queryByRole('dialog', { name: 'Pinned: Lamps' })).toBeNull();
    expect(screen.getAllByRole('dialog')).toHaveLength(3);
  });

  it('follows a rename and an edit of the text without re-pinning; Open goes to the entry and the pin stays', async () => {
    await openBook();
    const user = userEvent.setup();
    await user.click((await openMenu(user, 'Mara')).getByRole('button', { name: 'Pin open' }));
    await user.click(within(await panel('Mara')).getByRole('button', { name: 'Open' }));
    await waitFor(() => expect(location.hash).toBe(bookHref(pid, { bibleId: mara })));
    const title = await screen.findByLabelText('Title');
    await user.clear(title);
    await user.type(title, 'Mara Venn');
    const { editor } = await findEditor('Entry text');
    typeAtEnd(editor, ' And the key.');
    await act(() => flushPendingSave());
    const pinned = await panel('Mara Venn');
    await waitFor(() => expect(pinned).toHaveTextContent('And the key.'));
    expect(within(pinned).getByRole('heading', { name: 'Mara Venn' })).toBeVisible();
  });

  it('trashing a pinned entry unpins it', async () => {
    await openBook();
    const user = userEvent.setup();
    await user.click((await openMenu(user, 'Mara')).getByRole('button', { name: 'Pin open' }));
    await panel('Mara');
    await user.click((await openMenu(user, 'Mara')).getByRole('button', { name: 'Move to trash' }));
    await user.click(within(await screen.findByRole('dialog', { name: 'Move “Mara” to the trash?' })).getByRole('button', { name: 'Move to trash' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Pinned: Mara' })).toBeNull());
    expect(JSON.parse(localStorage.getItem(`inkcomplete.pins.${pid}`) ?? '[]')).toEqual([]);
  });

  it('is remembered for the book on this device, after the app is opened again', async () => {
    await openBook();
    const user = userEvent.setup();
    await user.click((await openMenu(user, 'Mara')).getByRole('button', { name: 'Pin open' }));
    await panel('Mara');
    expect(JSON.parse(localStorage.getItem(`inkcomplete.pins.${pid}`)!)).toEqual([expect.objectContaining({ id: mara })]);
    cleanup();
    resetPinsForTests();
    await openBook();
    expect(await panel('Mara')).toBeVisible();
  });

  it('never throws when the storage cannot be read or written', async () => {
    localStorage.setItem(`inkcomplete.pins.${pid}`, '{not json');
    await openBook();
    const user = userEvent.setup();
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied');
    });
    await user.click((await openMenu(user, 'Mara')).getByRole('button', { name: 'Pin open' }));
    expect(await panel('Mara')).toBeVisible();
  });

  it('Move: the arrow keys move the panel 16 px a press, and it never leaves the window', async () => {
    Object.assign(window, { innerWidth: 1200, innerHeight: 800 });
    await openBook();
    const user = userEvent.setup();
    await user.click((await openMenu(user, 'Mara')).getByRole('button', { name: 'Pin open' }));
    const pinned = await panel('Mara');
    const move = within(pinned).getByRole('button', { name: 'Move the pinned entry Mara' });
    move.focus();
    expect(await screen.findByText('Use the arrow keys to move.')).toBeInTheDocument();
    const start = { left: parseFloat(pinned.style.left), top: parseFloat(pinned.style.top) };
    await user.keyboard('{ArrowLeft}{ArrowDown}');
    expect(parseFloat(pinned.style.left)).toBe(start.left - 16);
    expect(parseFloat(pinned.style.top)).toBe(start.top + 16);
    for (let i = 0; i < 100; i++) fireEvent.keyDown(move, { key: 'ArrowRight' });
    expect(parseFloat(pinned.style.left) + 340).toBeLessThanOrEqual(1200);
    for (let i = 0; i < 100; i++) fireEvent.keyDown(move, { key: 'ArrowUp' });
    expect(parseFloat(pinned.style.top)).toBe(0);
    // A smaller window pulls it back in.
    act(() => {
      Object.assign(window, { innerWidth: 900, innerHeight: 600 });
      window.dispatchEvent(new Event('resize'));
    });
    expect(parseFloat(pinned.style.left) + 340).toBeLessThanOrEqual(900);
    expect(JSON.parse(localStorage.getItem(`inkcomplete.pins.${pid}`)!)[0].x).toBe(parseFloat(pinned.style.left));
  });

  it('Escape inside a panel sends focus to the text; Unpin returns focus to where it was', async () => {
    await openBook();
    const user = userEvent.setup();
    await user.click((await openMenu(user, 'Mara')).getByRole('button', { name: 'Pin open' }));
    const pinned = await panel('Mara');
    within(pinned).getByRole('button', { name: 'Open' }).focus();
    await user.keyboard('{Escape}');
    const { box } = await findEditor();
    await waitFor(() => expect(box).toHaveFocus());
    expect(screen.getByRole('dialog', { name: 'Pinned: Mara' })).toBeVisible();
    const actions = binder().getByRole('button', { name: 'Actions for The Keep' });
    actions.focus();
    await user.click(within(pinned).getByRole('button', { name: 'Unpin' }));
    await waitFor(() => expect(actions).toHaveFocus());
  });

  it('is shown in the Write view only, and not in focus mode', async () => {
    await openBook();
    const user = userEvent.setup();
    await user.click((await openMenu(user, 'Mara')).getByRole('button', { name: 'Pin open' }));
    await panel('Mara');
    act(() => {
      location.hash = bookHref(pid, { view: 'corkboard' });
    });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Pinned: Mara' })).toBeNull());
    act(() => {
      location.hash = bookHref(pid, scene);
    });
    await panel('Mara');
    await findEditor();
    await user.click(screen.getByRole('button', { name: 'Focus' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Pinned: Mara' })).toBeNull());
    await user.click(screen.getByRole('button', { name: 'Leave focus mode' }));
    expect(await panel('Mara')).toBeVisible();
  });

  it('is not offered, nor shown, on a screen narrower than 760 px: a pinned panel goes when the window narrows', async () => {
    let narrow = false;
    const listeners = new Set<() => void>();
    window.matchMedia = ((query: string) =>
      ({
        get matches() {
          return narrow;
        },
        media: query,
        addEventListener: (_: string, fn: () => void) => listeners.add(fn),
        removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
      }) as unknown as MediaQueryList) as typeof window.matchMedia;
    await openBook();
    const user = userEvent.setup();
    await user.click((await openMenu(user, 'Mara')).getByRole('button', { name: 'Pin open' }));
    expect(await panel('Mara')).toBeVisible();
    act(() => {
      narrow = true;
      listeners.forEach((fn) => fn());
    });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Pinned: Mara' })).toBeNull());
    expect(items(await openMenu(user, 'Mara'))).toEqual(['Add a note…', 'Rename…', 'Move to trash']);
    // Still pinned: it comes back when the window is wide again.
    await user.keyboard('{Escape}');
    act(() => {
      narrow = false;
      listeners.forEach((fn) => fn());
    });
    expect(await panel('Mara')).toBeVisible();
  });

  it('remembers a size the writer gives it, not the shrink of a smaller window', async () => {
    Object.assign(window, { innerWidth: 1200, innerHeight: 800 });
    const size = { w: 340, h: 360 };
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('pin-panel') ? size.w : 0;
    });
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('pin-panel') ? size.h : 0;
    });
    const observers: (() => void)[] = [];
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(private fn: () => void) {}
        observe() {
          observers.push(() => this.fn());
          this.fn(); // as a browser does: once when observing starts
        }
        disconnect() {}
        unobserve() {}
      },
    );
    const resized = () => act(() => observers.forEach((fn) => fn()));
    const saved = () => JSON.parse(localStorage.getItem(`inkcomplete.pins.${pid}`)!)[0];
    try {
      await openBook();
      const user = userEvent.setup();
      await user.click((await openMenu(user, 'Mara')).getByRole('button', { name: 'Pin open' }));
      const pinned = await panel('Mara');
      // The window narrows and the panel shrinks with it: no size is kept.
      size.w = 300;
      act(() => {
        Object.assign(window, { innerWidth: 316, innerHeight: 800 });
        window.dispatchEvent(new Event('resize'));
      });
      resized();
      expect(saved().w).toBeUndefined();
      expect(pinned.style.width).toBe('');
      // The writer drags the corner: that size is kept.
      size.w = 300;
      fireEvent.pointerDown(pinned, { button: 0, pointerId: 7 });
      size.w = 420;
      size.h = 300;
      resized();
      fireEvent.pointerUp(window, { pointerId: 7 });
      await waitFor(() => expect(saved()).toMatchObject({ w: 420, h: 300 }));
      expect(pinned.style.width).toBe('420px');
      // A narrower window then shrinks it again, but the kept size stays for when it widens.
      size.w = 300;
      act(() => {
        Object.assign(window, { innerWidth: 316, innerHeight: 800 });
        window.dispatchEvent(new Event('resize'));
      });
      resized();
      expect(saved()).toMatchObject({ w: 420, h: 300 });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('the entry editor’s Move to trash', () => {
  it('sits right after Add a note, in the quiet warning style', async () => {
    await openBook(bookHref(pid, { bibleId: mara }));
    const add = await screen.findByRole('button', { name: /^Add a note/ });
    const trash = screen.getByRole('button', { name: 'Move to trash' });
    expect(trash).toHaveClass('btn-warn-quiet');
    expect(add.compareDocumentPosition(trash) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(trash.closest('.entry-notes-bar')).toBe(add.closest('.entry-notes-bar'));
    expect(document.querySelector('.bible-actions')).toBeNull();
  });
});
