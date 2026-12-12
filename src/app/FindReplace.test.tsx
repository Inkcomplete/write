// Step 8, T7 (preflight F9, F15, F43–F46, G11, G12, section H): the Find and replace page.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { addScene, findEditor, freshStore, openApp } from './testing';
import { flushPendingSave } from './autosave';
import { bookHref, findHref } from './router';
import { useProject } from './useProject';
import { forgetFindSearches, replaceLines, undoLines } from './FindReplace';
import { makeAnchor } from '../notes/anchor';
import { serializeSceneFile } from '../project/sceneFile';
import type { ProjectStore } from '../store/projectStore';

const requestSync = vi.hoisted(() => vi.fn());
vi.mock('../sync/syncScheduler', async (importOriginal) => ({ ...(await importOriginal<typeof import('../sync/syncScheduler')>()), requestSync }));
const replaceSpy = vi.hoisted(() => ({
  next: null as null | ((real: (...a: never[]) => unknown) => (...a: never[]) => unknown),
  nextFind: null as null | ((real: (...a: never[]) => unknown) => (...a: never[]) => unknown),
}));
vi.mock('./replaceInBook', async (importOriginal) => {
  const real = await importOriginal<typeof import('./replaceInBook')>();
  return {
    ...real,
    findInOpenBook: (...args: Parameters<typeof real.findInOpenBook>) => {
      const wrap = replaceSpy.nextFind;
      replaceSpy.nextFind = null;
      return wrap ? (wrap(real.findInOpenBook as never) as typeof real.findInOpenBook)(...args) : real.findInOpenBook(...args);
    },
    replaceInOpenBook: (...args: Parameters<typeof real.replaceInOpenBook>) => {
      const wrap = replaceSpy.next;
      replaceSpy.next = null;
      return wrap ? (wrap(real.replaceInOpenBook as never) as typeof real.replaceInOpenBook)(...args) : real.replaceInOpenBook(...args);
    },
  };
});

const rowRenders = vi.hoisted(() => ({ n: 0 }));
vi.mock('./router', async (importOriginal) => {
  const real = await importOriginal<typeof import('./router')>();
  // Each found item's row calls findAtHref when it renders: a count of row renders.
  return { ...real, findAtHref: (...args: Parameters<typeof real.findAtHref>) => (rowRenders.n++, real.findAtHref(...args)) };
});

let store: ProjectStore;
let pid: string;
let low: string;
let high: string;
let page: string;

beforeEach(async () => {
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
  const chapter = await store.createFolder(pid, null, 'One', 'chapter');
  low = await addScene(store, pid, chapter, 'Low water', 'Mara waited. Then Mara slept.');
  high = await addScene(store, pid, chapter, 'High tide', 'The tide rose for *Mara*.');
  page = (await store.createScene(pid, chapter, 'Research', 'note', 'Mara is a sailor.')).id;
  const entry = await store.createBibleEntry(pid, 'character', 'Mara');
  await store.writeBibleEntry(pid, entry, 'A sailor named Mara.');
  requestSync.mockReset();
  replaceSpy.next = null;
  replaceSpy.nextFind = null;
  forgetFindSearches();
});

afterEach(async () => {
  cleanup();
  await flushPendingSave();
  vi.restoreAllMocks();
});

const region = () => within(screen.getByRole('region', { name: 'Find and replace' }));
const body = async (id: string) => (await store.readScene(pid, id)).body;

async function openFind(itemId?: string) {
  const user = userEvent.setup();
  openApp(findHref(pid, itemId));
  await screen.findByRole('region', { name: 'Find and replace' });
  return user;
}
async function find(user: ReturnType<typeof userEvent.setup>, text: string, replacement?: string) {
  await user.clear(region().getByRole('textbox', { name: 'Find' }));
  await user.type(region().getByRole('textbox', { name: 'Find' }), text);
  if (replacement !== undefined) {
    await user.clear(region().getByRole('textbox', { name: 'Replace with' }));
    if (replacement) await user.type(region().getByRole('textbox', { name: 'Replace with' }), replacement);
  }
  await user.click(region().getByRole('button', { name: 'Find' }));
  return region().findByText(/^(Nothing found\.|\d+ match(es)? in \d+ scenes?\.)$/);
}

