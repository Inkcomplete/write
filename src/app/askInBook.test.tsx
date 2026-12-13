// Ask Claude and Check the whole book, in the open book: answers are text in the panel only, the
// conversation lives in memory for this book, and the whole book is never sent before the writer
// has seen what it costs and said yes.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { addScene, findEditor, freshStore, openApp, typeAtEnd } from './testing';
import { flushPendingSave } from './autosave';
import { getStore } from './store';
import { useWorld } from './useWorld';
import { bookHref } from './router';
import { resetAssistantStoreForTests } from '../assistant/assistantStore';
import { resetFixMemoryForTests } from '../editor/fixPlugin';
import { resetContinueMemoryForTests } from '../editor/continuePlugin';
import { resetNotesMemoryForTests } from '../editor/notesPlugin';
import { FakeAssistant } from '../assistant/fakeProvider';
import { setAssistant } from '../assistant/claudeProvider';
import { STATUS_TEXT, getAssistantStatus, resetAssistantStatusForTests, setAssistantStatus } from '../assistant/status';
import { getUsage, resetUsageForTests } from '../assistant/usage';
import { DEFAULT_DEEP_MODEL } from '../assistant/defaults';
import { resetSettingsForTests, saveSettings } from '../settings/settings';
import { resetVaultForTests, setApiKey } from '../vault/vault';
import { fakePasskeys, TEST_API_KEY as KEY, TEST_PASSPHRASE as PASS } from '../vault/testing';

vi.mock('../vault/params', () => ({ PBKDF2_ITERATIONS: 1000 }));
vi.mock('../assistant/defaults', async (importOriginal) => {
  const real = await importOriginal<typeof import('../assistant/defaults')>();
  return { ...real, WHOLE_BOOK_LIMITS: { ...real.WHOLE_BOOK_LIMITS, maxInputTokens: 1000 } };
});

const BODY = 'The tide rose over the quay while Mara watched from the sea wall.';

let pid: string;
let firstId: string;
let sceneId: string;
let fake: FakeAssistant;

beforeEach(async () => {
  const store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
  firstId = await addScene(store, pid, null, 'Low water', 'The river dropped.', { synopsis: 'The boats are stranded.' });
  sceneId = await addScene(store, pid, null, 'High tide', BODY);
  await resetSettingsForTests();
  await resetVaultForTests({ passkeys: fakePasskeys() });
  resetAssistantStatusForTests();
  resetAssistantStoreForTests();
  resetFixMemoryForTests();
  resetContinueMemoryForTests();
  resetNotesMemoryForTests();
  resetUsageForTests();
  fake = new FakeAssistant();
  setAssistant(fake);
  await setApiKey(KEY, PASS);
  // Only what this file is about may ask Claude.
  await saveSettings({ assistant: { fix: 'off', continue: 'off', notes: 'off' } });
});

afterEach(() => {
  cleanup();
  setAssistant(null);
  vi.restoreAllMocks();
});

const panel = () => within(screen.getByRole('tabpanel', { name: 'Assistant' }));
const ask = () => within(panel().getByRole('region', { name: 'Ask Claude' }));
const question = () => ask().getByRole('textbox', { name: 'Your question' });
const live = () => screen.getByTestId('assistant-live');

async function openAsk() {
  const user = userEvent.setup();
  openApp(bookHref(pid, sceneId));
  const found = await findEditor();
  await user.click(screen.getByRole('tab', { name: 'Assistant' }));
  return { user, ...found };
}

/** A gate the test opens by hand. */
function gate() {
  let open!: () => void;
  const promise = new Promise<void>((resolve) => (open = resolve));
  return { promise, open };
}

