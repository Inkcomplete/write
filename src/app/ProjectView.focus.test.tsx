// Step 10, T6 (preflight F1, F2, F26–F29, F31): focus mode in the book view, through the real app.
// Everything but the text is hidden (the `hidden` attribute: out of the tab order and the
// accessibility tree, its state kept); a thin bar holds the session's words, the save status when
// it needs saying, Focus settings and Leave focus mode. Typing saves exactly as outside it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { flushPendingSave } from './ProjectView';
import { addScene, findEditor, freshStore, openApp, typeAtEnd, typeText } from './testing';
import { bookHref } from './router';
import { useSaveStatus } from './autosave';
import { useFocus } from '../focus/useFocus';
import { promiseSettled } from '../goals/usePromise';
import { DEFAULT_FOCUS, FOCUS_KEY, setFocusPrefs, setWordictPrefs, usePrefs } from '../goals/prefs';
import { resetSettingsForTests, saveSettings } from '../settings/settings';
import { useSyncStatus } from '../sync/syncScheduler';
import type { ProjectStore } from '../store/projectStore';

let store: ProjectStore;
let pid: string;

beforeEach(async () => {
  localStorage.clear();
  usePrefs.getState().reread();
  // No full screen in these tests (useFocus.test.ts stubs it).
  setFocusPrefs({ ...DEFAULT_FOCUS, fullScreen: false });
  useFocus.setState({ on: false });
  window.scrollBy = vi.fn() as unknown as typeof window.scrollBy;
  await resetSettingsForTests();
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
});

afterEach(async () => {
  cleanup();
  await useFocus.getState().leave();
  localStorage.clear();
  usePrefs.getState().reread();
  vi.restoreAllMocks();
});

async function openScene(body = 'The river dropped.') {
  const id = await addScene(store, pid, null, 'Low water', body);
  openApp(bookHref(pid, id));
  return { ...(await findEditor()), id };
}

const focusButton = () => screen.getByRole('button', { name: 'Focus' });
const bar = () => within(screen.getByRole('group', { name: 'Focus mode' }));
const chord = (init: KeyboardEventInit = {}) =>
  fireEvent.keyDown(document.activeElement ?? document.body, { key: 'f', code: 'KeyF', ctrlKey: true, altKey: true, ...init });

describe('the Focus button', () => {
  it('sits in the scene’s own line, with its shortcut, and only while a scene or note page is open', async () => {
    openApp(bookHref(pid));
    await screen.findByText('Add a scene to start writing.');
    expect(screen.queryByRole('button', { name: 'Focus' })).toBeNull();
    cleanup();
    await openScene();
    const button = focusButton();
    expect(button.closest('.scene-header')).not.toBeNull();
    expect(button).toHaveAttribute('aria-keyshortcuts', 'Control+Alt+F Meta+Alt+F');
    expect(button).toHaveAttribute('title', 'Focus mode (Ctrl+Alt+F)');
    // the header gains nothing (step 6b)
    expect(within(document.querySelector<HTMLElement>('.topbar')!).queryByRole('button', { name: 'Focus' })).toBeNull();
  });

  it('is not offered for a story bible entry', async () => {
    const entry = await store.createBibleEntry(pid, 'character', 'Mara');
    openApp(bookHref(pid, { bibleId: entry.id }));
    await screen.findByRole('textbox', { name: 'Entry text' });
    expect(screen.queryByRole('button', { name: 'Focus' })).toBeNull();
  });
});

