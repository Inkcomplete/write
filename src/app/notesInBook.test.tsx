// Notes and facts in the open book: the panel lists the notes, the margin marks them, nothing about
// them reaches the saved scene, and facts go through the scene draft like the writer's own edits.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { addScene, findEditor, freshStore, openApp } from './testing';
import { editCount, flushPendingSave } from './autosave';
import { getStore } from './store';
import { JOURNAL_PREFIX } from './unsavedJournal';
import { bookHref } from './router';
import { resetAssistantStoreForTests } from '../assistant/assistantStore';
import { resetFixMemoryForTests } from '../editor/fixPlugin';
import { resetContinueMemoryForTests } from '../editor/continuePlugin';
import { resetNotesMemoryForTests } from '../editor/notesPlugin';
import { resetKeyboardForTests } from '../editor/keyboard';
import { FakeAssistant, type FakeStep } from '../assistant/fakeProvider';
import { setAssistant } from '../assistant/claudeProvider';
import { resetAssistantStatusForTests } from '../assistant/status';
import { resetSettingsForTests, saveSettings } from '../settings/settings';
import { resetVaultForTests, setApiKey } from '../vault/vault';
import { fakePasskeys, TEST_API_KEY as KEY, TEST_PASSPHRASE as PASS } from '../vault/testing';

vi.mock('../vault/params', () => ({ PBKDF2_ITERATIONS: 1000 }));
vi.mock('../assistant/defaults', async (importOriginal) => {
  const real = await importOriginal<typeof import('../assistant/defaults')>();
  return { ...real, TIMINGS: { ...real.TIMINGS, notesIdleMs: 40 } };
});

const BODY =
  'The tide rose over the quay while Mara watched from the sea wall, her green eyes narrowed against the spray. Two boats broke loose.';

let pid: string;
let sceneId: string;
let fake: FakeAssistant;

beforeEach(async () => {
  const store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
  await addScene(store, pid, null, 'Low water', 'The river dropped.', { synopsis: 'The boats are stranded.' });
  sceneId = await addScene(store, pid, null, 'High tide', BODY, {
    facts: ['Old machine fact', 'Mara fears boats'],
    factsEdited: ['Mara fears boats'],
  });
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
  await setApiKey(KEY, PASS); // switches the assistant on
  await saveSettings({ assistant: { fix: 'off', continue: 'off', notes: 'on' } });
});

afterEach(() => {
  cleanup();
  setAssistant(null);
  vi.restoreAllMocks();
});

const panel = () => within(screen.getByRole('tabpanel', { name: 'Assistant' }));
const notesRegion = () => within(panel().getByRole('region', { name: 'Claude’s notes' }));
const live = () => screen.getByTestId('assistant-live');
const eyes = { quote: 'her green eyes', kind: 'continuity', note: 'Her eyes were grey in Low water.', suggestion: { find: 'green', replace: 'grey' } };
const answer = (notes: object[], facts: string[] = []): FakeStep => ({ value: { notes, facts } });

async function openNotes() {
  const user = userEvent.setup();
  openApp(bookHref(pid, sceneId));
  const found = await findEditor();
  await user.click(screen.getByRole('tab', { name: 'Assistant' }));
  return { user, ...found };
}

