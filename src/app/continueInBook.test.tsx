// Continue in the open book: the real context (other scenes' cards from the store), the grey
// text kept out of the saved text, and Tab going through onChange, the journal and autosave.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { addScene, findEditor, freshStore, openApp } from './testing';
import { flushPendingSave } from './autosave';
import { getStore } from './store';
import { JOURNAL_PREFIX } from './unsavedJournal';
import { bookHref } from './router';
import { resetAssistantStoreForTests } from '../assistant/assistantStore';
import { resetFixMemoryForTests } from '../editor/fixPlugin';
import { CONTINUE_ANNOUNCEMENT, CONTINUE_TOO_LONG_NOTICE, resetContinueMemoryForTests } from '../editor/continuePlugin';
import { FakeAssistant } from '../assistant/fakeProvider';
import { setAssistant } from '../assistant/claudeProvider';
import { resetAssistantStatusForTests } from '../assistant/status';
import { resetSettingsForTests, saveSettings } from '../settings/settings';
import { resetVaultForTests, setApiKey } from '../vault/vault';
import { fakePasskeys, TEST_API_KEY as KEY, TEST_PASSPHRASE as PASS } from '../vault/testing';

vi.mock('../vault/params', () => ({ PBKDF2_ITERATIONS: 1000 }));
// A short pause before asking, so these run in real time.
vi.mock('../assistant/defaults', async (importOriginal) => {
  const real = await importOriginal<typeof import('../assistant/defaults')>();
  return { ...real, TIMINGS: { ...real.TIMINGS, continueIdleMs: 30 } };
});

let pid: string;
let sceneId: string;
let fake: FakeAssistant;

beforeEach(async () => {
  const store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
  await addScene(store, pid, null, 'Low water', 'The river dropped.', { synopsis: 'The boats are stranded.' });
  sceneId = await addScene(store, pid, null, 'High tide', 'The tide rose.');
  await resetSettingsForTests();
  await resetVaultForTests({ passkeys: fakePasskeys() });
  resetAssistantStatusForTests();
  resetAssistantStoreForTests();
  resetFixMemoryForTests();
  resetContinueMemoryForTests();
  fake = new FakeAssistant();
  setAssistant(fake);
  await setApiKey(KEY, PASS); // switches the assistant on
  await saveSettings({ assistant: { fix: 'off' } });
});

afterEach(() => {
  cleanup();
  setAssistant(null);
  vi.restoreAllMocks();
});

async function typeAtEndOfScene(text: string) {
  const user = userEvent.setup();
  openApp(bookHref(pid, sceneId));
  const { box, editor } = await findEditor();
  await user.click(screen.getByRole('tab', { name: 'Assistant' }));
  act(() => {
    box.focus();
    editor.commands.setTextSelection(editor.state.doc.content.size - 1);
    editor.commands.insertContent(text);
  });
  return { box, editor };
}

const words = () => document.querySelector('.scene-header')!;

describe('continue in the book', () => {
  it('sends the other scenes’ cards and this scene, keeps the grey text out of the saved text, and Tab saves it like typing', async () => {
    fake.script({ value: '', deltas: [' The quay', ' flooded.'] });
    const { box, editor } = await typeAtEndOfScene(' Then');
    await waitFor(() => expect(box.querySelector('.continue-ghost')).toHaveTextContent('The quay flooded.'));
    const req = fake.requests[0]!;
    expect(req.stable.join('\n')).toContain('Low water');
    expect(req.stable.join('\n')).toContain('The boats are stranded.');
    expect(req.stable.join('\n')).not.toContain('The river dropped.'); // other scenes' text is never sent
    expect(req.volatile).toContain('High tide');
    expect(req.volatile).toContain('The tide rose. Then');
    await waitFor(() => expect(screen.getByTestId('assistant-live')).toHaveTextContent(CONTINUE_ANNOUNCEMENT));
    // Not saved, journalled or counted while it is only grey text.
    expect(localStorage.getItem(`${JOURNAL_PREFIX}${pid}/${sceneId}`)).not.toContain('quay');
    expect(words()).toHaveTextContent('4 words');
    await act(() => flushPendingSave());
    expect((await getStore().readScene(pid, sceneId)).body).toBe('The tide rose. Then');

    act(() => {
      box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    });
    expect(editor.getText()).toBe('The tide rose. Then The quay flooded.');
    expect(box.querySelector('.continue-ghost')).toBeNull();
    expect(document.activeElement).toBe(box);
    expect(words()).toHaveTextContent('7 words');
    expect(localStorage.getItem(`${JOURNAL_PREFIX}${pid}/${sceneId}`)).toContain('The tide rose. Then The quay flooded.');
    await act(() => flushPendingSave());
    expect((await getStore().readScene(pid, sceneId)).body).toBe('The tide rose. Then The quay flooded.');
  });

  it('a scene too long for Claude is noted once in the assistant panel', async () => {
    fake.script({ fail: 'too-long' });
    await typeAtEndOfScene(' Then');
    const panel = within(screen.getByRole('tabpanel', { name: 'Assistant' }));
    expect(await panel.findByText(CONTINUE_TOO_LONG_NOTICE)).toBeVisible();
  });
});