describe('focus mode', () => {
  it('hides everything but the text, keeps it all, and gives the text the focus; Leave focus mode brings it back', async () => {
    const user = userEvent.setup();
    const { box } = await openScene();
    const binder = screen.getByRole('navigation', { name: 'Binder' });
    const inspector = screen.getByRole('complementary', { name: 'Inspector' });
    const header = document.querySelector<HTMLElement>('.topbar')!;
    const line = box.closest('article')!.querySelector('.scene-header')!;
    await user.click(focusButton());
    expect(useFocus.getState().on).toBe(true);
    for (const el of [binder, inspector, header, line, document.querySelector('.panel-toggles')!]) expect(el).toHaveAttribute('hidden');
    expect(screen.queryByRole('link', { name: /All books/ })).toBeNull();
    expect(screen.queryByRole('navigation', { name: 'Binder' })).toBeNull();
    expect(box).toBeVisible();
    expect(box).toHaveFocus();
    expect(screen.getByText('Focus mode. Press Escape to leave.')).toBeInTheDocument();
    await user.click(bar().getByRole('button', { name: 'Leave focus mode' }));
    expect(useFocus.getState().on).toBe(false);
    expect(screen.getByRole('navigation', { name: 'Binder' })).toBe(binder);
    expect(screen.getByRole('complementary', { name: 'Inspector' })).toBe(inspector);
    expect(binder).not.toHaveAttribute('hidden');
    expect(screen.queryByRole('group', { name: 'Focus mode' })).toBeNull();
    expect(box).toHaveFocus();
    expect(screen.getByText('Left focus mode.')).toBeInTheDocument();
  });

  it('Ctrl+Alt+F (or Cmd+Option+F) enters and leaves; Ctrl+Shift+F is still Find and replace', async () => {
    const { box } = await openScene();
    act(() => box.focus());
    chord();
    expect(useFocus.getState().on).toBe(true);
    chord({ ctrlKey: false, metaKey: true, key: 'ƒ' });
    expect(useFocus.getState().on).toBe(false);
    chord({ shiftKey: true, altKey: false, key: 'F' });
    await waitFor(() => expect(location.hash).toContain('/find'));
    expect(useFocus.getState().on).toBe(false);
  });

  it('the shortcut does nothing under an open dialog, or with no scene open', async () => {
    const { box } = await openScene();
    const dialog = document.createElement('div');
    dialog.setAttribute('aria-modal', 'true');
    document.body.append(dialog);
    act(() => box.focus());
    chord();
    expect(useFocus.getState().on).toBe(false);
    dialog.remove();
    cleanup();
    openApp(bookHref(pid));
    await screen.findByText('Choose a scene from the binder.');
    chord();
    expect(useFocus.getState().on).toBe(false);
  });

  it('Escape leaves, but not when something else takes it first (a dialog, Focus settings, a composition)', async () => {
    const user = userEvent.setup();
    const { box } = await openScene();
    await user.click(focusButton());
    // composing a character: the Escape is the input method's
    fireEvent.keyDown(box, { key: 'Escape', keyCode: 27, isComposing: true });
    expect(useFocus.getState().on).toBe(true);
    // a dialog open over the page
    const dialog = document.createElement('div');
    dialog.setAttribute('aria-modal', 'true');
    document.body.append(dialog);
    fireEvent.keyDown(box, { key: 'Escape', keyCode: 27 });
    expect(useFocus.getState().on).toBe(true);
    dialog.remove();
    // Focus settings: the first Escape closes it and returns to its button
    const settings = bar().getByRole('button', { name: 'Focus settings' });
    await user.click(settings);
    const pop = screen.getByRole('dialog', { name: 'Focus settings' });
    expect(within(pop).getByRole('heading', { name: 'Focus settings' })).toBeVisible();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Focus settings' })).toBeNull();
    expect(settings).toHaveFocus();
    expect(useFocus.getState().on).toBe(true);
    // then Escape leaves, and the text has the focus again
    await user.keyboard('{Escape}');
    expect(useFocus.getState().on).toBe(false);
    expect(box).toHaveFocus();
    // Escape in the text itself (ProseMirror marks every Escape there as handled) leaves too
    await user.click(focusButton());
    expect(box).toHaveFocus();
    expect(fireEvent.keyDown(box, { key: 'Escape', keyCode: 27 })).toBe(false);
    expect(useFocus.getState().on).toBe(false);
  });

  it('Focus settings holds the three boxes, kept on this device', async () => {
    const user = userEvent.setup();
    await openScene();
    await user.click(focusButton());
    await user.click(bar().getByRole('button', { name: 'Focus settings' }));
    const pop = within(screen.getByRole('dialog', { name: 'Focus settings' }));
    const fade = pop.getByRole('checkbox', { name: 'Fade all paragraphs but the one you are in' });
    expect(pop.getByRole('checkbox', { name: 'Use the full screen' })).not.toBeChecked();
    expect(pop.getByRole('checkbox', { name: 'Keep the line you are typing in the middle of the screen' })).toBeChecked();
    expect(fade).not.toBeChecked();
    await user.click(fade);
    expect(JSON.parse(localStorage.getItem(FOCUS_KEY)!)).toMatchObject({ fade: true });
    expect(usePrefs.getState().focus.fade).toBe(true);
  });

  it('the bar shows this session’s words while this device counts, and the save status only when it needs saying', async () => {
    const user = userEvent.setup();
    const { editor } = await openScene();
    await user.click(focusButton());
    typeAtEnd(editor, ' Then rose.');
    await waitFor(() => expect(bar().getByText('2 words this session')).toBeInTheDocument());
    expect(bar().queryByText(/Saved/)).toBeNull();
    act(() => useSyncStatus.setState({ state: 'offline', waiting: 2, provider: 'gdrive', clashes: [] }));
    expect(bar().getByText('Offline · 2 changes waiting')).toBeInTheDocument();
    act(() => setWordictPrefs({ count: false }));
    expect(bar().queryByText(/this session/)).toBeNull();
  });

  it('typing in focus mode saves through the same path, and the save-failure banner stays in view', async () => {
    const user = userEvent.setup();
    const { editor, id } = await openScene();
    await user.click(focusButton());
    const write = vi.spyOn(store, 'writeScene');
    typeAtEnd(editor, ' Then rose.');
    await act(() => flushPendingSave());
    expect(write).toHaveBeenCalledTimes(1);
    expect((await store.readScene(pid, id)).body).toBe('The river dropped. Then rose.');
    act(() => useSaveStatus.setState({ failed: true }));
    expect(screen.getByRole('alert')).toHaveTextContent('Could not save your last changes on this device.');
    expect(screen.getByRole('alert')).toBeVisible();
    act(() => useSaveStatus.setState({ failed: false }));
  });

  it('opening another scene leaves; a post-it’s link (a query) does not; leaving the book leaves', async () => {
    const user = userEvent.setup();
    const { id } = await openScene();
    const other = await addScene(store, pid, null, 'High water', 'Rain.');
    await user.click(focusButton());
    // The route change itself is waited for (not a sleep): the app has heard it, and its effects have run.
    const heard = new Promise((r) => window.addEventListener('hashchange', r, { once: true }));
    act(() => {
      location.hash = `${bookHref(pid, id)}?note=aaaaaaaaaaa1`;
    });
    await act(async () => void (await heard));
    expect(location.hash).toContain('?note=aaaaaaaaaaa1');
    expect(useFocus.getState().on).toBe(true);
    act(() => {
      location.hash = bookHref(pid, other);
    });
    await waitFor(() => expect(useFocus.getState().on).toBe(false));
    await findEditor();
    await user.click(focusButton());
    act(() => {
      location.hash = '#/';
    });
    await waitFor(() => expect(useFocus.getState().on).toBe(false));
  });

  it('the look is kept: the text carries the same look in and out of focus mode', async () => {
    await saveSettings({ look: { font: 'eb-garamond', size: 22, leading: 'double', measure: 'wide' } });
    const user = userEvent.setup();
    const { box } = await openScene();
    const look = () => [box.getAttribute('style'), box.getAttribute('data-spacing'), box.closest('.scene')!.getAttribute('style')];
    const before = look();
    expect(before[0]).toContain('--write-size');
    await user.click(focusButton());
    expect(look()).toEqual(before);
  });

  it('fading needs its box: in focus mode with it ticked, one paragraph stays bright', async () => {
    setFocusPrefs({ ...DEFAULT_FOCUS, fullScreen: false, fade: true });
    const user = userEvent.setup();
    const { box } = await openScene('One.\n\nTwo.\n\nThree.');
    expect(box).not.toHaveClass('focus-fade');
    await user.click(focusButton());
    expect(box).toHaveClass('focus-fade');
    expect(box.querySelectorAll('.is-current')).toHaveLength(1);
  });
});

