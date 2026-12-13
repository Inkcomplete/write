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
import { countsSettled } from '../goals/counter';
import { deviceId } from '../goals/device';
import { localDay } from '../goals/days';
import { parseStats, statsPath } from '../goals/stats';
import { resetAssistantStoreForTests } from '../assistant/assistantStore';
import { resetFixMemoryForTests } from '../editor/fixPlugin';
import { CONTINUE_TOO_LONG_NOTICE, resetContinueMemoryForTests } from '../editor/continuePlugin';
import { resetKeyboardForTests } from '../editor/keyboard';
import { FakeAssistant } from '../assistant/fakeProvider';
import { setAssistant } from '../assistant/claudeProvider';
import { resetAssistantStatusForTests } from '../assistant/status';
import { resetSettingsForTests, saveSettings } from '../settings/settings';
import { removeApiKey, resetVaultForTests, setApiKey } from '../vault/vault';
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
  resetKeyboardForTests();
  fake = new FakeAssistant();
  setAssistant(fake);
  await setApiKey(KEY, PASS); // switches the assistant on
  await saveSettings({ assistant: { fix: 'off' } });
});

afterEach(() => {
  cleanup();
  delete (window as { matchMedia?: unknown }).matchMedia;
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

const live = () => screen.getByTestId('assistant-live');

function touchOnly() {
  window.matchMedia = ((query: string) =>
    ({ matches: query === '(pointer: coarse)', media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList) as typeof window.matchMedia;
}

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
    await waitFor(() => expect(screen.getByTestId('assistant-live')).toHaveTextContent('Suggestion: The quay flooded. Press Tab to accept.'));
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

  it('every suggestion is announced, even when the words are the same as last time', async () => {
    fake.script({ value: '', deltas: [' One.'] }, { value: '', deltas: [' Two.'] });
    const { box, editor } = await typeAtEndOfScene(' Then');
    await waitFor(() => expect(live()).toHaveTextContent('Suggestion: One. Press Tab to accept.'));
    const first = live().firstElementChild;
    act(() => {
      box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      editor.commands.insertContent(' x');
    });
    await waitFor(() => expect(box.querySelector('.continue-ghost')).toHaveTextContent('Two.'));
    await waitFor(() => expect(live().firstElementChild).not.toBe(first));
    expect(live()).toHaveTextContent('Suggestion: Two. Press Tab to accept.');
  });

  it('Accept and Dismiss buttons beside the suggestion work by mouse or touch without taking focus from the text', async () => {
    // Accepting changes the text, so Continue asks again after the pause: on a busy machine that can
    // come before ' x' is typed, and typing then asks once more. Either way ' Rain.' is what comes.
    fake.script({ value: '', deltas: [' The quay flooded.'] }, { value: '', deltas: [' Rain.'] }, { value: '', deltas: [' Rain.'] });
    const user = userEvent.setup();
    const { box, editor } = await typeAtEndOfScene(' Then');
    const ghost = () => box.querySelector('.continue-ghost');
    const accept = await screen.findByRole('button', { name: 'Accept' });
    const dismiss = screen.getByRole('button', { name: 'Dismiss' });
    expect(box).not.toContainElement(accept); // outside the text
    expect(accept).toHaveAttribute('tabindex', '-1'); // not in the Tab order; Tab in the text accepts
    expect(dismiss).toHaveAttribute('tabindex', '-1');
    await user.click(accept);
    expect(editor.getText()).toBe('The tide rose. Then The quay flooded.');
    expect(document.activeElement).toBe(box);
    // The accepted suggestion has gone, and its buttons with it (unless the next suggestion is already up).
    await waitFor(
      () => {
        expect(ghost()?.textContent ?? '').not.toContain('The quay flooded.');
        if (!ghost()) expect(screen.queryByRole('button', { name: 'Accept' })).toBeNull();
      },
      { timeout: 5000 },
    );
    act(() => {
      editor.commands.insertContent(' x');
    });
    await waitFor(() => expect(ghost()).toHaveTextContent('Rain.'), { timeout: 5000 });
    await user.click(await screen.findByRole('button', { name: 'Dismiss' }));
    await waitFor(() => expect(ghost()).toBeNull(), { timeout: 5000 });
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Dismiss' })).toBeNull(), { timeout: 5000 });
    expect(editor.getText()).toBe('The tide rose. Then The quay flooded. x');
    expect(document.activeElement).toBe(box);
  });

  it('without a hardware keyboard nothing is asked by itself; the panel offers "Suggest the next sentence"', async () => {
    touchOnly();
    fake.script({ value: '', deltas: [' The quay flooded.'] });
    const user = userEvent.setup();
    const { box, editor } = await typeAtEndOfScene(' Then');
    await act(() => new Promise((r) => setTimeout(r, 200)));
    expect(fake.requests).toHaveLength(0);
    const panel = within(screen.getByRole('tabpanel', { name: 'Assistant' }));
    await user.click(panel.getByRole('button', { name: 'Suggest the next sentence' }));
    await waitFor(() => expect(box.querySelector('.continue-ghost')).toHaveTextContent('The quay flooded.'));
    expect(fake.requests).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Accept' }));
    expect(editor.getText()).toBe('The tide rose. Then The quay flooded.');
    await act(() => flushPendingSave());
    expect((await getStore().readScene(pid, sceneId)).body).toBe('The tide rose. Then The quay flooded.');
  });

  it('with a keyboard the panel does not offer the button', async () => {
    await typeAtEndOfScene(' Then');
    const panel = within(screen.getByRole('tabpanel', { name: 'Assistant' }));
    expect(panel.queryByRole('button', { name: 'Suggest the next sentence' })).toBeNull();
  });

  it('a scene too long for Claude is noted once in the assistant panel', async () => {
    fake.script({ fail: 'too-long' });
    await typeAtEndOfScene(' Then');
    const panel = within(screen.getByRole('tabpanel', { name: 'Assistant' }));
    expect(await panel.findByText(CONTINUE_TOO_LONG_NOTICE)).toBeVisible();
  });
});

describe('continue with the story bible', () => {
  it('sends the entry named in the scene, in its latest text, and not an entry that is not named', async () => {
    const store = getStore();
    for (const [title, text] of [['Mirabel', 'The ferrywoman.'], ['Thorne', 'The harbour clerk.']] as const) {
      const meta = await store.createBibleEntry(pid, 'character', title);
      await store.writeBibleEntry(pid, meta, text);
    }
    fake.script({ value: '', deltas: [' Quiet.'] });
    await typeAtEndOfScene(' Then Mirabel');
    await waitFor(() => expect(fake.requests).toHaveLength(1));
    const stable = fake.requests[0]!.stable.join('\n');
    expect(stable).toContain('## Mirabel\nThe ferrywoman.');
    expect(stable).not.toContain('harbour clerk');
  });

  it('reads no bible entry while Continue is off, or the book’s assistant is off', async () => {
    const meta = await getStore().createBibleEntry(pid, 'character', 'Mirabel');
    await getStore().writeBibleEntry(pid, meta, 'The ferrywoman.');
    const read = vi.spyOn(getStore(), 'readBibleEntry');
    await saveSettings({ assistant: { continue: 'off' } });
    await typeAtEndOfScene(' Then Mirabel');
    await new Promise((r) => setTimeout(r, 150));
    await saveSettings({ assistant: { continue: 'on' }, perBook: { [pid]: { assistantOff: true } } });
    await new Promise((r) => setTimeout(r, 150));
    expect(fake.requests).toHaveLength(0);
    expect(read).not.toHaveBeenCalled();
  });

  it('reads no bible entry with no key, or while the tab is hidden', async () => {
    const meta = await getStore().createBibleEntry(pid, 'character', 'Mirabel');
    await getStore().writeBibleEntry(pid, meta, 'The ferrywoman.');
    const read = vi.spyOn(getStore(), 'readBibleEntry');
    await removeApiKey();
    const { editor } = await typeAtEndOfScene(' Then Mirabel');
    await act(() => new Promise((r) => setTimeout(r, 150)));
    expect(fake.requests).toHaveLength(0);
    expect(read).not.toHaveBeenCalled();
    // With the key back, but the tab hidden.
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await act(() => setApiKey(KEY, PASS));
    act(() => {
      editor.commands.insertContent(' and Mirabel');
    });
    await act(() => new Promise((r) => setTimeout(r, 150)));
    expect(fake.requests).toHaveLength(0);
    expect(read).not.toHaveBeenCalled();
  });
});

describe('Claude’s words are not counted (step 10, F14)', () => {
  it('a continuation of 14 words accepted, then 6 typed: only the writer’s words count', async () => {
    fake.script({ value: '', deltas: [' The quay flooded and the boats', ' rose with it, slowly, into the grey morning.'] });
    const { box, editor } = await typeAtEndOfScene(' Then'); // one word typed, to be continued
    await waitFor(() => expect(box.querySelector('.continue-ghost')).toHaveTextContent('The quay flooded'));
    act(() => {
      box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    });
    expect(editor.getText()).toBe('The tide rose. Then The quay flooded and the boats rose with it, slowly, into the grey morning.');
    act(() => {
      editor.commands.setTextSelection(editor.state.doc.content.size - 1);
      editor.commands.insertContent(' Six words the writer typed here.');
    });
    await act(() => flushPendingSave());
    await countsSettled();
    const store = getStore();
    const row = await store.db.files.get([pid, statsPath(await deviceId(store))]);
    expect(parseStats(row!.text).days).toEqual({ [localDay(new Date())]: { added: 7, removed: 0 } }); // 1 + 6; Claude’s 14 left out
  });
});
