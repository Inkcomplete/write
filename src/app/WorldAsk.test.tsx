// Ask Claude on a card (Task 10; Review Focus 4), with the fake provider: nothing goes unless a key
// is saved, the book's assistant is on and "Questions about your world" is on; the answer streams,
// Stop ends it, it never changes the card; "What is sent" lists exactly the request's cards; Keep as
// a card makes a linked Idea card, and Ctrl+Z takes it away.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { freshStore, openApp } from './testing';
import { flushPendingSave } from './autosave';
import { worldHref } from './router';
import { rememberWorldView } from './worldViewMemory';
import { cardPlacingPath, cardTextPath } from '../project/paths';
import { buildWorld } from '../world/model';
import { carriesPicture } from '../project/pictures';
import type { ProjectStore } from '../store/projectStore';
import { FakeAssistant } from '../assistant/fakeProvider';
import { setAssistant } from '../assistant/claudeProvider';
import { resetAssistantStatusForTests } from '../assistant/status';
import { resetAssistantStoreForTests } from '../assistant/assistantStore';
import { ASK_LIMITS } from '../assistant/defaults';
import { WORLD_ASK_TEXT } from '../assistant/prompts';
import { resetSettingsForTests, saveSettings } from '../settings/settings';
import { resetVaultForTests, setApiKey } from '../vault/vault';
import { fakePasskeys, TEST_API_KEY as KEY, TEST_PASSPHRASE as PASS } from '../vault/testing';

vi.mock('../vault/params', () => ({ PBKDF2_ITERATIONS: 1000 }));
vi.mock('../sync/syncScheduler', async (importOriginal) => ({ ...(await importOriginal<typeof import('../sync/syncScheduler')>()), requestSync: vi.fn() }));

let store: ProjectStore;
let pid: string;
let magic: string;
let multiverse: string;
let dev: string;
let empt: string;
let fake: FakeAssistant;

beforeEach(async () => {
  localStorage.clear();
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
  magic = await store.createBoard(pid, 'Magic');
  multiverse = await store.createBoard(pid, 'Multiverse');
  dev = await store.createCard(pid, { boardId: magic, title: 'Devourers', body: 'They eat salt.', x: 80, y: 80, state: 'settled' });
  empt = await store.createCard(pid, { boardId: multiverse, title: 'The Emptiness', body: 'Where hunger ends.', x: 80, y: 80 });
  await store.setLine(pid, dev, empt, { label: 'feeds' });
  rememberWorldView(pid, { mode: 'outline', boardId: magic });
  await resetSettingsForTests();
  await resetVaultForTests({ passkeys: fakePasskeys() });
  resetAssistantStatusForTests();
  resetAssistantStoreForTests();
  fake = new FakeAssistant();
  setAssistant(fake);
  await setApiKey(KEY, PASS);
  await saveSettings({ assistant: { fix: 'off', continue: 'off', notes: 'off', worldRules: 'off', worldAsk: 'on' } });
});

afterEach(async () => {
  cleanup();
  await flushPendingSave();
  setAssistant(null);
  vi.restoreAllMocks();
  localStorage.clear();
});

const world = async () => buildWorld(await store.worldFiles(pid));
const fileText = async (path: string) => (await store.db.files.get([pid, path]))?.text;

async function openAsk(title = 'Devourers') {
  openApp(worldHref(pid));
  const outline = await screen.findByRole('region', { name: 'Outline' });
  await userEvent.click(await within(outline).findByRole('button', { name: new RegExp(`^${title}`) }));
  const panel = await screen.findByRole('region', { name: 'Card' });
  await within(panel).findByRole('textbox', { name: 'Card text' });
  return within(await within(panel).findByRole('region', { name: 'Ask Claude' }));
}

describe('Ask Claude on a card, when it cannot be used', () => {
  it('with the switch off nothing is sent and the sentence says how to switch it on', async () => {
    await saveSettings({ assistant: { worldAsk: 'off' } });
    const ask = await openAsk();
    expect(await ask.findByText('Asking about a card is off. Switch on “Questions about your world” in Settings.')).toBeVisible();
    expect(ask.queryByRole('button', { name: 'What does this contradict?' })).toBeNull();
    expect(ask.queryByRole('button', { name: 'Ask' })).toBeNull();
    expect(fake.requests).toHaveLength(0);
  });

  it('with no key nothing is sent and the sentence says to add one', async () => {
    await resetVaultForTests({ passkeys: fakePasskeys() });
    const ask = await openAsk();
    expect(await ask.findByText('Add a Claude API key in Settings to ask about a card.')).toBeVisible();
    expect(ask.queryByRole('button', { name: 'What does this contradict?' })).toBeNull();
    expect(fake.requests).toHaveLength(0);
  });

  it('with the book’s assistant off nothing is sent and the sentence says so', async () => {
    await saveSettings({ perBook: { [pid]: { assistantOff: true } } });
    const ask = await openAsk();
    expect(await ask.findByText('The assistant is off for this book.')).toBeVisible();
    expect(ask.queryByRole('button', { name: 'What does this contradict?' })).toBeNull();
    expect(fake.requests).toHaveLength(0);
  });
});

