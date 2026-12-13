import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { addScene, findEditor, freshStore, openApp } from './testing';
import { flushPendingSave } from './autosave';
import { getStore } from './store';
import { JOURNAL_PREFIX } from './unsavedJournal';
import { announce, getAnnouncement, resetAssistantStoreForTests, setSceneNotes } from '../assistant/assistantStore';
import { askContext } from './bookContext';
import { useWorld } from './useWorld';
import { worldHref } from './router';
import { resetFixMemoryForTests } from '../editor/fixPlugin';
import { bookHref, settingsHref } from './router';
import { INSPECTOR_TAB_KEY } from './Inspector';
import { FakeAssistant } from '../assistant/fakeProvider';
import { getAssistant, setAssistant } from '../assistant/claudeProvider';
import {
  STATUS_TEXT,
  getAssistantStatus,
  resetAssistantStatusForTests,
  setAssistantStatus,
  type AssistantStatus,
} from '../assistant/status';
import type { AssistantRequest } from '../assistant/types';
import { resetSettingsForTests, saveSettings } from '../settings/settings';
import { PENDING_TEXT, adoptPendingKey, forgetOnThisDevice, removeApiKey, unlock, resetVaultForTests, setApiKey, setPendingVault } from '../vault/vault';
import { createVault } from '../vault/crypto';
import { fakePasskeys, TEST_API_KEY as KEY, TEST_PASSPHRASE as PASS } from '../vault/testing';

// Fast PBKDF2 for tests; crypto.iterations.test.ts checks the real count.
vi.mock('../vault/params', () => ({ PBKDF2_ITERATIONS: 1000 }));
// A short idle wait for fixes, so the book-level fix tests run in real time.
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
  sceneId = await addScene(store, pid, null, 'Low water', 'The river dropped.');
  await resetSettingsForTests();
  await resetVaultForTests({ passkeys: fakePasskeys() });
  resetAssistantStatusForTests();
  resetAssistantStoreForTests();
  resetFixMemoryForTests();
  fake = new FakeAssistant();
  setAssistant(fake);
});

afterEach(() => {
  cleanup();
  setAssistant(null);
  setOnline(true);
  delete (window as { matchMedia?: unknown }).matchMedia;
  vi.restoreAllMocks();
});

function setOnline(online: boolean) {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(online);
}

function goOffline(online: boolean) {
  setOnline(online);
  act(() => {
    window.dispatchEvent(new Event(online ? 'online' : 'offline'));
  });
}

const request = (): AssistantRequest => ({
  model: 'fast',
  stable: [],
  volatile: 'Teh cat.',
  instructions: 'Fix typos.',
  maxTokens: 100,
  signal: new AbortController().signal,
});

const assistantTab = () => screen.getByRole('tab', { name: 'Assistant' });
const panel = () => within(screen.getByRole('tabpanel', { name: 'Assistant' }));
const live = () => screen.getByTestId('assistant-live');

/** Opens the book with the Assistant tab chosen. */
async function openAssistant(user = userEvent.setup()) {
  openApp(bookHref(pid, sceneId));
  await findEditor();
  await user.click(assistantTab());
  return user;
}

async function unlockedKey() {
  await setApiKey(KEY, PASS);
}