describe('notes in the book', () => {
  it('"Check this scene" sends the stable context and this scene, lists the notes, marks the margin, and announces only the count', async () => {
    fake.script(answer([eyes, { quote: 'Two boats broke loose.', kind: 'pacing', note: 'This could land harder.' }]));
    const { user, box, editor } = await openNotes();
    await user.click(notesRegion().getByRole('button', { name: 'Check this scene' }));
    await waitFor(() => expect(notesRegion().getAllByRole('listitem')).toHaveLength(2));
    const req = fake.requests[0]!;
    expect(req.model).toBe('deep');
    expect(req.stable.join('\n')).toContain('The boats are stranded.');
    expect(req.stable.join('\n')).not.toContain('The river dropped.');
    expect(req.volatile).toContain(BODY);
    expect(req.volatile).toContain('- Mara fears boats');
    // Claude's own facts from before go back after the breakpoint, so it keeps their wording.
    expect(req.volatile).toContain("Facts you listed for this scene before:\n- Old machine fact");
    expect(req.stable.join('\n')).not.toContain('Old machine fact');

    expect(notesRegion().getByText('Her eyes were grey in Low water.')).toBeVisible();
    expect(notesRegion().getByText('Continuity')).toBeVisible();
    expect(box.querySelector('.note-anchor')).toHaveTextContent('her green eyes');
    expect([...box.querySelectorAll('.note-marker')].map((m) => m.textContent)).toEqual(['1', '2']);
    await waitFor(() => expect(live()).toHaveTextContent('Claude left 2 notes on this scene.'));
    expect(live()).not.toHaveTextContent('grey');
    expect(editor.getText()).toBe(BODY);
  });

  it('sends the story bible entries named in the scene, and not the others', async () => {
    for (const [title, text] of [['Mara', 'The ferrywoman.'], ['Thorne', 'The harbour clerk.']] as const) {
      const meta = await getStore().createBibleEntry(pid, 'character', title);
      await getStore().writeBibleEntry(pid, meta, text);
    }
    fake.script(answer([]));
    const { user } = await openNotes();
    await user.click(notesRegion().getByRole('button', { name: 'Check this scene' }));
    await waitFor(() => expect(fake.requests).toHaveLength(1));
    expect(fake.requests[0]!.stable.join('\n')).toContain('## Mara\nThe ferrywoman.');
    expect(fake.requests[0]!.stable.join('\n')).not.toContain('harbour clerk');
  });

  it('reads no bible entry while Notes is off', async () => {
    const meta = await getStore().createBibleEntry(pid, 'character', 'Mara');
    await getStore().writeBibleEntry(pid, meta, 'The ferrywoman.');
    await saveSettings({ assistant: { notes: 'off' } });
    const read = vi.spyOn(getStore(), 'readBibleEntry');
    await openNotes();
    await new Promise((r) => setTimeout(r, 100));
    expect(fake.requests).toHaveLength(0);
    expect(read).not.toHaveBeenCalled();
  });

  it('notes are per device and are not written to the scene file, the journal or the word count', async () => {
    fake.script(answer([eyes]));
    const { user } = await openNotes();
    await user.click(notesRegion().getByRole('button', { name: 'Check this scene' }));
    await notesRegion().findByText('Her eyes were grey in Low water.');
    await act(() => flushPendingSave());
    const saved = await getStore().readScene(pid, sceneId);
    expect(saved.body).toBe(BODY);
    expect(JSON.stringify(saved)).not.toContain('Her eyes were grey');
    expect(localStorage.getItem(`${JOURNAL_PREFIX}${pid}/${sceneId}`) ?? '').not.toContain('Her eyes were grey');
    expect(document.querySelector('.scene-header')).toHaveTextContent('24 words');
  });

  it('the note’s button applies its suggestion as one ordinary edit: journalled and saved like typing', async () => {
    fake.script(answer([eyes]));
    const { user, editor } = await openNotes();
    await user.click(notesRegion().getByRole('button', { name: 'Check this scene' }));
    await user.click(await notesRegion().findByRole('button', { name: 'Apply note 1: “green” to “grey”' }));
    expect(editor.getText()).toBe(BODY.replace('green', 'grey'));
    expect(localStorage.getItem(`${JOURNAL_PREFIX}${pid}/${sceneId}`)).toContain('her grey eyes');
    await act(() => flushPendingSave());
    expect((await getStore().readScene(pid, sceneId)).body).toBe(BODY.replace('green', 'grey'));
    await waitFor(() => expect(notesRegion().getByText('No notes on this scene yet.')).toHaveFocus());
  });

  it('a changed passage: the row says so exactly and offers no button', async () => {
    fake.script(answer([eyes]));
    const { user, editor } = await openNotes();
    await user.click(notesRegion().getByRole('button', { name: 'Check this scene' }));
    await notesRegion().findByRole('button', { name: 'Apply note 1: “green” to “grey”' });
    act(() => {
      editor.commands.insertContentAt(BODY.indexOf('green') + 1, 'pale ');
    });
    expect(notesRegion().getByText('This text has changed since the note.')).toBeVisible();
    expect(notesRegion().queryByRole('button', { name: /Apply note 1/ })).toBeNull();
    expect(notesRegion().queryByRole('button', { name: /Show in text/ })).toBeNull();
  });

  it('a suggestion that only removes words says so in its button’s name', async () => {
    fake.script(answer([{ ...eyes, note: 'One adjective too many.', suggestion: { find: 'green ', replace: '' } }]));
    const { user, editor } = await openNotes();
    await user.click(notesRegion().getByRole('button', { name: 'Check this scene' }));
    await user.click(await notesRegion().findByRole('button', { name: 'Apply note 1: remove “green ”' }));
    expect(editor.getText()).toBe(BODY.replace('green ', ''));
  });

  it('"Check this scene" says it is busy while a check is on its way, and does nothing more', async () => {
    let release!: () => void;
    fake.script({ ...answer([]), gate: new Promise<void>((r) => (release = r)) }, answer([]));
    const { user } = await openNotes();
    const check = notesRegion().getByRole('button', { name: 'Check this scene' });
    expect(check).not.toHaveAttribute('aria-disabled');
    await user.click(check);
    await waitFor(() => expect(check).toHaveAttribute('aria-disabled', 'true'));
    await user.click(check);
    expect(fake.requests).toHaveLength(1);
    release();
    await waitFor(() => expect(check).not.toHaveAttribute('aria-disabled'));
  });

  it('each note is reachable by keyboard; Show moves the caret to its passage; Dismiss removes it and its mark', async () => {
    fake.script(answer([eyes]));
    const { user, box, editor } = await openNotes();
    await user.click(notesRegion().getByRole('button', { name: 'Check this scene' }));
    const show = await notesRegion().findByRole('button', { name: 'Show in text: note 1' });
    const caret = editor.state.selection.head;
    expect(editor.state.selection.head).toBe(caret); // nothing moved by itself
    show.focus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(box).toHaveFocus());
    expect(editor.state.selection.from).toBe(BODY.indexOf('her green eyes') + 1);
    await user.click(notesRegion().getByRole('button', { name: 'Dismiss note 1' }));
    expect(notesRegion().getByText('No notes on this scene yet.')).toBeVisible();
    expect(box.querySelector('.note-anchor')).toBeNull();
    expect(box.querySelector('.note-marker')).toBeNull();
  });

  it('returned facts replace the scene’s machine-written facts but keep facts the writer added or edited; saved like the writer’s edits', async () => {
    fake.script(answer([], ['The quay floods at high tide', 'mara fears boats']));
    const { user } = await openNotes();
    await user.click(notesRegion().getByRole('button', { name: 'Check this scene' }));
    await waitFor(() => expect(localStorage.getItem(`${JOURNAL_PREFIX}${pid}/${sceneId}`) ?? '').toContain('The quay floods at high tide'));
    await act(() => flushPendingSave());
    const saved = await getStore().readScene(pid, sceneId);
    expect(saved.meta.facts).toEqual(['The quay floods at high tide', 'Mara fears boats']);
    expect(saved.meta.factsEdited).toEqual(['Mara fears boats']);
    expect(saved.body).toBe(BODY);
    await user.click(screen.getByRole('tab', { name: 'Scene card' }));
    expect(screen.getByRole('textbox', { name: 'Fact 1' })).toHaveValue('The quay floods at high tide');
  });

  it('facts wait while the writer is editing a fact, then keep that fact', async () => {
    let release!: () => void;
    fake.script({ ...answer([], ['New machine fact']), gate: new Promise<void>((r) => (release = r)) });
    const { user } = await openNotes();
    await user.click(notesRegion().getByRole('button', { name: 'Check this scene' }));
    await waitFor(() => expect(fake.requests).toHaveLength(1));
    await user.click(screen.getByRole('tab', { name: 'Scene card' }));
    const first = screen.getByRole('textbox', { name: 'Fact 1' });
    await user.type(first, ' too');
    // The answer comes while focus is in the facts.
    release();
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.getByRole('textbox', { name: 'Fact 1' })).toHaveValue('Old machine fact too');
    expect(screen.getByRole('textbox', { name: 'Fact 2' })).toHaveValue('Mara fears boats');
    await user.click(screen.getByRole('textbox', { name: 'Scene title' }));
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Fact 3' })).toHaveValue('New machine fact'));
    expect(screen.getByRole('textbox', { name: 'Fact 1' })).toHaveValue('Old machine fact too');
  });

  it('runs by itself after the scene is idle and changed, and a scene switch drops a late answer', async () => {
    let release!: () => void;
    fake.script({ ...answer([eyes], ['Late fact']), gate: new Promise<void>((r) => (release = r)) });
    const other = await addScene(getStore(), pid, null, 'Slack water', 'Nothing moved on the river that night, not a boat, not a bird.');
    const { editor } = await openNotes();
    act(() => {
      editor.commands.setTextSelection(editor.state.doc.content.size - 1);
      editor.commands.insertContent(' Then it rained.'.repeat(20));
    });
    await waitFor(() => expect(fake.requests).toHaveLength(1));
    const signal = fake.requests[0]!.signal;
    act(() => {
      location.hash = bookHref(pid, other);
    });
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Scene text' })).toHaveTextContent('Nothing moved'));
    expect(signal.aborted).toBe(true);
    release();
    await new Promise((r) => setTimeout(r, 50));
    expect(notesRegion().getByText('No notes on this scene yet.')).toBeVisible();
    await act(() => flushPendingSave());
    expect((await getStore().readScene(pid, other)).meta.facts).toEqual([]);
    expect((await getStore().readScene(pid, sceneId)).meta.facts).not.toContain('Late fact');
  });

  it('the same facts again change nothing: no edit, no journal, no save', async () => {
    fake.script(answer([], ['Old machine fact']));
    const { user } = await openNotes();
    const before = editCount();
    await user.click(notesRegion().getByRole('button', { name: 'Check this scene' }));
    await waitFor(() => expect(fake.requests).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 50));
    expect(editCount()).toBe(before);
    expect(localStorage.getItem(`${JOURNAL_PREFIX}${pid}/${sceneId}`)).toBeNull();
  });

  it('a fact the writer deleted is never added back by Claude', async () => {
    fake.script(answer([], ['Old machine fact', 'The quay floods']));
    const { user } = await openNotes();
    await user.click(screen.getByRole('tab', { name: 'Scene card' }));
    await user.click(screen.getByRole('button', { name: 'Remove fact 1' }));
    expect(screen.getByRole('textbox', { name: 'Fact 1' })).toHaveValue('Mara fears boats');
    await user.click(screen.getByRole('tab', { name: 'Assistant' }));
    await user.click(notesRegion().getByRole('button', { name: 'Check this scene' }));
    await waitFor(() => expect(localStorage.getItem(`${JOURNAL_PREFIX}${pid}/${sceneId}`) ?? '').toContain('The quay floods'));
    await act(() => flushPendingSave());
    expect((await getStore().readScene(pid, sceneId)).meta.facts).toEqual(['Mara fears boats', 'The quay floods']);
  });

  it('a refusal shows the exact sentence in the panel and changes nothing else', async () => {
    fake.script({ fail: 'refused' });
    const { user, editor } = await openNotes();
    await user.click(notesRegion().getByRole('button', { name: 'Check this scene' }));
    expect(await notesRegion().findByText('Claude declined to comment on this scene.')).toBeVisible();
    expect(editor.getText()).toBe(BODY);
    await act(() => flushPendingSave());
    expect((await getStore().readScene(pid, sceneId)).meta.facts).toEqual(['Old machine fact', 'Mara fears boats']);
  });

  it('with Notes off the panel offers no "Check this scene"', async () => {
    await saveSettings({ assistant: { notes: 'off' } });
    await openNotes();
    expect(notesRegion().queryByRole('button', { name: 'Check this scene' })).toBeNull();
  });
});