describe('Ask Claude on a card', () => {
  it('a ready question streams its answer and Stop ends it', async () => {
    let chunk!: (s: string) => void;
    let signal!: AbortSignal;
    fake.stream = async (req, onText) => {
      fake.requests.push(req);
      chunk = onText;
      signal = req.signal;
      await new Promise((_, reject) => req.signal.addEventListener('abort', () => reject(new DOMException('cancelled', 'AbortError'))));
      throw new Error('unreachable');
    };
    const ask = await openAsk();
    expect(ask.getAllByRole('button').slice(0, 3).map((b) => b.textContent)).toEqual(['What does this contradict?', 'What is missing here?', 'What follows from this?']);
    await userEvent.click(ask.getByRole('button', { name: 'What does this contradict?' }));
    await waitFor(() => expect(fake.requests).toHaveLength(1));
    const req = fake.requests[0]!;
    expect(req).toMatchObject({ model: 'deep', instructions: WORLD_ASK_TEXT.instructions, maxTokens: ASK_LIMITS.maxTokens, maxRetries: 0 });
    expect(req.volatile.endsWith('# The writer’s question\nWhat does this contradict?')).toBe(true);
    // One question at a time.
    expect(ask.getByRole('button', { name: 'What is missing here?' })).toBeDisabled();
    act(() => chunk('Salt is not '));
    const answer = ask.getByRole('region', { name: 'Claude’s answer' });
    expect(await within(answer).findByText('Salt is not')).toBeVisible();
    await userEvent.click(ask.getByRole('button', { name: 'Stop' }));
    expect(signal.aborted).toBe(true);
    expect(await ask.findByText('Stopped.')).toBeVisible();
    expect(within(answer).getByText('Salt is not')).toBeVisible();
    expect(ask.queryByRole('button', { name: 'Stop' })).toBeNull();
    expect(ask.queryByRole('button', { name: 'Keep as a card' })).toBeNull();
  });

  it('Enter pressed twice sends one question, and Stop stops it', async () => {
    let signal!: AbortSignal;
    fake.stream = async (req) => {
      fake.requests.push(req);
      signal = req.signal;
      await new Promise((_, reject) => req.signal.addEventListener('abort', () => reject(new DOMException('cancelled', 'AbortError'))));
      throw new Error('unreachable');
    };
    const ask = await openAsk();
    const field = ask.getByRole('textbox', { name: 'Your own question' });
    await userEvent.type(field, 'Why salt?');
    fireEvent.keyDown(field, { key: 'Enter' });
    fireEvent.keyDown(field, { key: 'Enter' });
    await userEvent.click(await ask.findByRole('button', { name: 'Stop' }));
    expect(await ask.findByText('Stopped.')).toBeVisible();
    expect(fake.requests).toHaveLength(1);
    expect(signal.aborted).toBe(true);
    expect(ask.queryByRole('button', { name: 'Stop' })).toBeNull();
  });

  it('the answer is text, never HTML', async () => {
    fake.script({ value: '', deltas: ['<b>bold</b> <img src=x onerror=alert(1)>'] });
    const ask = await openAsk();
    await userEvent.type(ask.getByRole('textbox', { name: 'Your own question' }), 'Is it safe?{Enter}');
    const answer = ask.getByRole('region', { name: 'Claude’s answer' });
    expect(await within(answer).findByText('<b>bold</b> <img src=x onerror=alert(1)>')).toBeVisible();
    expect(answer.querySelector('b, img')).toBeNull();
    expect(fake.requests[0]!.volatile.endsWith('# The writer’s question\nIs it safe?')).toBe(true);
  });

  it('What is sent lists exactly the titles in the request', async () => {
    const law = await store.createCard(pid, { boardId: magic, title: 'The Law', body: 'No iron at sea.', x: 600, y: 600, state: 'settled' });
    await store.createCard(pid, { boardId: magic, title: 'Far Shore', body: 'An idea, far away.', x: 900, y: 600 });
    void law;
    fake.script({ value: '', deltas: ['Nothing.'] });
    const ask = await openAsk();
    await userEvent.click(ask.getByRole('button', { name: 'What is missing here?' }));
    await ask.findByText('Nothing.');
    const req = fake.requests[0]!;
    const headings = (text: string) => [...text.matchAll(/^## (?:\[\d+\] )?(.+?) \(board: /gm)].map((m) => m[1]);
    const [asked, ...near] = headings(req.volatile);
    const settled = req.stable.flatMap(headings);
    expect([asked, near, settled]).toEqual(['Devourers', ['The Emptiness'], ['The Law']]);
    await userEvent.click(ask.getByText('What is sent'));
    expect(ask.getByText('Sent with a question: this card, 1 card one line away and 1 settled card.')).toBeVisible();
    const list = (name: string) => within(ask.getByRole('list', { name })).getAllByRole('listitem').map((li) => li.textContent);
    expect(list('This card')).toEqual([asked]);
    expect(list('Cards one line away')).toEqual(near);
    expect(list('Settled cards')).toEqual(settled);
    expect(JSON.stringify(req)).not.toContain('Far Shore');
  });

  it('What is sent can be read before asking, and opening it sends nothing', async () => {
    await store.createCard(pid, { boardId: magic, title: 'The Law', body: 'No iron at sea.', x: 600, y: 600, state: 'settled' });
    const ask = await openAsk();
    await userEvent.click(await ask.findByText('What is sent'));
    expect(await ask.findByText('Sent with a question: this card, 1 card one line away and 1 settled card.')).toBeVisible();
    const list = (name: string) => within(ask.getByRole('list', { name })).getAllByRole('listitem').map((li) => li.textContent);
    expect(list('This card')).toEqual(['Devourers']);
    expect(list('Cards one line away')).toEqual(['The Emptiness']);
    expect(list('Settled cards')).toEqual(['The Law']);
    expect(fake.requests).toHaveLength(0);
    expect(fake.counted).toHaveLength(0);
  });

  it('with the switch off there is no What is sent', async () => {
    await saveSettings({ assistant: { worldAsk: 'off' } });
    const ask = await openAsk();
    await ask.findByText('Asking about a card is off. Switch on “Questions about your world” in Settings.');
    expect(ask.queryByText('What is sent')).toBeNull();
  });

  it('the answer never changes the card', async () => {
    const text = await fileText(cardTextPath(dev));
    const placing = await fileText(cardPlacingPath(dev));
    fake.script({ value: '', deltas: ['Change the card to say iron.'] });
    const ask = await openAsk();
    await userEvent.click(ask.getByRole('button', { name: 'What follows from this?' }));
    await ask.findByText('Change the card to say iron.');
    await flushPendingSave();
    expect(await fileText(cardTextPath(dev))).toBe(text);
    expect(await fileText(cardPlacingPath(dev))).toBe(placing);
  });

  it('Keep as a card makes an Idea card with the answer, linked to the card that was asked about, and Ctrl+Z takes it away', async () => {
    const text = await fileText(cardTextPath(dev));
    const placing = await fileText(cardPlacingPath(dev));
    fake.script({ value: '', deltas: ['Salt and hunger ', 'cannot both be true.'] });
    const ask = await openAsk();
    await userEvent.click(ask.getByRole('button', { name: 'What does this contradict?' }));
    await userEvent.click(await ask.findByRole('button', { name: 'Keep as a card' }));
    const said = await ask.findByText('Kept as a card, linked to “Devourers”.');
    await waitFor(() => expect(said).toHaveFocus());
    expect(ask.queryByRole('button', { name: 'Keep as a card' })).toBeNull();
    const w = await world();
    const kept = [...w.cards.values()].find((c) => c.title === 'Claude on “Devourers”: What does this contradict?')!;
    expect(kept).toMatchObject({ body: 'Salt and hunger cannot both be true.', boardId: magic, state: 'idea', bin: 'no', x: 80 + 260 + 60, y: 80 });
    expect(w.lines).toContainEqual({ from: kept.id, to: dev, label: 'about' });
    // The card asked about is never changed.
    expect(await fileText(cardTextPath(dev))).toBe(text);
    expect(await fileText(cardPlacingPath(dev))).toBe(placing);
    await userEvent.keyboard('{Control>}z{/Control}');
    await waitFor(async () => expect((await world()).cards.get(kept.id)!.bin).toBe('trash'));
    await userEvent.keyboard('{Shift>}{Control>}z{/Control}{/Shift}');
    await waitFor(async () => expect((await world()).cards.get(kept.id)!.bin).toBe('no'));
    expect((await world()).lines).toContainEqual({ from: kept.id, to: dev, label: 'about' });
  });

  it('Keep as a card goes below a card in the way, and its undo is refused once the new card was edited', async () => {
    await store.createCard(pid, { boardId: magic, title: 'In the way', x: 80 + 260 + 60 + 20, y: 90 });
    fake.script({ value: '', deltas: ['An answer.'] });
    const ask = await openAsk();
    await userEvent.click(ask.getByRole('button', { name: 'What does this contradict?' }));
    await userEvent.click(await ask.findByRole('button', { name: 'Keep as a card' }));
    const said = await ask.findByText('Kept as a card, linked to “Devourers”.');
    await waitFor(() => expect(said).toHaveFocus());
    const kept = [...(await world()).cards.values()].find((c) => c.title.startsWith('Claude on'))!;
    expect({ x: kept.x, y: kept.y }).toEqual({ x: 400, y: 80 + 280 });
    await store.writeCard(pid, { id: kept.id, title: kept.title, updated: '' }, 'My own words now.');
    await userEvent.keyboard('{Control>}z{/Control}');
    expect(await screen.findByText('That could not be undone.')).toBeVisible();
    expect((await world()).cards.get(kept.id)!.bin).toBe('no');
  });

  it('Keep as a card pressed twice quickly makes one card and one undo step', async () => {
    fake.script({ value: '', deltas: ['Once.'] });
    const ask = await openAsk();
    await userEvent.click(ask.getByRole('button', { name: 'What does this contradict?' }));
    const keep = await ask.findByRole('button', { name: 'Keep as a card' });
    fireEvent.click(keep);
    fireEvent.click(keep);
    const said = await ask.findByText('Kept as a card, linked to “Devourers”.');
    await waitFor(() => expect(said).toHaveFocus());
    const made = [...(await world()).cards.values()].filter((c) => c.title.startsWith('Claude on'));
    expect(made).toHaveLength(1);
    await userEvent.keyboard('{Control>}z{/Control}');
    await waitFor(async () => expect((await world()).cards.get(made[0]!.id)!.bin).toBe('trash'));
    await userEvent.keyboard('{Control>}z{/Control}');
    expect(await screen.findByText('Nothing to undo.')).toBeVisible();
  });

  it('an answer that quotes a picture is kept with the marker as plain text', async () => {
    fake.script({ value: '', deltas: ['It shows [picture: A heron] and ![x](images/abcdefabcdef.jpg).'] });
    const ask = await openAsk();
    await userEvent.click(ask.getByRole('button', { name: 'What does this contradict?' }));
    await userEvent.click(await ask.findByRole('button', { name: 'Keep as a card' }));
    await ask.findByText('Kept as a card, linked to “Devourers”.');
    const kept = [...(await world()).cards.values()].find((c) => c.title.startsWith('Claude on'))!;
    expect(kept.body).toContain('(picture: A heron)');
    expect(carriesPicture(kept.body)).toBe(false);
  });

  it('over the input limit the request is not sent', async () => {
    await store.writeCard(pid, { id: empt, title: 'The Emptiness', updated: '' }, 'é'.repeat(ASK_LIMITS.maxInputTokens + 1));
    const ask = await openAsk();
    await userEvent.click(ask.getByRole('button', { name: 'What does this contradict?' }));
    expect(await ask.findByText('This card and the cards linked to it are too long to ask about in one go.')).toBeVisible();
    expect(fake.requests).toHaveLength(0);
    expect(ask.queryByRole('region', { name: 'Claude’s answer' })).toBeNull();
  });

  it('the rules switch being off does not stop the settled cards going with a card question', async () => {
    await store.createCard(pid, { boardId: multiverse, title: 'The Law', body: 'No iron at sea.', x: 600, y: 600, state: 'settled' });
    fake.script({ value: '', deltas: ['Yes.'] });
    const ask = await openAsk();
    await userEvent.click(ask.getByRole('button', { name: 'What does this contradict?' }));
    await ask.findByText('Yes.');
    expect(fake.requests[0]!.stable).toEqual([
      ['# The world’s rules: the writer’s settled world-building cards', '', '## [1] The Law (board: Multiverse)', 'No iron at sea.'].join('\n'),
    ]);
  });

  it('the latest typed text of the card is what is sent', async () => {
    fake.script({ value: '', deltas: ['Ok.'] });
    const ask = await openAsk();
    const panel = within(screen.getByRole('region', { name: 'Card' }));
    const title = panel.getByRole('textbox', { name: 'Title' });
    await userEvent.type(title, ' of Salt');
    await userEvent.click(ask.getByRole('button', { name: 'What does this contradict?' }));
    await ask.findByText('Ok.');
    expect(fake.requests[0]!.volatile).toContain('## Devourers of Salt (board: Magic; settled)');
  });
});
