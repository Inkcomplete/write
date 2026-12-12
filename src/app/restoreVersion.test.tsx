// Step 8, Task 2 (preflight F11, F14, F16, F25), in the open book: restoring a version, Claude's
// change kept first, and nothing of History in what is sent to Claude.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { addScene, findEditor, freshStore, memoryLocks, openApp, typeAtEnd } from './testing';
import { flushPendingSave } from './autosave';
import { setBookLocks } from './bookLock';
import { restoreVersion } from './restoreVersion';
import { bookHref } from './router';
import { resetAssistantStoreForTests } from '../assistant/assistantStore';
import { resetFixMemoryForTests } from '../editor/fixPlugin';
import { resetContinueMemoryForTests } from '../editor/continuePlugin';
import { resetNotesMemoryForTests } from '../editor/notesPlugin';
import { resetKeyboardForTests } from '../editor/keyboard';
import { FakeAssistant } from '../assistant/fakeProvider';
import { setAssistant } from '../assistant/claudeProvider';
import { resetAssistantStatusForTests } from '../assistant/status';
import { resetSettingsForTests, saveSettings } from '../settings/settings';
import { resetVaultForTests, setApiKey } from '../vault/vault';
import { fakePasskeys, TEST_API_KEY as KEY, TEST_PASSPHRASE as PASS } from '../vault/testing';
import type { ProjectStore } from '../store/projectStore';
import { parseSceneFile } from '../project/sceneFile';
import { countsSettled } from '../goals/counter';
import { deviceId } from '../goals/device';
import { localDay } from '../goals/days';
import { parseStats, statsPath } from '../goals/stats';

vi.mock('../vault/params', () => ({ PBKDF2_ITERATIONS: 1000 }));

let store: ProjectStore;
let pid: string;
let sceneId: string;
let fake: FakeAssistant;

beforeEach(async () => {
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
  await addScene(store, pid, null, 'Low water', 'The river dropped.');
  sceneId = await addScene(store, pid, null, 'High tide', 'The tide rose.');
  await store.history.clearHistory(pid);
  await resetSettingsForTests();
  await resetVaultForTests({ passkeys: fakePasskeys() });
  resetAssistantStatusForTests();
  resetAssistantStoreForTests();
  resetFixMemoryForTests();
  resetContinueMemoryForTests();
  resetNotesMemoryForTests();
  resetKeyboardForTests();
  fake = new FakeAssistant();
  setAssistant(fake);
});

afterEach(async () => {
  cleanup();
  await flushPendingSave();
  setAssistant(null);
  setBookLocks(undefined);
  vi.restoreAllMocks();
});

/** The scene's versions, oldest first: reason and body. */
async function kept() {
  const list = (await store.history.listVersions(pid, sceneId)).reverse();
  return Promise.all(list.map(async (v) => ({ id: v.id, reason: v.reason, body: parseSceneFile((await store.history.readVersion(v.id))!.text).body })));
}
const body = async () => (await store.readScene(pid, sceneId)).body;

