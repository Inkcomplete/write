// "Include the notes on this scene" in a screenplay (step 5b, Task 11b): it behaves as for a novel
// scene. Ticked, the open notes on the scene go with the question, quoting the script's own words;
// off, the request carries no note.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { addScene, findEditor, freshStore, openApp } from './testing';
import { getStore } from './store';
import { bookHref } from './router';
import { resetAssistantStoreForTests } from '../assistant/assistantStore';
import { resetFixMemoryForTests } from '../editor/fixPlugin';
import { resetContinueMemoryForTests } from '../editor/continuePlugin';
import { resetNotesMemoryForTests } from '../editor/notesPlugin';
import { resetKeyboardForTests } from '../editor/keyboard';
import { FakeAssistant } from '../assistant/fakeProvider';
import { setAssistant } from '../assistant/claudeProvider';
import { resetAssistantStatusForTests } from '../assistant/status';
import type { AssistantRequest } from '../assistant/types';
import { resetSettingsForTests, saveSettings } from '../settings/settings';
import { resetVaultForTests, setApiKey } from '../vault/vault';
import { fakePasskeys, TEST_API_KEY as KEY, TEST_PASSPHRASE as PASS } from '../vault/testing';
import { makeAnchor, plainTextOfFountain } from '../notes/anchor';
import type { NoteEvent, NoteTarget } from '../notes/types';

vi.mock('../vault/params', () => ({ PBKDF2_ITERATIONS: 1000 }));

const BODY = 'INT. DOCK - NIGHT\n\nRain hammers the boards.\n\nMARA\nLate again, and the tide is turning.\n';
const PLAIN = plainTextOfFountain(BODY);

let pid: string;
let sceneId: string;
let fake: FakeAssistant;

beforeEach(async () => {
  const store = await freshStore();
  pid = (await store.createProject('Harbour Lights', 'screenplay')).id;
  sceneId = await addScene(store, pid, null, 'Dock', BODY);
  localStorage.clear();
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
  await setApiKey(KEY, PASS);
  await saveSettings({ assistant: { fix: 'off', continue: 'off', notes: 'off' } });
});

afterEach(() => {
  cleanup();
  setAssistant(null);
  vi.restoreAllMocks();
});

async function put(e: Partial<NoteEvent> & Pick<NoteEvent, 'id' | 'kind' | 'note'>, at: string): Promise<void> {
  await getStore().addNoteEvent(pid, { source: 'writer', at, text: '', ...e });
}
const anchorOn = (quote: string): NoteTarget => {
  const i = PLAIN.indexOf(quote);
  return { kind: 'scene', id: sceneId, anchor: makeAnchor(PLAIN, i, i + quote.length) };
};

const panel = () => within(screen.getByRole('tabpanel', { name: 'Assistant' }));
const ask = () => within(panel().getByRole('region', { name: 'Ask Claude' }));
const box = () => ask().getByRole('checkbox', { name: 'Include the notes on this scene' });
const question = () => ask().getByRole('textbox', { name: 'Your question' });

async function askAndWait(user: ReturnType<typeof userEvent.setup>, q: string, answer: string): Promise<AssistantRequest> {
  fake.script({ value: '', deltas: [answer] });
  const before = fake.requests.length;
  await user.type(question(), `${q}{Enter}`);
  await waitFor(() => expect(fake.requests).toHaveLength(before + 1));
  await waitFor(() => expect(ask().getAllByText(answer).length).toBeGreaterThan(0));
  return fake.requests[before]!;
}

describe('Include the notes on this scene, in a screenplay', () => {
  it('off sends no note; ticked sends the scene’s open notes with the script’s words, after the scene and before the question', async () => {
    await put({ id: 'n0000tide001', kind: 'note', note: 'n0000tide001', target: anchorOn('the tide is turning'), on: 'x', text: 'POSTIT which tide' }, '2026-12-06T10:00:01Z');
    await put({ id: 'n0000whole01', kind: 'note', note: 'n0000whole01', target: { kind: 'scene', id: sceneId }, on: 'x', text: 'POSTIT too slow' }, '2026-12-06T10:00:02Z');
    const user = userEvent.setup();
    openApp(bookHref(pid, sceneId));
    await findEditor();
    await user.click(screen.getByRole('tab', { name: 'Assistant' }));
    await waitFor(() => expect(box()).toBeEnabled());
    expect(box()).not.toBeChecked();
    const off = await askAndWait(user, 'First?', 'First answer.');
    expect(JSON.stringify(off)).not.toContain('POSTIT');
    await user.click(box());
    const on = await askAndWait(user, 'Second?', 'Second answer.');
    const block = [
      '# Notes the writer left on this scene',
      'These are the writer’s own notes to themself: questions and reminders, not part of the story.',
      '- On the whole scene: POSTIT too slow',
      '- On “the tide is turning”: POSTIT which tide',
    ].join('\n');
    expect(on.volatile).toContain(`\n\n${block}\n\n# The writer’s question\nSecond?`);
    expect(on.volatile.indexOf(block)).toBeGreaterThan(on.volatile.indexOf('Late again, and the tide is turning.'));
    expect(on.stable).toEqual(off.stable);
    expect(ask().getByText(/^About \d+ words sent with this question, with 2 notes\.$/)).toBeVisible();
  });
});
