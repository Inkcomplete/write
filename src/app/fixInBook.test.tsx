// The typo fixer in the open book never changes a story bible name, an alias, or a word of either.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, waitFor } from '@testing-library/react';
import { addScene, findEditor, freshStore, openApp } from './testing';
import { bookHref } from './router';
import { flushPendingSave } from './autosave';
import { getStore } from './store';
import { countsSettled } from '../goals/counter';
import { deviceId } from '../goals/device';
import { localDay } from '../goals/days';
import { parseStats, statsPath } from '../goals/stats';
import { resetAssistantStoreForTests } from '../assistant/assistantStore';
import { resetFixMemoryForTests } from '../editor/fixPlugin';
import { resetContinueMemoryForTests } from '../editor/continuePlugin';
import { resetKeyboardForTests } from '../editor/keyboard';
import { FakeAssistant } from '../assistant/fakeProvider';
import { setAssistant } from '../assistant/claudeProvider';
import { resetAssistantStatusForTests } from '../assistant/status';
import { resetSettingsForTests, saveSettings } from '../settings/settings';
import { resetVaultForTests, setApiKey } from '../vault/vault';
import { fakePasskeys, TEST_API_KEY as KEY, TEST_PASSPHRASE as PASS } from '../vault/testing';

vi.mock('../vault/params', () => ({ PBKDF2_ITERATIONS: 1000 }));
vi.mock('../assistant/defaults', async (importOriginal) => {
  const real = await importOriginal<typeof import('../assistant/defaults')>();
  return { ...real, TIMINGS: { ...real.TIMINGS, fixIdleMs: 30 } };
});

let pid: string;
let sceneId: string;
let fake: FakeAssistant;

beforeEach(async () => {
  const store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
  sceneId = await addScene(store, pid, null, 'High tide', 'The tide rose.');
  for (const [title, aliases] of [['Mirabel', ['Mira']], ['The Salt Road', ['ferryman']]] as const) {
    const meta = { ...(await store.createBibleEntry(pid, 'character', title)), aliases: [...aliases] };
    await store.writeBibleEntry(pid, meta, 'Someone.');
  }
  await resetSettingsForTests();
  await resetVaultForTests({ passkeys: fakePasskeys() });
  resetAssistantStatusForTests();
  resetAssistantStoreForTests();
  resetFixMemoryForTests();
  resetContinueMemoryForTests();
  resetKeyboardForTests();
  fake = new FakeAssistant();
  setAssistant(fake);
  await setApiKey(KEY, PASS);
  await saveSettings({ assistant: { fix: 'on', continue: 'off', notes: 'off' } });
});

afterEach(() => {
  cleanup();
  setAssistant(null);
  vi.restoreAllMocks();
});

const answer = (...fixes: Array<[string, string]>) => ({
  value: { fixes: fixes.map(([find, replace]) => ({ find, replace, kind: 'typo' })) },
});

describe('fix as you type in the book', () => {
  it('leaves a name, an alias and a capitalised word of a title alone, and still fixes teh and the like', async () => {
    // Lower-case, mid-sentence slips, which the capital rule alone would allow: only the story
    // bible's names keep them (an alias "ferryman", the word "Salt" of "The Salt Road").
    fake.script(answer(['ferrymann', 'ferryman'], ['slat', 'salt'], ['teh', 'the'], ['adn', 'and']));
    openApp(bookHref(pid, sceneId));
    const { box, editor } = await findEditor();
    act(() => {
      box.focus();
      editor.commands.setTextSelection(editor.state.doc.content.size - 1);
      editor.commands.insertContent(' The ferrymann hauled slat adn rope, teh end.');
      editor.commands.splitBlock();
      editor.commands.insertContent('Next.');
    });
    await waitFor(() => expect(editor.getText()).toContain('the end.'));
    expect(editor.getText()).toContain('The ferrymann hauled slat and rope, the end.');
  });
});

describe('a fix is not counted as typing (step 10, F14)', () => {
  it('counts the words typed, not the word a fix added', async () => {
    // A fix never splits or joins words, but a space it puts after a mark makes one token two.
    fake.script({ value: { fixes: [{ find: 'it.Then', replace: 'it. Then', kind: 'punctuation' }] } });
    openApp(bookHref(pid, sceneId));
    const { box, editor } = await findEditor();
    act(() => {
      box.focus();
      editor.commands.setTextSelection(editor.state.doc.content.size - 1);
      editor.commands.insertContent(' I like it.Then more.');
      editor.commands.splitBlock();
      editor.commands.insertContent('Next.');
    });
    await waitFor(() => expect(editor.getText()).toContain('I like it. Then more.'));
    await act(() => flushPendingSave());
    await countsSettled();
    const store = getStore();
    const row = await store.db.files.get([pid, statsPath(await deviceId(store))]);
    expect(parseStats(row!.text).days).toEqual({ [localDay(new Date())]: { added: 5, removed: 0 } }); // 4 + 1 typed; the fix's extra word left out
  });
});