describe('restoring a version in the open book', () => {
  it('writes what is unsaved first, keeps it, shows the restored text, and Ctrl+Z cannot bring the other text back (F16)', async () => {
    openApp(bookHref(pid, sceneId));
    const first = await findEditor();
    typeAtEnd(first.editor, ' The quay flooded.');
    await act(() => flushPendingSave());
    const original = (await kept()).find((v) => v.body === 'The tide rose.')!;
    typeAtEnd(first.editor, ' Mara ran.'); // not saved yet

    let result!: string;
    await act(async () => {
      result = await restoreVersion(pid, original.id);
    });
    expect(result).toBe('restored');
    expect(await body()).toBe('The tide rose.');
    expect((await kept()).at(-1)).toMatchObject({ reason: 'restore', body: 'The tide rose. The quay flooded. Mara ran.' });

    const { box, editor } = await findEditor();
    await waitFor(() => expect(editor.getText()).toBe('The tide rose.'));
    expect(editor).not.toBe(first.editor); // loaded afresh, as after a pull
    for (let i = 0; i < 3; i++) fireEvent.keyDown(box, { key: 'z', ctrlKey: true });
    act(() => {
      editor.commands.undo();
    });
    expect(editor.getText()).toBe('The tide rose.');
    await act(() => flushPendingSave());
    expect(await body()).toBe('The tide rose.');
    // An ordinary edit for sync.
    expect((await store.syncSnapshot(pid)).files.find((f) => f.path === `manuscript/${sceneId}.md`)).toMatchObject({ dirty: true });
  });

  it('keeps the card as it is now', async () => {
    const original = (await store.history.keep(pid, `manuscript/${sceneId}.md`, '---\ntitle: Old title\nsynopsis: Old synopsis\n---\nAn older text.', 'writing', 'Old title'))!;
    expect(await restoreVersion(pid, original.id)).toBe('restored');
    const now = await store.readScene(pid, sceneId);
    expect(now.body).toBe('An older text.');
    expect(now.meta.title).toBe('High tide');
    expect(now.meta.synopsis).toBe('');
  });

  it('says so and changes nothing when the text is already that, the version is gone, or the scene is in the trash', async () => {
    const same = (await store.history.keep(pid, `manuscript/${sceneId}.md`, '---\ntitle: x\n---\nThe tide rose.', 'writing', 'x'))!;
    expect(await restoreVersion(pid, same.id)).toBe('same');
    expect(await restoreVersion(pid, 'nosuchversion')).toBe('gone');
    const older = (await store.history.keep(pid, `manuscript/${sceneId}.md`, 'Older.', 'writing', 'x'))!;
    await store.trash(pid, sceneId);
    expect(await restoreVersion(pid, older.id)).toBe('gone');
    expect(await store.history.listVersions(pid, sceneId)).toHaveLength(2);
  });

  it('is refused, like any edit, while another tab holds the book', async () => {
    const older = (await store.history.keep(pid, `manuscript/${sceneId}.md`, 'Older.', 'writing', 'x'))!;
    const locks = memoryLocks();
    setBookLocks(locks);
    locks.held.add(`inkcomplete:book:${pid}`);
    expect(await restoreVersion(pid, older.id)).toBe('another-tab');
    expect(await body()).toBe('The tide rose.');
    expect(await store.history.listVersions(pid, sceneId)).toHaveLength(1);
  });

  // T2 review M2: a keystroke in the instant of the restore. Its save writes the editor's text over
  // the restored one (nothing is lost: both are in History), so the answer is not `restored`.
  it('answers `typed` and leaves the editor alone when the writer typed while the version was written', async () => {
    const older = (await store.history.keep(pid, `manuscript/${sceneId}.md`, 'Older.', 'writing', 'x'))!;
    openApp(bookHref(pid, sceneId));
    const first = await findEditor();
    const real = store.restoreVersion.bind(store);
    vi.spyOn(store, 'restoreVersion').mockImplementation(async (...args) => {
      const done = await real(...args);
      typeAtEnd(first.editor, ' More.');
      return done;
    });
    let result!: string;
    await act(async () => {
      result = await restoreVersion(pid, older.id);
    });
    expect(result).toBe('typed');
    expect((await findEditor()).editor).toBe(first.editor);
    await act(() => flushPendingSave());
    expect(await body()).toBe('The tide rose. More.');
    expect((await kept()).map((v) => v.body)).toEqual(expect.arrayContaining(['Older.', 'The tide rose.']));
  });

  it('reads the restored text before it checks for typing: a keystroke during that read leaves the editor alone too', async () => {
    const older = (await store.history.keep(pid, `manuscript/${sceneId}.md`, 'Older.', 'writing', 'x'))!;
    openApp(bookHref(pid, sceneId));
    const first = await findEditor();
    const realRestore = store.restoreVersion.bind(store);
    const realRead = store.readScene.bind(store);
    let written = false;
    vi.spyOn(store, 'restoreVersion').mockImplementation(async (...args) => {
      const done = await realRestore(...args);
      written = true;
      return done;
    });
    vi.spyOn(store, 'readScene').mockImplementation(async (...args) => {
      const got = await realRead(...args);
      // The last read of the scene after the write is the one for the editor.
      if (written && args[1] === sceneId && got.body === 'Older.') typeAtEnd(first.editor, '!');
      return got;
    });
    let result!: string;
    await act(async () => {
      result = await restoreVersion(pid, older.id);
    });
    expect(result).toBe('typed');
    expect((await findEditor()).editor).toBe(first.editor);
    await act(() => flushPendingSave());
    expect(await body()).toContain('The tide rose.');
    expect(first.editor.getText()).toBe(await body());
  });

  it('changes nothing while the scene’s last changes could not be saved', async () => {
    const older = (await store.history.keep(pid, `manuscript/${sceneId}.md`, 'Older.', 'writing', 'x'))!;
    openApp(bookHref(pid, sceneId));
    const { editor } = await findEditor();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const write = vi.spyOn(store, 'writeScene').mockRejectedValue(new Error('disk'));
    typeAtEnd(editor, ' More.');
    let result!: string;
    await act(async () => {
      result = await restoreVersion(pid, older.id);
    });
    expect(result).toBe('unsaved');
    expect(await body()).toBe('The tide rose.');
    write.mockRestore();
    await act(() => flushPendingSave());
    expect(await body()).toBe('The tide rose. More.');
  });
});