describe('Ask Claude', () => {
  it('a question is sent with the stable context and the current scene, and the answer streams into the panel', async () => {
    const g = gate();
    fake.script({ value: '', deltas: ['She is ', 'waiting for ', 'the ferry.'], gate: g.promise });
    const { user } = await openAsk();
    await user.type(question(), 'Why is Mara on the wall?{Enter}');
    await waitFor(() => expect(fake.requests).toHaveLength(1));
    const req = fake.requests[0]!;
    expect(req.model).toBe('deep');
    expect(req.maxRetries).toBe(0);
    expect(req.stable.join('\n')).toContain('The boats are stranded.');
    expect(req.stable.join('\n')).not.toContain('The river dropped.');
    expect(req.volatile).toContain(BODY);
    expect(req.volatile.endsWith('Why is Mara on the wall?')).toBe(true);
    expect(req.history ?? []).toEqual([]);
    expect(ask().getByText('Why is Mara on the wall?')).toBeVisible();
    expect(question()).toHaveValue('');
    await act(async () => g.open());
    expect(await ask().findByText('She is waiting for the ferry.')).toBeVisible();
    expect(ask().getByText(/^About \d+ words sent with this question\.$/)).toBeVisible();
    // Announced once, when complete.
    await waitFor(() => expect(live()).toHaveTextContent('Claude has answered.'));
    expect(live()).not.toHaveTextContent('ferry');
  });

  it('shows the answer as it arrives, and a fallback restart clears what came before', async () => {
    const g = gate();
    let chunk!: (s: string) => void;
    let reset!: () => void;
    fake.stream = async (req, onText, onReset) => {
      fake.requests.push(req);
      chunk = onText;
      reset = onReset;
      await g.promise;
      return { value: 'Fresh answer.', usage: { input: 0, cachedRead: 0, cacheWrite: 0, output: 0 }, model: 'x' };
    };
    const { user } = await openAsk();
    await user.type(question(), 'What now?{Enter}');
    await waitFor(() => expect(fake.requests).toHaveLength(1));
    act(() => chunk('Old half'));
    expect(ask().getByText('Old half')).toBeVisible();
    expect(live()).not.toHaveTextContent('Old half');
    act(() => {
      reset();
      chunk('Fresh ');
    });
    expect(ask().queryByText(/Old half/)).toBeNull();
    act(() => chunk('answer.'));
    await act(async () => g.open());
    expect(await ask().findByText('Fresh answer.')).toBeVisible();
  });

  it('follow-up questions send the earlier turns, and the stable context stays byte-identical, until "Clear"', async () => {
    fake.script({ value: '', deltas: ['First answer.'] }, { value: '', deltas: ['Second answer.'] }, { value: '', deltas: ['Third.'] });
    const { user } = await openAsk();
    await user.type(question(), 'One?{Enter}');
    await ask().findByText('First answer.');
    await user.type(question(), 'Two?{Enter}');
    await ask().findByText('Second answer.');
    const [a, b] = fake.requests;
    expect(b!.history).toEqual([
      { role: 'user', text: 'Asked while the writer was on the scene “High tide”:\nOne?' },
      { role: 'assistant', text: 'First answer.' },
    ]);
    expect(JSON.stringify(b!.stable)).toBe(JSON.stringify(a!.stable));
    expect(b!.instructions).toBe(a!.instructions);
    await user.click(ask().getByRole('button', { name: 'Clear' }));
    expect(ask().queryByText('First answer.')).toBeNull();
    expect(ask().getByText('Your questions and Claude’s answers will appear here.')).toBeVisible();
    await user.type(question(), 'Three?{Enter}');
    await ask().findByText('Third.');
    expect(fake.requests[2]!.history ?? []).toEqual([]);
  });

  it('follow-ups say which scene each earlier question was asked in', async () => {
    fake.script({ value: '', deltas: ['First.'] }, { value: '', deltas: ['Second.'] });
    const { user } = await openAsk();
    await user.type(question(), 'One?{Enter}');
    await ask().findByText('First.');
    expect(ask().getByText('About “High tide”')).toBeVisible();
    await user.type(question(), 'Two?{Enter}');
    await ask().findByText('Second.');
    expect(fake.requests[1]!.history![0]!.text).toBe('Asked while the writer was on the scene “High tide”:\nOne?');
  });

  it('while an answer streams, Ask is disabled and says why, in words a screen reader hears from the field too', async () => {
    const g = gate();
    fake.script({ value: '', deltas: ['Slow.'], gate: g.promise });
    const { user } = await openAsk();
    await user.type(question(), 'Q{Enter}');
    const askButton = ask().getByRole('button', { name: 'Ask' });
    await waitFor(() => expect(askButton).toBeDisabled());
    expect(askButton).toHaveAccessibleDescription('Claude is answering. Press Stop to end the answer.');
    expect(question()).toHaveAccessibleDescription(/Claude is answering\. Press Stop to end the answer\./);
    await act(async () => g.open());
    await ask().findByText('Slow.');
    expect(askButton).toBeEnabled();
  });

  it('when the answer ends while focus is on Stop, focus goes back to the question field', async () => {
    const g = gate();
    fake.script({ value: '', deltas: ['Done.'], gate: g.promise });
    const { user } = await openAsk();
    await user.type(question(), 'Q{Enter}');
    const stop = await ask().findByRole('button', { name: 'Stop' });
    act(() => stop.focus());
    await act(async () => g.open());
    await ask().findByText('Done.');
    expect(question()).toHaveFocus();
  });

  it('Shift+Enter makes a new line; Enter sends', async () => {
    fake.script({ value: '', deltas: ['Yes.'] });
    const { user } = await openAsk();
    await user.type(question(), 'Line one{Shift>}{Enter}{/Shift}line two');
    expect(question()).toHaveValue('Line one\nline two');
    expect(fake.requests).toHaveLength(0);
    await user.keyboard('{Enter}');
    await ask().findByText('Yes.');
    expect(fake.requests[0]!.volatile.endsWith('Line one\nline two')).toBe(true);
  });

  it('Stop aborts the stream and keeps what arrived, marked as stopped', async () => {
    const g = gate();
    let chunk!: (s: string) => void;
    let signal!: AbortSignal;
    fake.stream = async (req, onText) => {
      fake.requests.push(req);
      chunk = onText;
      signal = req.signal;
      await new Promise((_, reject) => {
        req.signal.addEventListener('abort', () => reject(new DOMException('cancelled', 'AbortError')));
        void g.promise;
      });
      throw new Error('unreachable');
    };
    const { user } = await openAsk();
    await user.type(question(), 'Tell me more{Enter}');
    await waitFor(() => expect(fake.requests).toHaveLength(1));
    act(() => chunk('The first half'));
    await user.click(ask().getByRole('button', { name: 'Stop' }));
    expect(signal.aborted).toBe(true);
    expect(await ask().findByText('The first half')).toBeVisible();
    expect(ask().getByText('Stopped.')).toBeVisible();
    expect(ask().queryByRole('button', { name: 'Stop' })).toBeNull();
    // A stopped answer is not sent back as an earlier turn.
    fake.stream = FakeAssistant.prototype.stream.bind(fake);
    fake.script({ value: '', deltas: ['Ok.'] });
    await user.type(question(), 'Again{Enter}');
    await ask().findByText('Ok.');
    expect(fake.requests[1]!.history ?? []).toEqual([]);
  });

  it('the answer is text only; nothing in the manuscript changes, and focus stays where the writer put it', async () => {
    fake.script({ value: '', deltas: ['Replace the quay with a pier.'] });
    const { user, editor } = await openAsk();
    await user.type(question(), 'Better word?{Enter}');
    await ask().findByText('Replace the quay with a pier.');
    expect(editor.getText()).toBe(BODY);
    expect(question()).toHaveFocus();
    expect(ask().queryByRole('button', { name: /insert/i })).toBeNull();
    await act(() => flushPendingSave());
    expect((await getStore().readScene(pid, sceneId)).body).toBe(BODY);
  });

  it('the question field does not take focus by itself, and typing in the text is never blocked while an answer streams', async () => {
    const g = gate();
    fake.script({ value: '', deltas: ['Slow.'], gate: g.promise });
    const { user, editor, box } = await openAsk();
    expect(question()).not.toHaveFocus();
    await user.type(question(), 'Q{Enter}');
    act(() => box.focus());
    typeAtEnd(editor, ' More.');
    expect(editor.getText()).toBe(`${BODY} More.`);
    await act(async () => g.open());
    await ask().findByText('Slow.');
    expect(box).toHaveFocus();
  });

  it.each([
    ['refused', 'Claude declined to answer this question.'],
    ['truncated', 'Claude’s answer was cut short.'],
    ['too-long', 'This scene is too long to ask about in one go.'],
    ['incomplete', 'Claude could not finish the answer. Try again.'],
    ['other', 'Claude could not answer. Try again.'],
    ['overloaded', `Asking is paused. ${STATUS_TEXT.overloaded}`],
    ['rate-limit', `Asking is paused. ${STATUS_TEXT['rate-limit']}`],
  ] as const)('a %s answer shows plain words, and the question goes back into the box', async (reason, text) => {
    fake.script({ fail: reason });
    const { user, editor } = await openAsk();
    await user.type(question(), 'Is this lost?{Enter}');
    expect(await ask().findByText(text)).toBeVisible();
    expect(question()).toHaveValue('Is this lost?');
    expect(ask().queryByText(/AssistantUnavailable|Error/)).toBeNull();
    typeAtEnd(editor, ' Still typing.');
    expect(editor.getText()).toBe(`${BODY} Still typing.`);
  });

  it('while Claude is busy, asking is held back with the reason shown, until the shared wait has passed', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      fake.script({ fail: 'overloaded', retryAfterMs: 1000 }, { value: '', deltas: ['Back.'] });
      const { user } = await openAsk();
      await user.type(question(), 'Q{Enter}');
      await ask().findByText(`Asking is paused. ${STATUS_TEXT.overloaded}`);
      expect(ask().getByRole('button', { name: 'Ask' })).toBeDisabled();
      await user.keyboard('{Enter}');
      expect(fake.requests).toHaveLength(1);
      await act(async () => {
        vi.advanceTimersByTime(31_000);
      });
      await waitFor(() => expect(ask().getByRole('button', { name: 'Ask' })).toBeEnabled());
      await user.click(ask().getByRole('button', { name: 'Ask' }));
      await ask().findByText('Back.');
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ['no-key', STATUS_TEXT['no-key']],
    ['off', STATUS_TEXT.off],
    ['offline', STATUS_TEXT.offline],
    ['locked', STATUS_TEXT.locked],
    ['bad-key', STATUS_TEXT['bad-key']],
  ] as const)('no request while the status is %s: sending is disabled and says why', async (status, text) => {
    const { user } = await openAsk();
    act(() => setAssistantStatus(status));
    await user.type(question(), 'Anyone?{Enter}');
    expect(ask().getByRole('button', { name: 'Ask' })).toBeDisabled();
    expect(ask().getByRole('button', { name: 'Check the whole book' })).toBeDisabled();
    expect(ask().getByRole('button', { name: 'Ask' })).toHaveAccessibleDescription(`Asking is paused. ${text}`);
    expect(ask().getByRole('button', { name: 'Check the whole book' })).toHaveAccessibleDescription(`Asking is paused. ${text}`);
    expect(fake.requests).toHaveLength(0);
    expect(fake.counted).toHaveLength(0);
    expect(question()).toHaveValue('Anyone?');
  });

  it('the conversation is not saved to storage, and is gone once the book is closed', async () => {
    fake.script({ value: '', deltas: ['A secret answer.'] });
    const { user } = await openAsk();
    await user.type(question(), 'A secret question?{Enter}');
    await ask().findByText('A secret answer.');
    await act(() => flushPendingSave());
    const everything = JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage });
    expect(everything).not.toContain('secret');
    const saved = await getStore().readScene(pid, sceneId);
    expect(JSON.stringify(saved)).not.toContain('secret');
    // Closing the book (back to all books) and opening it again, in the same running app.
    act(() => {
      location.hash = '#/';
    });
    await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Scene text' })).toBeNull());
    act(() => {
      location.hash = bookHref(pid, sceneId);
    });
    await findEditor();
    await user.click(screen.getByRole('tab', { name: 'Assistant' }));
    expect(ask().queryByText('A secret answer.')).toBeNull();
    expect(ask().getByText('Your questions and Claude’s answers will appear here.')).toBeVisible();
  });

  it('usage counts each request once, as the provider reported it', async () => {
    fake.script({ value: '', deltas: ['One.'], usage: { input: 100, output: 5 } });
    const { user } = await openAsk();
    await user.type(question(), 'Q{Enter}');
    await ask().findByText('One.');
    expect(getUsage()).toMatchObject({ input: 100, output: 5, requests: 1 });
  });
});