describe('focus mode in a screenplay', () => {
  it('works on the script: the Focus button in its line, Escape leaves, then Escape and Tab leave the script as before', async () => {
    const user = userEvent.setup();
    const book = (await store.createProject('Harbour Lights', 'screenplay')).id;
    const id = await addScene(store, book, null, 'Dock', 'INT. DOCK - NIGHT\n\nRain on the boards.\n');
    openApp(bookHref(book, id));
    const { box } = await findEditor();
    await user.click(focusButton());
    expect(screen.queryByRole('navigation', { name: 'Binder' })).toBeNull();
    expect(box).toHaveFocus();
    expect(box).toHaveClass('script');
    // Escape is focus mode's: it leaves it, and does not arm the script's way out
    fireEvent.keyDown(box, { key: 'Escape', keyCode: 27 });
    expect(useFocus.getState().on).toBe(false);
    expect(fireEvent.keyDown(box, { key: 'Tab' })).toBe(false);
    // out of focus mode, Escape then Tab leaves the script (step 5)
    fireEvent.keyDown(box, { key: 'Escape', keyCode: 27 });
    expect(fireEvent.keyDown(box, { key: 'Tab' })).toBe(true);
  });
});

describe('the notes’ shortcuts in focus mode (final review Minor 6)', () => {
  it('Ctrl+Alt+M leaves focus mode, so the box for the new note is seen and not opened in a hidden margin', async () => {
    const user = userEvent.setup();
    const { box } = await openScene();
    await user.click(focusButton());
    expect(useFocus.getState().on).toBe(true);
    act(() => void fireEvent.keyDown(box, { key: 'm', code: 'KeyM', ctrlKey: true, altKey: true }));
    expect(useFocus.getState().on).toBe(false);
    const note = await screen.findByRole('textbox', { name: 'Note on the whole scene' });
    expect(note).toBeVisible();
    expect(note.closest('[hidden]')).toBeNull();
  });

  it('with AltGr (which types a letter) nothing happens, and focus mode stays', async () => {
    const user = userEvent.setup();
    const { box } = await openScene();
    await user.click(focusButton());
    const altGr = new KeyboardEvent('keydown', { key: 'µ', code: 'KeyM', ctrlKey: true, altKey: true, bubbles: true, cancelable: true });
    Object.defineProperty(altGr, 'getModifierState', { value: (k: string) => k === 'AltGraph' });
    act(() => void box.dispatchEvent(altGr));
    expect(useFocus.getState().on).toBe(true);
    expect(screen.queryByRole('textbox', { name: 'Note on the whole scene' })).toBeNull();
  });
});