describe('Claude’s change in the open book (F11)', () => {
  it('an accepted continuation keeps the text as the writer left it, typing not yet saved included', async () => {
    await setApiKey(KEY, PASS);
    await saveSettings({ assistant: { fix: 'off', notes: 'off' } });
    // A version a minute ago: the ten minutes of the writing rule are not over.
    await store.history.keep(pid, `manuscript/${sceneId}.md`, 'An earlier text.', 'writing', 'High tide', new Date(Date.now() - 60_000));
    fake.script({ value: '', deltas: [' The quay', ' flooded.'] });
    const user = userEvent.setup();
    openApp(bookHref(pid, sceneId));
    const { box, editor } = await findEditor();
    await user.click(screen.getByRole('tab', { name: 'Assistant' }));
    act(() => {
      box.focus();
      editor.commands.setTextSelection(editor.state.doc.content.size - 1);
      editor.commands.insertContent(' Then');
    });
    await waitFor(() => expect(box.querySelector('.continue-ghost')).toHaveTextContent('The quay flooded.'));
    act(() => {
      box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    });
    expect(editor.getText()).toBe('The tide rose. Then The quay flooded.');
    await act(() => flushPendingSave());
    expect(await body()).toBe('The tide rose. Then The quay flooded.');
    expect((await kept()).slice(1)).toEqual([expect.objectContaining({ reason: 'assistant', body: 'The tide rose. Then' })]);
    // Typing on keeps nothing more.
    typeAtEnd(editor, ' Mara ran.');
    await act(() => flushPendingSave());
    expect(await kept()).toHaveLength(2);
  });
});