describe('assistant panel idle states', () => {
  it('shows each of the seven exact idle texts in its state', async () => {
    expect(Object.values(STATUS_TEXT)).toEqual(
      expect.arrayContaining([
        'Add your Claude API key in Settings to switch the assistant on.',
        'You are offline. The assistant will be back when you are.',
        'The assistant is off for this book.',
        'Claude could not be reached. Trying again shortly.',
        'Your API key was not accepted. Check it in Settings.',
        'You have reached your Claude usage limit for now.',
        'Unlock your Claude API key to switch the assistant on.',
      ]),
    );
    // No key at all.
    await openAssistant();
    expect(await panel().findByText(STATUS_TEXT['no-key'])).toBeVisible();

    // A key saved and unlocked: the panel has nothing to explain.
    await act(unlockedKey);
    await waitFor(() => expect(panel().queryByText(STATUS_TEXT['no-key'])).toBeNull());
    expect(getAssistantStatus()).toBe('ok');

    // What requests report.
    for (const status of ['bad-key', 'rate-limit', 'overloaded'] as const) {
      act(() => setAssistantStatus(status));
      expect(panel().getByText(STATUS_TEXT[status])).toBeVisible();
    }
    act(() => setAssistantStatus('ok'));

    goOffline(false);
    expect(await panel().findByText(STATUS_TEXT.offline)).toBeVisible();
    goOffline(true);

    await act(() => saveSettings({ perBook: { [pid]: { assistantOff: true } } }));
    expect(await panel().findByText(STATUS_TEXT.off)).toBeVisible();
    await act(() => saveSettings({ perBook: { [pid]: { assistantOff: false } } }));

    await act(forgetOnThisDevice);
    expect(await panel().findByText(STATUS_TEXT.locked)).toBeVisible();
  });

  it('a key changed on another device shows as a notice line beside the idle states, linking to Settings', async () => {
    await unlockedKey();
    const { file } = await createVault('sk-ant-api03-AnotherKeyFromTheSecondDevice-9876543210zyxw', 'another long passphrase', 1);
    await openAssistant();
    await act(() => setPendingVault(file));
    const notice = await panel().findByText(PENDING_TEXT.changed);
    expect(notice).toBeVisible();
    expect(getAssistantStatus()).toBe('ok'); // this device's key still works: no idle text
    expect(panel().getByRole('link', { name: 'Go to Settings' })).toHaveAttribute('href', settingsHref(pid));
    await act(() => adoptPendingKey({ passphrase: 'another long passphrase' }));
    await waitFor(() => expect(panel().queryByText(PENDING_TEXT.changed)).toBeNull());
  });

  it('a key waiting on a device without one: the no-key text, and the notice line', async () => {
    const { file } = await createVault(KEY, PASS);
    await setPendingVault(file);
    await openAssistant();
    expect(await panel().findByText(STATUS_TEXT['no-key'])).toBeVisible();
    expect(panel().getByText(PENDING_TEXT.waiting)).toBeVisible();
    expect(panel().getAllByRole('link', { name: 'Go to Settings' })).toHaveLength(1);
  });

  it('with no key the panel links to Settings and makes no provider call', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    setAssistant(null); // the real Claude provider
    await openAssistant();
    expect(await panel().findByText(STATUS_TEXT['no-key'])).toBeVisible();
    expect(panel().getByRole('link', { name: 'Go to Settings' })).toHaveAttribute('href', settingsHref(pid));
    // The status every behaviour checks before asking says no; asked anyway, nothing leaves the device.
    expect(getAssistantStatus()).toBe('no-key');
    await expect(getAssistant().complete(request())).rejects.toMatchObject({ reason: 'no-key' });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(panel().getByText(STATUS_TEXT['no-key'])).toBeVisible();
  });

  it('a bad key also links to Settings', async () => {
    await unlockedKey();
    await openAssistant();
    act(() => setAssistantStatus('bad-key'));
    expect(panel().getByRole('link', { name: 'Go to Settings' })).toHaveAttribute('href', settingsHref(pid));
  });

  it('a locked key offers Unlock, which opens the unlock dialog and clears the text once unlocked', async () => {
    await unlockedKey();
    await forgetOnThisDevice();
    const user = await openAssistant();
    expect(await panel().findByText(STATUS_TEXT.locked)).toBeVisible();
    await user.click(panel().getByRole('button', { name: 'Unlock' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Unlock your Claude API key' }));
    await user.type(dialog.getByLabelText('Passphrase'), PASS);
    await user.click(dialog.getByRole('button', { name: 'Unlock' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(panel().queryByText(STATUS_TEXT.locked)).toBeNull());
    expect(getAssistantStatus()).toBe('ok');
    // Unlock has gone, so focus comes back to the panel rather than falling to the page.
    expect(screen.getByRole('tabpanel', { name: 'Assistant' })).toContainElement(document.activeElement as HTMLElement);
  });

  it('cancelling the unlock dialog puts focus back on Unlock', async () => {
    await unlockedKey();
    await forgetOnThisDevice();
    const user = await openAssistant();
    await user.click(await panel().findByRole('button', { name: 'Unlock' }));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(panel().getByRole('button', { name: 'Unlock' })).toHaveFocus();
  });

  it('"The assistant is off for this book." when the per-book switch is off', async () => {
    await unlockedKey();
    await saveSettings({ perBook: { [pid]: { assistantOff: true } } });
    await openAssistant();
    expect(await panel().findByText('The assistant is off for this book.')).toBeVisible();
    expect(getAssistantStatus()).toBe('off');
    expect(panel().getByRole('link', { name: 'Go to Settings' })).toHaveAttribute('href', settingsHref(pid));
    // A request outcome never replaces the book's own switch.
    await expect(fake.script({ fail: 'overloaded' }).complete(request())).rejects.toThrow();
    expect(panel().getByText('The assistant is off for this book.')).toBeVisible();
    await act(() => saveSettings({ perBook: { [pid]: { assistantOff: false } } }));
    await waitFor(() => expect(panel().queryByText('The assistant is off for this book.')).toBeNull());
    expect(getAssistantStatus()).toBe('ok');
  });

  it('leaving the book lets go of its "off" status', async () => {
    await unlockedKey();
    await saveSettings({ perBook: { [pid]: { assistantOff: true } } });
    await openAssistant();
    await waitFor(() => expect(getAssistantStatus()).toBe('off'));
    cleanup();
    expect(getAssistantStatus()).toBe('ok');
  });

  it('going offline switches to the offline text and back when online', async () => {
    await unlockedKey();
    await openAssistant();
    goOffline(false);
    expect(await panel().findByText(STATUS_TEXT.offline)).toBeVisible();
    expect(getAssistantStatus()).toBe('offline');
    goOffline(true);
    await waitFor(() => expect(panel().queryByText(STATUS_TEXT.offline)).toBeNull());
    expect(getAssistantStatus()).toBe('ok');
  });

  it('opening a book while offline shows the offline text', async () => {
    await unlockedKey();
    setOnline(false);
    await openAssistant();
    expect(await panel().findByText(STATUS_TEXT.offline)).toBeVisible();
  });

  it('rate-limit and overloaded states clear by themselves after the next successful call', async () => {
    await unlockedKey();
    await openAssistant();
    for (const fail of ['rate-limit', 'overloaded'] as const) {
      fake.script({ fail }, { value: 'The cat.' });
      await act(() => expect(fake.complete(request())).rejects.toThrow());
      expect(panel().getByText(STATUS_TEXT[fail])).toBeVisible();
      await act(() => fake.complete(request()));
      expect(panel().queryByText(STATUS_TEXT[fail])).toBeNull();
    }
  });
});

describe('recovering from what requests reported', () => {
  it('a rejected key clears once a new key is saved', async () => {
    await unlockedKey();
    await openAssistant();
    await act(() => expect(fake.script({ fail: 'bad-key' }).complete(request())).rejects.toThrow());
    expect(panel().getByText(STATUS_TEXT['bad-key'])).toBeVisible();
    await act(() => setApiKey('sk-ant-api03-ANewKeyAfterTheOldOneWasRefused-0123456789', PASS));
    await waitFor(() => expect(panel().queryByText(STATUS_TEXT['bad-key'])).toBeNull());
    expect(getAssistantStatus()).toBe('ok');
  });

  it('a rejected key clears once the key is removed, and stays clear when a key is saved again', async () => {
    await unlockedKey();
    await openAssistant();
    act(() => setAssistantStatus('bad-key'));
    await act(removeApiKey);
    expect(await panel().findByText(STATUS_TEXT['no-key'])).toBeVisible();
    await act(unlockedKey);
    await waitFor(() => expect(getAssistantStatus()).toBe('ok'));
  });

  it('a rejected key clears once a key from another device is adopted', async () => {
    await unlockedKey();
    const { file } = await createVault('sk-ant-api03-AnotherKeyFromTheSecondDevice-9876543210zyxw', 'another long passphrase', 1);
    await openAssistant();
    act(() => setAssistantStatus('bad-key'));
    await act(() => setPendingVault(file));
    expect(getAssistantStatus()).toBe('bad-key');
    await act(() => adoptPendingKey({ passphrase: 'another long passphrase' }));
    await waitFor(() => expect(getAssistantStatus()).toBe('ok'));
  });

  it('a connection failure while the browser says online clears on the online event', async () => {
    await unlockedKey();
    await openAssistant();
    await act(() => expect(fake.script({ fail: 'offline' }).complete(request())).rejects.toThrow());
    expect(panel().getByText(STATUS_TEXT.offline)).toBeVisible();
    goOffline(true); // an 'online' event
    expect(panel().queryByText(STATUS_TEXT.offline)).toBeNull();
    expect(getAssistantStatus()).toBe('ok');
  });

  it('a connection failure while the browser says online clears by itself after 60 seconds', async () => {
    await unlockedKey();
    await openAssistant();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      await act(() => expect(fake.script({ fail: 'offline' }).complete(request())).rejects.toThrow());
      expect(panel().getByText(STATUS_TEXT.offline)).toBeVisible();
      await act(() => vi.advanceTimersByTimeAsync(59_000));
      expect(getAssistantStatus()).toBe('offline');
      await act(() => vi.advanceTimersByTimeAsync(1_000));
      expect(getAssistantStatus()).toBe('ok');
      expect(panel().queryByText(STATUS_TEXT.offline)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('clearing the book switch brings back a usage limit that still holds', async () => {
    await unlockedKey();
    await openAssistant();
    await act(() => expect(fake.script({ fail: 'rate-limit' }).complete(request())).rejects.toThrow());
    await act(() => saveSettings({ perBook: { [pid]: { assistantOff: true } } }));
    expect(await panel().findByText(STATUS_TEXT.off)).toBeVisible();
    await act(() => saveSettings({ perBook: { [pid]: { assistantOff: false } } }));
    expect(await panel().findByText(STATUS_TEXT['rate-limit'])).toBeVisible();
  });

  it('a rejected key comes back after going offline, or locking and unlocking the same key', async () => {
    await unlockedKey();
    await openAssistant();
    act(() => setAssistantStatus('bad-key'));
    goOffline(false);
    expect(await panel().findByText(STATUS_TEXT.offline)).toBeVisible();
    goOffline(true);
    expect(await panel().findByText(STATUS_TEXT['bad-key'])).toBeVisible();
    await act(forgetOnThisDevice);
    expect(await panel().findByText(STATUS_TEXT.locked)).toBeVisible();
    await act(() => unlock({ passphrase: PASS }));
    expect(await panel().findByText(STATUS_TEXT['bad-key'])).toBeVisible();
  });

  it('leaving the book while it is off keeps a rejected key underneath', async () => {
    await unlockedKey();
    await openAssistant();
    act(() => setAssistantStatus('bad-key'));
    await act(() => saveSettings({ perBook: { [pid]: { assistantOff: true } } }));
    await waitFor(() => expect(getAssistantStatus()).toBe('off'));
    cleanup();
    expect(getAssistantStatus()).toBe('bad-key');
  });
});

describe('assistant panel sections', () => {
  it('has Fixes, Notes and Ask Claude sections, each with an empty state', async () => {
    await unlockedKey();
    await openAssistant();
    for (const name of ['Fixes', 'Claude’s notes', 'Ask Claude']) {
      expect(panel().getByRole('region', { name })).toBeVisible();
    }
    expect(within(panel().getByRole('region', { name: 'Fixes' })).getByText('No fixes in this scene yet.')).toBeVisible();
    expect(within(panel().getByRole('region', { name: 'Claude’s notes' })).getByText('No notes on this scene yet.')).toBeVisible();
    expect(
      within(panel().getByRole('region', { name: 'Ask Claude' })).getByText('Your questions and Claude’s answers will appear here.'),
    ).toBeVisible();
  });
});

describe('inspector tabs', () => {
  it('the scene card is the first tab and chosen by default', async () => {
    openApp(bookHref(pid, sceneId));
    await findEditor();
    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((t) => t.textContent)).toEqual(['Scene card', 'Assistant', 'History']);
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tabpanel', { name: 'Scene card' })).toBeVisible();
    expect(screen.getByLabelText('Scene title')).toBeVisible();
  });

  it('follow the tabs pattern: arrow keys, Home and End, roving tabindex, panel labelled by its tab', async () => {
    const user = userEvent.setup();
    openApp(bookHref(pid, sceneId));
    await findEditor();
    // Named for what it holds, not a second "Inspector" beside the column's own name.
    expect(screen.getByRole('tablist', { name: 'Inspector sections' })).toBeVisible();
    const [card, assistant, history] = screen.getAllByRole('tab');
    expect(card).toHaveAttribute('tabindex', '0');
    expect(assistant).toHaveAttribute('tabindex', '-1');
    expect(history).toHaveAttribute('tabindex', '-1');
    act(() => card!.focus());
    await user.keyboard('{ArrowRight}');
    expect(assistant).toHaveFocus();
    expect(assistant).toHaveAttribute('aria-selected', 'true');
    expect(assistant).toHaveAttribute('tabindex', '0');
    expect(card).toHaveAttribute('tabindex', '-1');
    const assistantPanel = screen.getByRole('tabpanel', { name: 'Assistant' });
    expect(assistant).toHaveAttribute('aria-controls', assistantPanel.id);
    expect(assistantPanel).toHaveAttribute('aria-labelledby', assistant!.id);
    expect(screen.queryByRole('tabpanel', { name: 'Scene card' })).toBeNull(); // hidden
    await user.keyboard('{ArrowRight}');
    expect(history).toHaveFocus();
    expect(history).toHaveAttribute('tabindex', '0');
    const historyPanel = screen.getByRole('tabpanel', { name: 'History' });
    expect(historyPanel).toHaveAttribute('aria-labelledby', history!.id);
    await user.keyboard('{ArrowRight}'); // wraps
    expect(card).toHaveFocus();
    await user.keyboard('{ArrowLeft}'); // wraps back
    expect(history).toHaveFocus();
    await user.keyboard('{Home}');
    expect(card).toHaveFocus();
    await user.keyboard('{End}');
    expect(history).toHaveFocus();
  });

  it('the panel can be collapsed and remembers that per device', async () => {
    const user = await openAssistant();
    expect(localStorage.getItem(INSPECTOR_TAB_KEY)).toBe('assistant');
    cleanup();
    openApp(bookHref(pid, sceneId));
    await findEditor();
    expect(assistantTab()).toHaveAttribute('aria-selected', 'true');
    // Collapsing it: back to the scene card, remembered too.
    await user.click(screen.getByRole('tab', { name: 'Scene card' }));
    expect(localStorage.getItem(INSPECTOR_TAB_KEY)).toBe('card');
    expect(screen.queryByRole('tabpanel', { name: 'Assistant' })).toBeNull();
    cleanup();
    openApp(bookHref(pid, sceneId));
    await findEditor();
    expect(screen.getByRole('tab', { name: 'Scene card' })).toHaveAttribute('aria-selected', 'true');
  });

  it('a remembered value it does not know falls back to the scene card', async () => {
    localStorage.setItem(INSPECTOR_TAB_KEY, 'nonsense');
    openApp(bookHref(pid, sceneId));
    await findEditor();
    expect(screen.getByRole('tab', { name: 'Scene card' })).toHaveAttribute('aria-selected', 'true');
  });

  it('at 390 px it is reachable through a real "Assistant" button with aria-expanded', async () => {
    window.matchMedia = ((query: string) => ({ matches: true, media: query }) as MediaQueryList) as typeof window.matchMedia;
    const user = userEvent.setup();
    openApp(bookHref(pid, sceneId));
    await findEditor();
    const button = screen.getByRole('button', { name: 'Assistant' });
    const cardButton = screen.getByRole('button', { name: 'Scene card' });
    expect(button.tagName).toBe('BUTTON');
    expect(button).toHaveAttribute('aria-expanded', 'false');
    await user.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'true');
    expect(cardButton).toHaveAttribute('aria-expanded', 'false');
    const assistantPanel = screen.getByRole('tabpanel', { name: 'Assistant' });
    expect(button).toHaveAttribute('aria-controls', assistantPanel.id);
    expect(document.querySelector('.book-body')).toHaveClass('show-assistant');
    // "Scene card" swaps to the card; pressing it again folds the column away.
    await user.click(cardButton);
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(cardButton).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('tabpanel', { name: 'Scene card' })).toBeVisible();
    await user.click(cardButton);
    expect(document.querySelector('.book-body')).not.toHaveClass('show-inspector');
  });
});

describe('announcing the assistant status', () => {
  it('is quiet when the book opens, then announces changes politely without taking focus from the text', async () => {
    await unlockedKey();
    openApp(bookHref(pid, sceneId));
    const { box } = await findEditor();
    act(() => box.focus());
    expect(live()).toHaveAttribute('role', 'status');
    expect(live()).toHaveAttribute('aria-live', 'polite');
    await act(() => new Promise((r) => setTimeout(r, 20)));
    expect(live()).toHaveTextContent('');
    act(() => setAssistantStatus('overloaded' as AssistantStatus));
    expect(live()).toHaveTextContent(STATUS_TEXT.overloaded);
    expect(box).toHaveFocus();
    act(() => setAssistantStatus('ok'));
    expect(live()).toHaveTextContent('The assistant is back on.');
    expect(box).toHaveFocus();
  });

  it('says a repeated announcement again (the same fix twice in a row)', async () => {
    openApp(bookHref(pid, sceneId));
    await findEditor();
    act(() => announce('Fixed “teh” to “the”.'));
    const first = live().firstElementChild;
    expect(first).toHaveTextContent('Fixed “teh” to “the”.');
    act(() => announce('Fixed “teh” to “the”.'));
    const second = live().firstElementChild;
    expect(second).toHaveTextContent('Fixed “teh” to “the”.');
    // A new node in the live region, so screen readers speak it again.
    expect(second).not.toBe(first);
    expect(first!.isConnected).toBe(false);
  });

  it('the live region is outside the inspector, so it speaks on small screens with the column folded', async () => {
    openApp(bookHref(pid, sceneId));
    await findEditor();
    expect(screen.getByRole('complementary', { name: 'Inspector' })).not.toContainElement(live());
  });
});

describe('fixes in the panel', () => {
  const teh = { value: { fixes: [{ find: 'teh', replace: 'the', kind: 'typo' }] } };

  /** Opens the book on the Assistant tab with a key saved (which switches fixes on), then types at the start. */
  async function typeTeh() {
    await unlockedKey();
    const user = await openAssistant();
    const { box, editor } = await findEditor();
    act(() => {
      box.focus();
      editor.commands.setTextSelection(1);
      editor.commands.insertContent('teh cat ');
    });
    return { user, box, editor };
  }

  it('a fix is listed with before, after and Undo, announced politely once, and journalled and saved like typing', async () => {
    fake.script(teh);
    const { box, editor } = await typeTeh();
    await waitFor(() => expect(editor.getText()).toBe('the cat The river dropped.'));
    expect(fake.requests).toHaveLength(1);
    expect(fake.requests[0]!.volatile).toContain('teh cat The river dropped.');
    expect(panel().getByText('teh').tagName).toBe('DEL');
    expect(panel().getByText('the').tagName).toBe('INS');
    expect(panel().getByRole('button', { name: 'Undo fix “teh” to “the”' })).toBeVisible();
    expect(live()).toHaveTextContent('Fixed “teh” to “the”.');
    expect(box.querySelector('.fix-applied')).toHaveTextContent('the');
    expect(document.activeElement).toBe(box); // the writer keeps typing
    // Journalled at once, then saved by autosave, like typing.
    expect(localStorage.getItem(`${JOURNAL_PREFIX}${pid}/${sceneId}`)).toContain('the cat The river dropped.');
    await act(() => flushPendingSave());
    expect((await getStore().readScene(pid, sceneId)).body).toBe('the cat The river dropped.');
  });

  it('Undo in the panel puts the original back, even after typing elsewhere', async () => {
    fake.script(teh);
    const { user, editor } = await typeTeh();
    await waitFor(() => expect(editor.getText()).toBe('the cat The river dropped.'));
    act(() => {
      editor.commands.setTextSelection(editor.state.doc.content.size - 1);
      editor.commands.insertContent(' Then it rose.');
    });
    await user.click(panel().getByRole('button', { name: 'Undo fix “teh” to “the”' }));
    expect(editor.getText()).toBe('teh cat The river dropped. Then it rose.');
    expect(panel().getByText('No fixes in this scene yet.')).toBeVisible();
    await waitFor(() => expect(panel().getByText('No fixes in this scene yet.')).toHaveFocus());
    await act(() => flushPendingSave());
    expect((await getStore().readScene(pid, sceneId)).body).toBe('teh cat The river dropped. Then it rose.');
  });

  it('when the fixed word changes afterwards, the row says so and offers no Undo', async () => {
    fake.script(teh);
    const { editor } = await typeTeh();
    await waitFor(() => expect(editor.getText()).toBe('the cat The river dropped.'));
    act(() => {
      editor.commands.setTextSelection(4);
      editor.commands.insertContent('re');
    });
    expect(editor.getText()).toBe('there cat The river dropped.');
    expect(panel().getByText('This text has changed since the fix.')).toBeVisible();
    expect(panel().queryByRole('button', { name: 'Undo fix “teh” to “the”' })).toBeNull();
  });

  it('"ask" mode: the panel offers Accept and Dismiss; nothing changes until Accept', async () => {
    fake.script(teh);
    await unlockedKey();
    await saveSettings({ assistant: { fix: 'ask' } });
    const user = await openAssistant();
    const { box, editor } = await findEditor();
    act(() => {
      box.focus();
      editor.commands.setTextSelection(1);
      editor.commands.insertContent('teh cat ');
    });
    const accept = await panel().findByRole('button', { name: 'Accept fix “teh” to “the”' });
    expect(panel().getByRole('button', { name: 'Dismiss fix “teh” to “the”' })).toBeVisible();
    expect(live()).toHaveTextContent('Claude suggests a fix: “teh” to “the”.');
    expect(editor.getText()).toBe('teh cat The river dropped.');
    await user.click(accept);
    expect(editor.getText()).toBe('the cat The river dropped.');
    expect(panel().getByRole('button', { name: 'Undo fix “teh” to “the”' })).toBeVisible();
  });

  it('a locked key: typing makes no request', async () => {
    await unlockedKey();
    await forgetOnThisDevice();
    await openAssistant();
    const { box, editor } = await findEditor();
    act(() => {
      box.focus();
      editor.commands.insertContent('teh cat ');
    });
    await new Promise((r) => setTimeout(r, 200));
    expect(getAssistantStatus()).toBe('locked');
    expect(fake.requests).toHaveLength(0);
  });

  it('switching scenes clears the list; a late answer never lands in the other scene', async () => {
    let release!: () => void;
    fake.script({ ...teh, gate: new Promise<void>((r) => (release = r)) });
    const other = await addScene(getStore(), pid, null, 'High water', 'teh tide came in.');
    const { editor } = await typeTeh();
    await waitFor(() => expect(fake.requests).toHaveLength(1));
    const signal = fake.requests[0]!.signal;
    act(() => {
      location.hash = bookHref(pid, other);
    });
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Scene text' })).toHaveTextContent('teh tide came in.'));
    expect(signal.aborted).toBe(true);
    release();
    await new Promise((r) => setTimeout(r, 50));
    const now = (await findEditor()).editor;
    expect(now).not.toBe(editor);
    expect(now.getText()).toBe('teh tide came in.');
    expect(panel().getByText('No fixes in this scene yet.')).toBeVisible();
  });
});

describe('the world’s rules in the panel (Rule the World)', () => {
  it('a world note shows its rule and Show the rule goes to the card', async () => {
    const store = getStore();
    const board = await store.createBoard(pid, 'Magic');
    const card = await store.createCard(pid, { boardId: board, title: 'Devourers', body: 'They eat salt.', x: 0, y: 0, state: 'settled' });
    const gone = await store.createCard(pid, { boardId: board, title: 'Old law', body: 'x', x: 300, y: 0, state: 'settled' });
    await store.trashCards(pid, [gone]);
    await unlockedKey();
    const user = await openAssistant();
    await waitFor(() => expect(useWorld.getState().world.cards.size).toBe(2));
    act(() =>
      setSceneNotes(sceneId, {
        notes: [
          { id: 'w1', number: 1, kind: 'world', quote: 'The river dropped.', note: 'The machine casts a spell.', anchored: false, changed: false, rule: { cardId: card, title: 'Devourers' } },
          { id: 'w2', number: 2, kind: 'world', quote: 'river', note: 'Against an old law.', anchored: false, changed: false, rule: { cardId: gone, title: 'Old law' } },
        ],
      }),
    );
    const notes = within(panel().getByRole('region', { name: 'Claude’s notes' }));
    expect(notes.getAllByText('World')).toHaveLength(2);
    expect(notes.getByText('The machine casts a spell.')).toBeVisible();
    expect(notes.getByText('Rule: Devourers')).toBeVisible();
    expect(notes.getByText('Rule: Old law')).toBeVisible();
    // A rule no longer on a board says so instead of the button.
    expect(notes.getByText('This rule is no longer on a board.')).toBeVisible();
    expect(notes.getAllByRole('button', { name: /^Show the rule/ })).toHaveLength(1);
    await user.click(notes.getByRole('button', { name: 'Show the rule “Devourers”' }));
    await waitFor(() => expect(location.hash).toBe(worldHref(pid, { card })));
  });

  it('the left-out sentence is said once for a book, not again at the next request', async () => {
    const store = getStore();
    const board = await store.createBoard(pid, 'Magic');
    // Two cards of about 7,000 tokens each: the second does not fit.
    for (const title of ['A', 'B']) await store.createCard(pid, { boardId: board, title, body: 'x'.repeat(28_000), x: 0, y: 0, state: 'settled' });
    await unlockedKey();
    await saveSettings({ assistant: { worldRules: 'on' } });
    await openAssistant();
    await waitFor(() => expect(useWorld.getState().world.cards.size).toBe(2));
    const said = '1 settled card did not fit and was not sent to Claude. Rule the World shows which.';
    await act(() => askContext(pid, sceneId));
    expect(await panel().findByText(said)).toBeVisible();
    await waitFor(() => expect(getAnnouncement()?.text).toBe(said));
    const n = getAnnouncement()!.n;
    await act(() => askContext(pid, sceneId));
    expect(getAnnouncement()!.n).toBe(n);
    expect(panel().getAllByText(said)).toHaveLength(1);
  });
});