describe('Check the whole book', () => {
  const confirmGroup = () => ask().findByRole('group', { name: /This sends the whole book to Claude/ });

  it('first shows a local estimate, the model and the cost, and makes no request of any kind until confirmed', async () => {
    const { user } = await openAsk();
    await user.click(ask().getByRole('button', { name: 'Check the whole book' }));
    const confirm = await confirmGroup();
    // Every word sent: the scenes' headings, titles and synopses as well as their text.
    expect(confirm).toHaveTextContent('about 35 words');
    expect(confirm).not.toHaveTextContent('story bible');
    expect(confirm).toHaveTextContent(/about [\d,]+ tokens \(estimated\)/);
    expect(confirm).toHaveTextContent(DEFAULT_DEEP_MODEL);
    expect(confirm).toHaveTextContent(/(about \$[\d.]+|less than \$0\.01) to send, up to \$0\.3\d with the answer\./);
    expect(fake.counted).toHaveLength(0);
    expect(fake.requests).toHaveLength(0);
    // The writer asked here, so focus goes to the question being put to them.
    await waitFor(() => expect(confirm).toHaveFocus());
    await user.click(within(confirm).getByRole('button', { name: 'Cancel' }));
    expect(fake.counted).toHaveLength(0);
    expect(fake.requests).toHaveLength(0);
    expect(ask().queryByRole('group', { name: /This sends the whole book/ })).toBeNull();
  });

  it('Escape cancels the confirmation, and focus goes back to "Check the whole book"', async () => {
    const { user } = await openAsk();
    await user.click(ask().getByRole('button', { name: 'Check the whole book' }));
    const confirm = await confirmGroup();
    await waitFor(() => expect(confirm).toHaveFocus());
    await user.keyboard('{Escape}');
    expect(ask().queryByRole('group', { name: /This sends the whole book/ })).toBeNull();
    await waitFor(() => expect(ask().getByRole('button', { name: 'Check the whole book' })).toHaveFocus());
    expect(fake.counted).toHaveLength(0);
  });

  it('sends every scene’s full text in binder order, streamed, and lists findings by scene with links', async () => {
    fake.tokens = 50;
    const streamed = vi.spyOn(fake, 'stream');
    fake.script({
      value: {
        findings: [
          { scene: 2, note: 'Mara’s wall appears from nowhere.' },
          { scene: 1, note: 'The river level is never explained.' },
          { scene: 0, note: 'The book ends too soon.' },
        ],
      },
    });
    const { user, editor } = await openAsk();
    await user.click(ask().getByRole('button', { name: 'Check the whole book' }));
    await user.click(await ask().findByRole('button', { name: 'Send the whole book' }));
    await ask().findByText('The river level is never explained.');
    expect(streamed).toHaveBeenCalledTimes(1);
    const req = fake.requests[0]!;
    expect(req).toMatchObject({ model: 'deep', maxRetries: 0 });
    expect(req.schema).toBeDefined();
    expect(req.volatile.indexOf('The river dropped.')).toBeGreaterThan(-1);
    expect(req.volatile.indexOf('The river dropped.')).toBeLessThan(req.volatile.indexOf(BODY));
    // Counted exactly once, after the writer said yes, and exactly what was sent.
    expect(fake.counted).toHaveLength(1);
    expect(fake.counted[0]!.volatile).toBe(req.volatile);
    const first = ask().getByRole('link', { name: 'Scene 1: Low water' });
    expect(first).toHaveAttribute('href', bookHref(pid, firstId));
    expect(ask().getByRole('link', { name: 'Scene 2: High tide' })).toHaveAttribute('href', bookHref(pid, sceneId));
    expect(ask().getByText('The book as a whole')).toBeVisible();
    const items = ask().getAllByRole('heading', { level: 4 }).map((h) => h.textContent);
    expect(items).toEqual(['Scene 1: Low water', 'Scene 2: High tide', 'The book as a whole']);
    expect(editor.getText()).toBe(BODY);
    await waitFor(() => expect(live()).toHaveTextContent('Claude found 3 things to look at in the book.'));
  });

  it('the world’s rules are read again when the book is sent: a switch turned off meanwhile sends none, a card changed meanwhile goes as it is now', async () => {
    const store = getStore();
    const board = await store.createBoard(pid, 'Magic');
    const card = await store.createCard(pid, { boardId: board, title: 'Devourers', body: 'They eat salt.', x: 0, y: 0, state: 'settled' });
    await saveSettings({ assistant: { worldRules: 'on' } });
    fake.tokens = 50;
    fake.script({ value: { findings: [] } }, { value: { findings: [] } });
    const { user } = await openAsk();
    // The card changes after the confirmation opened: what goes is the card as it is when sent.
    await user.click(ask().getByRole('button', { name: 'Check the whole book' }));
    await confirmGroup();
    const { meta } = await store.readCard(pid, card);
    await store.writeCard(pid, meta, 'They eat iron now.');
    await useWorld.getState().load(pid);
    await user.click(ask().getByRole('button', { name: 'Send the whole book' }));
    await ask().findByText('Claude found nothing to point out in this book.');
    expect(fake.requests[0]!.stable.join('\n')).toContain('They eat iron now.');
    expect(fake.requests[0]!.stable.join('\n')).not.toContain('They eat salt.');
    // The switch goes off after the confirmation opened: no card goes.
    await user.click(ask().getByRole('button', { name: 'Check the whole book' }));
    await confirmGroup();
    await saveSettings({ assistant: { worldRules: 'off' } });
    await user.click(ask().getByRole('button', { name: 'Send the whole book' }));
    await waitFor(() => expect(fake.requests).toHaveLength(2));
    const second = JSON.stringify(fake.requests[1]);
    expect(second).not.toContain('Devourers');
    expect(second).not.toContain('They eat iron');
    expect(fake.requests[1]!.instructions).not.toContain('world’s rules');
  });

  it('a finding that names a rule shows it on a line of its own, and says when the rule is no longer on a board', async () => {
    const store = getStore();
    const board = await store.createBoard(pid, 'Magic');
    const card = await store.createCard(pid, { boardId: board, title: 'Devourers', body: 'They eat salt.', x: 0, y: 0, state: 'settled' });
    await saveSettings({ assistant: { worldRules: 'on' } });
    fake.tokens = 50;
    fake.script({ value: { findings: [{ scene: 2, note: 'A machine works magic here.', rule: 1 }] } });
    const { user } = await openAsk();
    await user.click(ask().getByRole('button', { name: 'Check the whole book' }));
    await user.click(await ask().findByRole('button', { name: 'Send the whole book' }));
    const text = await ask().findByText('A machine works magic here.');
    const item = text.closest('li')!;
    expect(text.tagName).toBe('P');
    const rule = within(item).getByText('Rule: Devourers');
    expect(rule.closest('p')).not.toBe(text);
    expect(rule.closest('p')).not.toBeNull();
    expect(within(item).getByRole('button', { name: 'Show the rule “Devourers”' })).toBeVisible();
    await store.trashCards(pid, [card]);
    await act(() => useWorld.getState().load(pid));
    expect(await within(item).findByText('This rule is no longer on a board.')).toBeVisible();
    expect(within(item).queryByRole('button', { name: 'Show the rule “Devourers”' })).toBeNull();
  });

  it('when the exact count is well above the estimate, the writer is asked again with the exact number', async () => {
    fake.tokens = 900;
    fake.script({ value: { findings: [] } });
    const { user } = await openAsk();
    await user.click(ask().getByRole('button', { name: 'Check the whole book' }));
    await user.click(await ask().findByRole('button', { name: 'Send the whole book' }));
    const again = await ask().findByRole('group', { name: /The exact count is higher than the estimate/ });
    expect(again).toHaveTextContent('about 900 tokens.');
    expect(fake.requests).toHaveLength(0);
    await user.click(within(again).getByRole('button', { name: 'Send the whole book' }));
    await ask().findByText('Claude found nothing to point out in this book.');
    expect(fake.counted).toHaveLength(1);
    expect(fake.requests).toHaveLength(1);
  });

  it('asked again after the count, the world’s rules changed since: counted again and asked again, never sent unseen', async () => {
    const store = getStore();
    const board = await store.createBoard(pid, 'Magic');
    const card = await store.createCard(pid, { boardId: board, title: 'Devourers', body: 'They eat salt.', x: 0, y: 0, state: 'settled' });
    await saveSettings({ assistant: { worldRules: 'on' } });
    fake.tokens = 900;
    fake.script({ value: { findings: [] } });
    const { user } = await openAsk();
    await user.click(ask().getByRole('button', { name: 'Check the whole book' }));
    await user.click(await ask().findByRole('button', { name: 'Send the whole book' }));
    const again = await ask().findByRole('group', { name: /The exact count is higher than the estimate/ });
    expect(fake.counted).toHaveLength(1);
    // A rule grows after the writer saw the count.
    const { meta } = await store.readCard(pid, card);
    await store.writeCard(pid, meta, `They eat salt. ${'And iron. '.repeat(40)}`);
    await useWorld.getState().load(pid);
    fake.tokens = 950;
    await user.click(within(again).getByRole('button', { name: 'Send the whole book' }));
    const third = await ask().findByRole('group', { name: /The exact count is higher than the estimate/ });
    expect(third).toHaveTextContent('about 950 tokens.');
    expect(fake.counted).toHaveLength(2);
    expect(fake.counted[1]!.stable.join('\n')).toContain('And iron.');
    expect(fake.requests).toHaveLength(0);
    // Nothing changed since: the next yes sends what was counted.
    await user.click(within(third).getByRole('button', { name: 'Send the whole book' }));
    await ask().findByText('Claude found nothing to point out in this book.');
    expect(fake.requests).toHaveLength(1);
    expect(fake.counted).toHaveLength(2);
    expect(fake.requests[0]!.stable.join('\n')).toContain('And iron.');
  });

  it('a book whose exact count is over the limit is refused with the limit, and nothing is sent', async () => {
    fake.tokens = 1001;
    const { user } = await openAsk();
    await user.click(ask().getByRole('button', { name: 'Check the whole book' }));
    await user.click(await ask().findByRole('button', { name: 'Send the whole book' }));
    expect(
      await ask().findByText('This book is too long to check in one go: about 1,001 tokens, and one request can take at most 1,000.'),
    ).toBeVisible();
    expect(fake.requests).toHaveLength(0);
  });

  it('a book whose estimate is over the limit is refused before anything is sent or counted', async () => {
    await addScene(getStore(), pid, null, 'Long', 'word '.repeat(800));
    const { user } = await openAsk();
    await user.click(ask().getByRole('button', { name: 'Check the whole book' }));
    expect(await ask().findByText(/^This book is too long to check in one go: about [\d,]+ tokens, and one request can take at most 1,000\.$/)).toBeVisible();
    expect(ask().queryByRole('button', { name: 'Send the whole book' })).toBeNull();
    expect(fake.counted).toHaveLength(0);
    expect(fake.requests).toHaveLength(0);
  });

  it('a failed exact count leaves the assistant status alone and sends on the estimate', async () => {
    fake.countFail = 'rate-limit';
    const g = gate();
    fake.script({ value: { findings: [] }, gate: g.promise });
    const { user } = await openAsk();
    await user.click(ask().getByRole('button', { name: 'Check the whole book' }));
    await user.click(await ask().findByRole('button', { name: 'Send the whole book' }));
    await waitFor(() => expect(fake.requests).toHaveLength(1));
    expect(getAssistantStatus()).toBe('ok');
    await act(async () => g.open());
    await ask().findByText('Claude found nothing to point out in this book.');
  });

  it('Stop cancels the check, the usage billed so far is still counted, and focus stays in the area', async () => {
    fake.tokens = 50;
    const g = gate();
    fake.script({ value: { findings: [] }, gate: g.promise, usageOnAbort: { input: 777 } });
    const { user } = await openAsk();
    await user.click(ask().getByRole('button', { name: 'Check the whole book' }));
    await user.click(await ask().findByRole('button', { name: 'Send the whole book' }));
    await waitFor(() => expect(fake.requests).toHaveLength(1));
    const area = ask().getByRole('group', { name: 'The whole book' });
    expect(area).toHaveFocus();
    await user.click(ask().getByRole('button', { name: 'Stop checking' }));
    expect(fake.requests[0]!.signal.aborted).toBe(true);
    expect(await ask().findByText('The check was stopped.')).toBeVisible();
    expect(getUsage().input).toBe(777);
    expect(area).toHaveFocus();
  });

  it('a refusal is said plainly', async () => {
    fake.tokens = 50;
    fake.script({ fail: 'refused' });
    const { user } = await openAsk();
    await user.click(ask().getByRole('button', { name: 'Check the whole book' }));
    await user.click(await ask().findByRole('button', { name: 'Send the whole book' }));
    expect(await ask().findByText('Claude declined to check this book.')).toBeVisible();
  });
});