describe('history is not sent anywhere (F25)', () => {
  it('a text only history holds is in no request to Claude: not a continuation, not a question, not the whole book', async () => {
    const secret = 'A sentence only history holds.';
    await store.history.keep(pid, `manuscript/${sceneId}.md`, `---\ntitle: High tide\n---\n${secret}`, 'writing', 'High tide');
    await store.history.keep(pid, 'project.json', JSON.stringify({ note: secret }), 'pull', 'The Salt Road');
    await setApiKey(KEY, PASS);
    await saveSettings({ assistant: { fix: 'off', notes: 'off' } });
    fake.script({ value: '', deltas: [' The quay flooded.'] }, { value: '', deltas: ['She waits.'] });
    fake.tokens = 100;
    const user = userEvent.setup();
    openApp(bookHref(pid, sceneId));
    const { box, editor } = await findEditor();
    await user.click(screen.getByRole('tab', { name: 'Assistant' }));
    act(() => {
      box.focus();
      editor.commands.setTextSelection(editor.state.doc.content.size - 1);
      editor.commands.insertContent(' Then');
    });
    await waitFor(() => expect(fake.requests).toHaveLength(1));
    await user.type(screen.getByRole('textbox', { name: 'Your question' }), 'Why is Mara on the wall?{Enter}');
    await waitFor(() => expect(fake.requests).toHaveLength(2));
    // The whole book: every scene's text goes, and nothing of History.
    fake.script({ value: { findings: [] } });
    await user.click(screen.getByRole('button', { name: 'Check the whole book' }));
    await user.click(await screen.findByRole('button', { name: 'Send the whole book' }));
    await waitFor(() => expect(fake.requests).toHaveLength(3));
    expect(fake.counted).toHaveLength(1);
    const sent = JSON.stringify([fake.requests.map(({ signal: _signal, ...rest }) => rest), fake.counted]);
    expect(sent).toContain('The tide rose.'); // the requests were real ones, with the scenes in them
    expect(sent).toContain('The river dropped.');
    expect(sent).not.toContain(secret);
    expect(sent).not.toContain('only history holds');
  });
});

describe('a restored version is not counted (step 10, F4)', () => {
  it('the words a restore takes out or brings back are not counted; typing after it is', async () => {
    openApp(bookHref(pid, sceneId));
    const first = await findEditor();
    typeAtEnd(first.editor, ' The quay flooded.');
    await act(() => flushPendingSave());
    const original = (await kept()).find((v) => v.body === 'The tide rose.')!;
    typeAtEnd(first.editor, ' Mara ran.');
    await act(async () => {
      expect(await restoreVersion(pid, original.id)).toBe('restored');
    });
    const { editor } = await findEditor();
    await waitFor(() => expect(editor.getText()).toBe('The tide rose.'));
    await act(() => flushPendingSave());
    await countsSettled();
    const own = async () => parseStats((await store.db.files.get([pid, statsPath(await deviceId(store))]))!.text).days;
    expect(await own()).toEqual({ [localDay(new Date())]: { added: 5, removed: 0 } });
    typeAtEnd(editor, ' Again.');
    await act(() => flushPendingSave());
    await countsSettled();
    expect(await own()).toEqual({ [localDay(new Date())]: { added: 6, removed: 0 } });
  });
});

describe('restoring a version of a card (Rule the World)', () => {
  it('writes the version’s text, keeps the current one, and the open card shows the restored text', async () => {
    const { useWorld } = await import('./useWorld');
    const { useProject } = await import('./useProject');
    const { serializeCardFile } = await import('../world/cardFile');
    const board = await store.createBoard(pid, 'Creatures');
    const card = await store.createCard(pid, { boardId: board, title: 'Devourers', body: 'They eat salt.', x: 80, y: 80 });
    await useProject.getState().load(pid);
    await useWorld.getState().openCard(card);
    const older = (await store.history.keep(pid, `world/${card}.md`, serializeCardFile({ id: card, title: 'Old', updated: '2026-12-01T10:00:00.000Z' }, 'They ate sand.'), 'writing', 'Old'))!;
    expect(await restoreVersion(pid, older.id)).toBe('restored');
    expect(useWorld.getState().card).toMatchObject({ meta: { id: card, title: 'Devourers' }, body: 'They ate sand.' });
    expect((await store.readCard(pid, card)).body).toBe('They ate sand.');
    expect(useWorld.getState().world.cards.get(card)?.body).toBe('They ate sand.');
    expect(await restoreVersion(pid, older.id)).toBe('same');
  });
});