const chipIn = (where: HTMLElement) => where.querySelector<HTMLButtonElement>('.promise-chip-button');

describe('the promise in the scene’s line and in the focus bar (T7)', () => {

  it('sits before Focus in the scene’s line; in focus mode it is in the bar’s slot, the line’s copy hidden with the line', async () => {
    const user = userEvent.setup();
    await openScene();
    const line = document.querySelector<HTMLElement>('.scene-header')!;
    const make = await within(line).findByRole('button', { name: 'Make a promise' });
    expect(make.closest('.writing-tools')!.lastElementChild).toBe(focusButton());
    await user.click(focusButton());
    const slot = document.querySelector<HTMLElement>('.focus-bar-promise[data-slot="promise"]')!;
    expect(within(slot).getByRole('button', { name: 'Make a promise' })).toBeVisible();
    expect(screen.getAllByRole('button', { name: 'Make a promise' })).toHaveLength(1);
    // Only one chip exists (and ticks) in focus mode: the hidden line holds none.
    expect(document.querySelectorAll('.promise-chip')).toHaveLength(1);
    expect(chipIn(line)).toBeNull();
    await user.click(bar().getByRole('button', { name: 'Leave focus mode' }));
    expect(document.querySelectorAll('.promise-chip')).toHaveLength(1);
    expect(chipIn(document.querySelector<HTMLElement>('.scene-header')!)).not.toBeNull();
  });

  it('a note page has no chip, in its line or in the focus bar: typing there does not run the clock', async () => {
    const user = userEvent.setup();
    const scene = await addScene(store, pid, null, 'Low water', 'The river dropped.');
    const note = await addScene(store, pid, null, 'Ideas', 'Scraps.', { page: 'note' });
    openApp(bookHref(pid, note));
    await findEditor('Note page text');
    // The scene's own line is there, with Focus, and the store is loaded (the link in the left column shows it).
    expect(focusButton()).toBeVisible();
    await screen.findByRole('link', { name: 'Wordict progress' });
    await act(() => promiseSettled());
    expect(document.querySelector('.promise-chip')).toBeNull();
    await user.click(focusButton());
    expect(document.querySelector('.focus-bar-promise')!.childElementCount).toBe(0);
    await user.click(bar().getByRole('button', { name: 'Leave focus mode' }));
    // A scene of the book, in the same book: the chip is there as ever.
    await user.click(screen.getByRole('link', { name: /Low water/ }));
    await waitFor(() => expect(chipIn(document.querySelector<HTMLElement>('.scene-header')!)).toHaveTextContent('Make a promise'));
    expect(scene).toBeTruthy();
  });

  it('with counting off there is nothing in the line or the bar', async () => {
    setWordictPrefs({ count: false });
    const user = userEvent.setup();
    await openScene();
    expect(screen.queryByRole('button', { name: 'Make a promise' })).toBeNull();
    await user.click(focusButton());
    expect(document.querySelector('.focus-bar-promise')!.childElementCount).toBe(0);
  });

  it('in focus mode Escape closes the dialog, then the popover, and only then leaves; a promise made gives the text the focus', async () => {
    const user = userEvent.setup();
    const { box } = await openScene();
    await user.click(focusButton());
    const slot = document.querySelector<HTMLElement>('.focus-bar-promise')!;
    await user.click(within(slot).getByRole('button', { name: 'Make a promise' }));
    expect(screen.getByRole('dialog', { name: 'A promise' })).toBeVisible();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'A promise' })).toBeNull();
    expect(useFocus.getState().on).toBe(true);
    expect(chipIn(slot)).toHaveFocus();
    await user.keyboard('{Enter}');
    await user.type(screen.getByLabelText('Time'), '25');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(chipIn(slot)).toHaveTextContent('Promise: Paused at 0:25:00. It runs when you type.'));
    // The dialog closes once the promise is written: the focus comes back then.
    await waitFor(() => expect(box).toHaveFocus());
    expect(useFocus.getState().on).toBe(true);
    // The popover: its Escape closes it and gives the chip the focus; focus mode stays.
    await user.click(chipIn(slot)!);
    expect(screen.getByRole('dialog', { name: 'You promised 25 minutes today.' })).toBeVisible();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'You promised 25 minutes today.' })).toBeNull();
    expect(chipIn(slot)).toHaveFocus();
    expect(useFocus.getState().on).toBe(true);
    // Stopping early: Escape closes it; the promise still runs; focus mode stays.
    await user.click(chipIn(slot)!);
    await user.click(screen.getByRole('button', { name: 'Stop early…' }));
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Stopping early' })).toBeNull();
    expect(useFocus.getState().on).toBe(true);
    // Then Escape leaves.
    await user.keyboard('{Escape}');
    expect(useFocus.getState().on).toBe(false);
    expect(box).toHaveFocus();
    // Out of focus mode, the line’s chip shows the same promise.
    expect(chipIn(document.querySelector<HTMLElement>('.scene-header')!)).toHaveTextContent('Promise: Paused at 0:25:00. It runs when you type.');
  });

  it('typing in the scene runs the chip’s clock', async () => {
    const user = userEvent.setup();
    const { box, editor } = await openScene();
    await user.click(await screen.findByRole('button', { name: 'Make a promise' }));
    await user.type(screen.getByLabelText('Words'), '3');
    await user.keyboard('{Enter}');
    // The promise is written before the dialog closes: wait for it.
    await waitFor(() => expect(box).toHaveFocus());
    typeAtEnd(editor, ' It rose again.');
    const chip = chipIn(document.querySelector<HTMLElement>('.scene-header')!)!;
    // Kept at that edit; while the writer is still typing the chip shows the overtime (T4's rule).
    await waitFor(() => expect(document.querySelector('.scene-header .promise-chip [role="status"]')).toHaveTextContent('Promise kept. You may now procrastinate with a clear conscience.'));
    expect(chip.querySelector('svg')).toHaveAttribute('data-icon', 'kept');
  });
});