describe('the Find and replace page', () => {
  it('is in the left column of a novel, says the dry line before a search, and Find waits for text', async () => {
    await openFind();
    expect(screen.getByRole('heading', { level: 1, name: 'Find and replace' })).toBeVisible();
    const link = within(screen.getByRole('navigation', { name: /binder/i })).getByRole('link', { name: 'Find and replace' });
    expect(link).toHaveAttribute('href', findHref(pid));
    expect(link).toHaveAttribute('aria-current', 'page');
    expect(region().getByText('Find the word you used forty times.')).toBeVisible();
    expect(region().getByRole('button', { name: 'Find' })).toBeDisabled();
    for (const name of ['Match case', 'Whole words only', 'Sketchpads too', 'Sideworld (story bible) too'])
      expect(region().getByRole('checkbox', { name })).not.toBeChecked();
    expect(region().queryByRole('radio', { name: 'This scene' })).toBeNull();
  });

  it('lists the matches by scene with the match marked, and only in scenes unless the boxes say so', async () => {
    const user = await openFind();
    expect(await find(user, 'mara')).toHaveTextContent('3 matches in 2 scenes.');
    const lists = region().getAllByRole('listitem').filter((li) => li.querySelector('mark'));
    expect(lists.map((li) => li.querySelector('mark')!.textContent)).toEqual(['Mara', 'Mara', 'Mara']);
    expect(region().getByRole('heading', { name: /Low water/ })).toBeVisible();
    expect(region().getByRole('link', { name: 'Open Low water' })).toHaveAttribute('href', `#/p/${pid}/s/${low}?find=0%3A0%3A4`);
    expect(region().queryByText('Find the word you used forty times.')).toBeNull();

    await user.click(region().getByRole('checkbox', { name: 'Sketchpads too' }));
    await user.click(region().getByRole('checkbox', { name: 'Sideworld (story bible) too' }));
    await user.click(region().getByRole('button', { name: 'Find' }));
    expect(await region().findByText('5 matches in 4 scenes.')).toBeVisible();
    await user.click(region().getByRole('checkbox', { name: 'Whole words only' }));
    await user.type(region().getByRole('textbox', { name: 'Find' }), 'x');
    await user.click(region().getByRole('button', { name: 'Find' }));
    expect(await region().findByText('Nothing found.')).toBeVisible();
  });

  it('Replace all asks with the counts and the notes on changed words, replaces, and can be undone', async () => {
    await store.addNoteEvent(pid, {
      v: 1,
      id: 'n0000000001',
      kind: 'note',
      at: new Date().toISOString(),
      device: 'd',
      note: 'n0000000001',
      target: { kind: 'scene', id: low, anchor: makeAnchor('Mara waited. Then Mara slept.', 0, 4) },
      on: 'Low water',
      text: 'Which Mara?',
      colour: 'yellow',
    } as never);
    const user = await openFind();
    await find(user, 'mara', 'Nell');
    await user.click(region().getByRole('button', { name: 'Replace all…' }));
    const ask = within(await screen.findByRole('dialog', { name: 'Replace all?' }));
    expect(
      ask.getByText(
        'Replace 3 matches of “mara” with “Nell” in 2 scenes? Each scene’s text is kept as a version first, and you can undo the whole replace afterwards.',
      ),
    ).toBeVisible();
    expect(ask.getByText('1 note is on words this changes. It stays in the book and says the words have changed.')).toBeVisible();
    await user.click(ask.getByRole('button', { name: 'Replace all' }));
    expect(await region().findByText('Replaced 3 matches in 2 scenes.')).toBeVisible();
    expect(await body(low)).toBe('Nell waited. Then Nell slept.');
    expect(await body(high)).toBe('The tide rose for *Nell*.');
    expect(await body(page)).toBe('Mara is a sailor.');
    // Found again: nothing is left to replace.
    expect(await region().findByText('Nothing found.')).toBeVisible();
    const earlier = within(region().getByRole('region', { name: 'Earlier replaces on this device' }));
    expect(await earlier.findByText(/^Today .* · “mara” → “Nell” · 2 scenes$/)).toBeVisible();
    expect(earlier.getByRole('button', { name: /^Undo this replace of “mara” with “Nell”, today / })).toBeEnabled();

    await user.click(region().getByRole('button', { name: 'Undo this replace' }));
    expect(await region().findByText('Put back 2 scenes.')).toBeVisible();
    expect(await body(low)).toBe('Mara waited. Then Mara slept.');
    expect(await body(high)).toBe('The tide rose for *Mara*.');
    expect(await region().findByText('3 matches in 2 scenes.')).toBeVisible();
    await waitFor(() => expect(earlier.queryByRole('button', { name: /^Undo this replace/ })).toBeNull());
    expect(earlier.getByText(/· put back$/)).toBeVisible();
  });

  it('Replace all counts and replaces only the scenes without an unsettled conflict, and says how many it leaves (I2)', async () => {
    const meta = (await store.readScene(pid, high)).meta;
    await store.recordConflict(pid, `manuscript/${high}.md`, serializeSceneFile(meta, 'Theirs, Mara.'), 'r9');
    const user = await openFind();
    await find(user, 'mara', 'Nell');
    await user.click(region().getByRole('button', { name: 'Replace all…' }));
    const ask = within(await screen.findByRole('dialog', { name: 'Replace all?' }));
    expect(
      ask.getByText(
        'Replace 2 matches of “mara” with “Nell” in 1 scene? Each scene’s text is kept as a version first, and you can undo the whole replace afterwards.',
      ),
    ).toBeVisible();
    expect(ask.getByText('1 scene with an unsettled conflict will be left alone.')).toBeVisible();
    await user.click(ask.getByRole('button', { name: 'Replace all' }));
    expect(await region().findByText('Replaced 2 matches in 1 scene.')).toBeVisible();
    expect(region().queryByText(/unsettled conflict were? left alone/)).toBeNull();
    expect(await body(low)).toBe('Nell waited. Then Nell slept.');
    expect(await body(high)).toBe('The tide rose for *Mara*.');
  });

  it('typing in Replace with or Find re-renders no found row (M1)', async () => {
    const user = await openFind();
    await find(user, 'mara');
    const before = rowRenders.n;
    expect(before).toBeGreaterThan(0);
    await user.type(region().getByRole('textbox', { name: 'Replace with' }), 'Nell');
    expect(rowRenders.n).toBe(before);
    // The first key in Find makes the rows wait for a new Find (one render each); the next keys render nothing.
    await user.type(region().getByRole('textbox', { name: 'Find' }), 'x');
    const stale = rowRenders.n;
    await user.type(region().getByRole('textbox', { name: 'Find' }), 'yz');
    expect(rowRenders.n).toBe(stale);
  });

  it('a find that fails says so (M3)', async () => {
    const user = await openFind();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    replaceSpy.nextFind = () => async () => {
      throw new Error('database out of reach');
    };
    await user.type(region().getByRole('textbox', { name: 'Find' }), 'mara');
    await user.click(region().getByRole('button', { name: 'Find' }));
    expect(await region().findByText('Could not search the book. Try again.')).toBeVisible();
  });

  it('keeps the search for the session: back on the page after Open, the list is there again (M8)', async () => {
    const user = await openFind(high);
    await user.click(region().getByRole('radio', { name: 'This scene' }));
    await find(user, 'mara', 'Nell');
    await user.click(region().getByRole('checkbox', { name: 'Match case' }));
    cleanup();
    await openFind(high);
    await waitFor(() => expect(region().getByRole('textbox', { name: 'Find' })).toHaveValue('mara'));
    expect(region().getByRole('textbox', { name: 'Replace with' })).toHaveValue('Nell');
    expect(region().getByRole('checkbox', { name: 'Match case' })).toBeChecked();
    expect(region().getByRole('radio', { name: 'This scene' })).toBeChecked();
    // Found again with the settings of the last Find; the changed box asks for a new Find.
    expect(await region().findByText('1 match in 1 scene.')).toBeVisible();
    expect(region().getByText('Press Find again to replace with these settings.')).toBeVisible();
    // Another book starts empty.
    cleanup();
    const other = (await store.createProject('Another', 'novel')).id;
    openApp(findHref(other));
    await screen.findByRole('region', { name: 'Find and replace' });
    expect(region().getByRole('textbox', { name: 'Find' })).toHaveValue('');
  });

  it('Replace all? starts on Cancel (M10); the results say they are busy while a replace runs (M9)', async () => {
    const user = await openFind();
    await find(user, 'mara', 'Nell');
    await user.click(region().getByRole('button', { name: 'Replace all…' }));
    const ask = within(await screen.findByRole('dialog', { name: 'Replace all?' }));
    await waitFor(() => expect(ask.getByRole('button', { name: 'Cancel' })).toHaveFocus());
    let release!: () => void;
    replaceSpy.next = (real) => async (...args: never[]) => {
      await new Promise<void>((r) => (release = r));
      return real(...args);
    };
    await user.click(ask.getByRole('button', { name: 'Replace all' }));
    const results = () => document.querySelector('.find-results')!;
    await waitFor(() => expect(results()).toHaveAttribute('aria-busy', 'true'));
    release();
    expect(await region().findByText('Replaced 3 matches in 2 scenes.')).toBeVisible();
    await waitFor(() => expect(results()).toHaveAttribute('aria-busy', 'false'));
  });

  it('when the scene it was opened from leaves the book, the scope boxes are offered again (M12)', async () => {
    const user = await openFind(high);
    await user.click(region().getByRole('radio', { name: 'This scene' }));
    expect(region().getByRole('checkbox', { name: 'Sketchpads too' })).toBeDisabled();
    await act(async () => {
      await store.trash(pid, high);
      await useProject.getState().refresh();
    });
    await waitFor(() => expect(region().queryByRole('radio', { name: 'This scene' })).toBeNull());
    expect(region().getByRole('checkbox', { name: 'Sketchpads too' })).toBeEnabled();
    expect(region().getByRole('checkbox', { name: 'Sideworld (story bible) too' })).toBeEnabled();
  });

  it('says “with nothing” for an empty replacement, and Cancel changes nothing', async () => {
    const user = await openFind();
    await find(user, 'Then ');
    await user.click(region().getByRole('button', { name: 'Replace all…' }));
    const ask = within(await screen.findByRole('dialog', { name: 'Replace all?' }));
    expect(ask.getByText(/^Replace 1 match of “Then ” with nothing in 1 scene\?/)).toBeVisible();
    await user.click(ask.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(region().getByRole('button', { name: 'Replace all…' })).toHaveFocus());
    expect(await body(low)).toBe('Mara waited. Then Mara slept.');
  });

  it('replaces one match, or one scene; Replace all… waits for a new Find after the search changed', async () => {
    const user = await openFind();
    await find(user, 'mara', 'Nell');
    await user.click(region().getByRole('button', { name: 'Replace match 2 in Low water' }));
    expect(await region().findByText('Replaced 1 match in 1 scene.')).toBeVisible();
    expect(await body(low)).toBe('Mara waited. Then Nell slept.');
    expect(await region().findByText('2 matches in 2 scenes.')).toBeVisible();
    await user.click(region().getByRole('button', { name: 'Replace in High tide' }));
    await waitFor(async () => expect(await body(high)).toBe('The tide rose for *Nell*.'));
    expect(await region().findByText('Replaced 1 match in 1 scene.')).toBeVisible();
    expect(await region().findByText('1 match in 1 scene.')).toBeVisible();

    await user.click(region().getByRole('checkbox', { name: 'Match case' }));
    expect(region().getByRole('button', { name: 'Replace all…' })).toBeDisabled();
    expect(region().getByRole('button', { name: 'Replace in Low water' })).toBeDisabled();
    expect(region().getByText('Press Find again to replace with these settings.')).toBeVisible();
    await user.click(region().getByRole('button', { name: 'Find' }));
    expect(await region().findByText('Nothing found.')).toBeVisible();
    await user.click(region().getByRole('checkbox', { name: 'Match case' }));
    await user.click(region().getByRole('button', { name: 'Find' }));
    expect(await region().findByText('1 match in 1 scene.')).toBeVisible();
    expect(region().getByRole('button', { name: 'Replace all…' })).toBeEnabled();
  });

  it('looks in the scene it was opened from when asked', async () => {
    const user = await openFind(high);
    const here = region().getByRole('radio', { name: 'This scene' });
    expect(region().getByRole('radio', { name: 'The whole book' })).toBeChecked();
    await user.click(here);
    expect(await find(user, 'mara')).toHaveTextContent('1 match in 1 scene.');
    expect(region().queryByRole('heading', { name: /Low water/ })).toBeNull();
  });

  it('opens the scene with the match selected', async () => {
    const user = await openFind();
    await find(user, 'mara');
    await user.click(region().getByRole('link', { name: 'Open match 2 in Low water' }));
    const { editor } = await findEditor();
    await waitFor(() => {
      const { from, to } = editor.state.selection;
      expect(editor.state.doc.textBetween(from, to)).toBe('Mara');
      expect(from).toBeGreaterThan(5);
    });
  });

  it('Ctrl+Shift+F opens the page from the book, with This scene offered', async () => {
    openApp(bookHref(pid, low));
    await findEditor();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'F', code: 'KeyF', ctrlKey: true, shiftKey: true });
    await screen.findByRole('region', { name: 'Find and replace' });
    expect(location.hash).toBe(findHref(pid, low));
    expect(region().getByRole('radio', { name: 'This scene' })).toBeVisible();
    await waitFor(() => expect(region().getByRole('textbox', { name: 'Find' })).toHaveFocus());
  });

  it('Ctrl+Shift+F goes by the letter typed, not the key’s place, and does nothing under an open dialog (M6)', async () => {
    openApp(bookHref(pid, low));
    await findEditor();
    const target = () => document.activeElement ?? document.body;
    // Dvorak: the key in QWERTY's F place types “u”.
    fireEvent.keyDown(target(), { key: 'U', code: 'KeyF', ctrlKey: true, shiftKey: true });
    expect(location.hash).toBe(bookHref(pid, low));
    const dialog = document.createElement('div');
    dialog.setAttribute('aria-modal', 'true');
    document.body.append(dialog);
    fireEvent.keyDown(target(), { key: 'F', code: 'KeyY', ctrlKey: true, shiftKey: true });
    expect(location.hash).toBe(bookHref(pid, low));
    dialog.remove();
    fireEvent.keyDown(target(), { key: 'F', code: 'KeyY', ctrlKey: true, shiftKey: true });
    await screen.findByRole('region', { name: 'Find and replace' });
  });

  it('is not offered in a screenplay', async () => {
    const script = (await store.createProject('Night Shift', 'screenplay')).id;
    openApp(findHref(script));
    await screen.findByRole('navigation', { name: /binder/i });
    await waitFor(() => expect(location.hash).toBe(bookHref(script)));
    expect(screen.queryByRole('link', { name: 'Find and replace' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Find and replace' })).toBeNull();
  });

  it('says so when another tab holds the book, and writes nothing', async () => {
    const user = await openFind();
    await find(user, 'mara', 'Nell');
    // This tab holds the book while it is open; the app layer's refusal is what the page shows.
    replaceSpy.next = () => async () => ({ status: 'another-tab' });
    await user.click(region().getByRole('button', { name: 'Replace in Low water' }));
    expect(await region().findByText('This book is open in another tab. Close it there to replace text here.')).toBeVisible();
    expect(await body(low)).toBe('Mara waited. Then Mara slept.');
  });

  it('counts a scene typed in during the replace as left alone, not as replaced (M3)', async () => {
    const user = await openFind();
    await find(user, 'mara', 'Nell');
    replaceSpy.next = (real) => async (...args: never[]) => {
      const out = (await real(...args)) as { status: 'done'; typed: string[] };
      return { ...out, typed: [low] };
    };
    await user.click(region().getByRole('button', { name: 'Replace all…' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Replace all' }));
    expect(await region().findByText('Replaced 1 match in 1 scene.')).toBeVisible();
    expect(region().getByText('1 scene was left alone because it changed meanwhile.')).toBeVisible();
  });

  it('says where it stopped when this device has no room to keep the old text first', async () => {
    const user = await openFind();
    await find(user, 'mara', 'Nell');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const keep = store.history.keep.bind(store.history);
    let calls = 0;
    vi.spyOn(store.history, 'keep').mockImplementation(async (...args) => (args[3] === 'replace' && ++calls === 2 ? null : keep(...args)));
    await user.click(region().getByRole('button', { name: 'Replace all…' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Replace all' }));
    expect(
      await region().findByText(
        'Replaced in 1 of 2 scenes. It stopped at “High tide”, because this device has no room to keep the old text first. Nothing after it was changed.',
      ),
    ).toBeVisible();
    expect(await body(high)).toBe('The tide rose for *Mara*.');
  });

  it('an undo says which scenes it left, and why', async () => {
    const user = await openFind();
    await find(user, 'mara', 'Nell');
    await user.click(region().getByRole('button', { name: 'Replace all…' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Replace all' }));
    await region().findByText('Replaced 3 matches in 2 scenes.');
    await store.writeScene(pid, (await store.readScene(pid, low)).meta, 'Nell waited. Nell ran.');
    const versions = await store.history.listVersions(pid, high);
    await act(async () => {
      await store.history.db.versions.bulkDelete(versions.filter((v) => v.reason === 'replace').map((v) => v.id));
    });
    await user.click(region().getByRole('button', { name: 'Undo this replace' }));
    expect(await region().findByText('Put back 0 scenes.')).toBeVisible();
    expect(region().getByText('1 scene was left alone because you changed it since.')).toBeVisible();
    expect(region().getByText('1 scene was left as it is, because its earlier text is no longer in History.')).toBeVisible();
  });
});

describe('the result lines', () => {
  const found = {
    scenes: [{ itemId: 'a', kind: 'scene', title: 'A', number: '1', localRev: 1, count: 2, matches: [], notesAffected: 0, conflict: false }],
    matches: 2,
    listed: 2,
    notesAffected: 0,
  } as const;
  const none = { batchId: null, scenes: 0, matches: 0, skippedChanged: 0, skippedConflict: 0, unchanged: 0, stopped: false, stopReason: null, stoppedAt: null, written: [] };
  it('a text replaced by itself says nothing was changed; a conflict is named', () => {
    expect(replaceLines({ status: 'done', result: { ...none, unchanged: 1 }, typed: [] }, [{ itemId: 'a', localRev: 1, which: 'all' }], found as never)).toEqual({
      lines: ['Nothing was changed, because the replacement is the same as the text found.'],
      undoable: false,
    });
    expect(replaceLines({ status: 'done', result: { ...none, skippedConflict: 2 }, typed: [] }, [], found as never).lines).toEqual([
      'Replaced 0 matches in 0 scenes.',
      '2 scenes with an unsettled conflict were left alone.',
    ]);
    expect(undoLines({ status: 'done', result: { restored: 0, skipped: 3, skippedChanged: 0, skippedNoVersion: 3, skippedConflict: 0, stopped: false, gone: false, restoredIds: [] }, typed: [] })).toEqual([
      'Put back 0 scenes.',
      '3 scenes were left as they are, because their earlier text is no longer in History.',
    ]);
    expect(undoLines({ status: 'another-tab' })).toEqual(['This book is open in another tab. Close it there to replace text here.']);
  });

  it('a stop says why: no room to keep the old text, or something else went wrong; one scene is singular (M4)', () => {
    const one = [{ itemId: 'a', localRev: 1, which: 'all' as const }];
    expect(replaceLines({ status: 'done', result: { ...none, stopped: true, stopReason: 'not-kept', stoppedAt: 'a' }, typed: [] }, one, found as never).lines).toEqual([
      'Replaced in 0 of 1 scene. It stopped at “A”, because this device has no room to keep the old text first. Nothing after it was changed.',
    ]);
    const two = [...one, { itemId: 'b', localRev: 1, which: 'all' as const }];
    expect(
      replaceLines({ status: 'done', result: { ...none, scenes: 1, matches: 2, written: ['a'], batchId: 'x', stopped: true, stopReason: 'failed', stoppedAt: 'b' }, typed: [] }, two, found as never),
    ).toEqual({ lines: ['Replaced in 1 of 2 scenes. Then something went wrong, so nothing after that was changed.'], undoable: true });
  });
});