describe('the story bible in questions and the whole-book check', () => {
  async function addEntry(title: string, aliases: string[], text: string) {
    const store = getStore();
    const meta = { ...(await store.createBibleEntry(pid, 'character', title)), aliases };
    await store.writeBibleEntry(pid, meta, text);
  }

  it('a question sends the entries named in the scene and not the others', async () => {
    await addEntry('Mara', [], 'The ferrywoman, born on the marsh.');
    await addEntry('Thorne', [], 'The harbour clerk.');
    fake.script({ value: 'Because.' });
    const { user } = await openAsk();
    await user.type(question(), 'Why?{Enter}');
    await waitFor(() => expect(fake.requests).toHaveLength(1));
    const stable = fake.requests[0]!.stable.join('\n');
    expect(stable).toContain('## Mara\nThe ferrywoman, born on the marsh.');
    expect(stable).not.toContain('harbour clerk');
  });

  it('the whole-book check sends every entry, and the estimate and the exact count include them', async () => {
    await addEntry('Mara', [], 'The ferrywoman, born on the marsh.');
    await addEntry('Thorne', [], 'The harbour clerk.');
    fake.script({ value: { findings: [] } });
    const { user } = await openAsk();
    await user.click(ask().getByRole('button', { name: 'Check the whole book' }));
    const confirm = await ask().findByRole('group', { name: /This sends the whole book to Claude/ });
    expect(confirm).toHaveTextContent(/about (?!35 )\d+ words/); // more than the scenes alone
    expect(confirm).toHaveTextContent('This sends the whole book to Claude (claude-opus-5-5), with your story bible: about');
    await user.click(within(confirm).getByRole('button', { name: 'Send the whole book' }));
    await ask().findByText('Claude found nothing to point out in this book.');
    for (const sent of [fake.counted[0]!, fake.requests[0]!]) {
      expect(sent.stable.join('\n')).toContain('The ferrywoman, born on the marsh.');
      expect(sent.stable.join('\n')).toContain('The harbour clerk.');
    }
  });

  it('with the book’s assistant off, no question or check can send a bible entry', async () => {
    await addEntry('Mara', [], 'The ferrywoman, born on the marsh.');
    await saveSettings({ perBook: { [pid]: { assistantOff: true } } });
    const read = vi.spyOn(getStore(), 'readBibleEntry');
    await openAsk();
    expect(ask().getByRole('button', { name: 'Check the whole book' })).toBeDisabled();
    expect(fake.requests).toHaveLength(0);
    expect(read).not.toHaveBeenCalled();
  });
});