describe('after Promise the caret is where typing will go (T8)', () => {
  const promiseWords = async (user: ReturnType<typeof userEvent.setup>, n: string) => {
    await user.click(await screen.findByRole('button', { name: 'Make a promise' }));
    await user.type(screen.getByLabelText('Words'), n);
    await user.keyboard('{Enter}');
  };

  it('a scene never clicked into: the caret goes to the end of the text, and what is typed lands there', async () => {
    const user = userEvent.setup();
    const { box, editor } = await openScene('The river dropped.\n\nThe boats sat in the mud.');
    await promiseWords(user, '30');
    await waitFor(() => expect(box).toHaveFocus());
    expect(editor.state.selection.empty).toBe(true);
    expect(editor.state.selection.to).toBe(editor.state.doc.content.size - 1);
    typeText(editor, ' Then rain.');
    expect(editor.getText()).toMatch(/The boats sat in the mud\. Then rain\.$/);
  });

  it('a scene the writer was typing in: the caret stays where they left it', async () => {
    const user = userEvent.setup();
    const { box, editor } = await openScene('The river dropped.\n\nThe boats sat in the mud.');
    act(() => {
      editor.commands.focus();
      editor.commands.setTextSelection(4);
    });
    await promiseWords(user, '30');
    await waitFor(() => expect(box).toHaveFocus());
    expect(editor.state.selection.from).toBe(4);
    typeText(editor, ' old');
    expect(editor.getText()).toMatch(/^The old river dropped\./);
  });

  it('Focus in a scene never clicked into puts the caret at the end too', async () => {
    const user = userEvent.setup();
    const { box, editor } = await openScene('The river dropped.');
    await user.click(focusButton());
    expect(box).toHaveFocus();
    expect(editor.state.selection.to).toBe(editor.state.doc.content.size - 1);
  });
});

describe('the promise in a screenplay', () => {
  it('the script’s line has the same chip, and typing in the script runs it', async () => {
    const user = userEvent.setup();
    const book = (await store.createProject('Harbour Lights', 'screenplay')).id;
    const id = await addScene(store, book, null, 'Dock', 'INT. DOCK - NIGHT\n\nRain on the boards.\n');
    openApp(bookHref(book, id));
    const { editor } = await findEditor();
    const line = document.querySelector<HTMLElement>('.scene-header')!;
    await user.click(await within(line).findByRole('button', { name: 'Make a promise' }));
    await user.type(screen.getByLabelText('Words'), '2');
    await user.keyboard('{Enter}');
    const chip = chipIn(line)!;
    expect(chip).toHaveTextContent('Promise: 2 words to go');
    act(() => {
      editor.commands.setTextSelection(editor.state.doc.content.size - 1);
      editor.commands.insertContent(' Then thunder.');
    });
    await waitFor(() => expect(chip.querySelector('svg')).toHaveAttribute('data-icon', 'kept'));
  });
});
