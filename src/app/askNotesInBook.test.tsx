// The writer's notes (post-its) and Claude, in the open book (step 5b Task 10, constraint 5, F2,
// F18, F25, F39): notes go only with a question, only when "Include the notes on this scene" is
// ticked; with the box off the request is the same bytes as in a book without notes; no other
// request ever carries them; and Claude's notes can be kept as notes.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { strFromU8, unzipSync } from 'fflate';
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
import { loadSettings, resetSettingsForTests, saveSettings, settingsDb, settingsFile } from '../settings/settings';
import { resetVaultForTests, setApiKey } from '../vault/vault';
import { fakePasskeys, TEST_API_KEY as KEY, TEST_PASSPHRASE as PASS } from '../vault/testing';
import { exportZip } from '../io/zip';
import { makeAnchor } from '../notes/anchor';
import { parseNoteFile } from '../notes/noteFile';
import { setNoteName } from '../notes/noteName';
import { ASK_NOTES_KEY_PREFIX } from '../notes/askNotes';
import type { NoteEvent, NoteTarget } from '../notes/types';

vi.mock('../vault/params', () => ({ PBKDF2_ITERATIONS: 1000 }));
vi.mock('../assistant/defaults', async (importOriginal) => {
  const real = await importOriginal<typeof import('../assistant/defaults')>();
  return { ...real, TIMINGS: { ...real.TIMINGS, fixIdleMs: 30, continueIdleMs: 30, notesIdleMs: 40 } };
});

const BODY = 'At midnight the lighthouse was dark when Mara reached the gallery. The wind came off the sea and the rail sang.\n\nShe counted the boats.';
const PLAIN = 'At midnight the lighthouse was dark when Mara reached the gallery. The wind came off the sea and the rail sang.\nShe counted the boats.';
/** Every note text in the book: none may reach a request unless the box is ticked for a question. */
const NOTE_TEXTS = ['POSTIT whole scene', 'POSTIT the same night', 'POSTIT check the moon', 'POSTIT which boats', 'POSTIT resolved', 'POSTIT trashed', 'POSTIT other scene', 'POSTIT plot cell', 'POSTIT loose'];

let pid: string;
let otherId: string;
let sceneId: string;
let fake: FakeAssistant;
let t = 0;

beforeEach(async () => {
  const store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
  otherId = await addScene(store, pid, null, 'Low water', 'The river dropped.', { synopsis: 'The boats are stranded.' });
  sceneId = await addScene(store, pid, null, 'High tide', BODY);
  localStorage.clear();
  t = 0;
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

async function put(e: Partial<NoteEvent> & Pick<NoteEvent, 'id' | 'kind' | 'note'>, book = pid): Promise<void> {
  t++;
  await getStore().addNoteEvent(book, { source: 'writer', at: `2026-12-06T10:00:${String(t).padStart(2, '0')}Z`, text: '', ...e });
}
const anchorOn = (quote: string): NoteTarget => {
  const i = PLAIN.indexOf(quote);
  return { kind: 'scene', id: sceneId, anchor: makeAnchor(PLAIN, i, i + quote.length) };
};
const noteOn = (id: string, target: NoteTarget | null, text: string) => put({ id, kind: 'note', note: id, target, on: 'x', text });

/** The scene's notes: a whole-scene note, two text notes (one with a reply), a resolved and a trashed note; and notes elsewhere. */
async function addNotes(): Promise<void> {
  await noteOn('n0000boats01', anchorOn('She counted the boats'), 'POSTIT which boats');
  await noteOn('n0000night01', anchorOn('the lighthouse was dark'), 'POSTIT the same night');
  await put({ id: 'r0000reply01', kind: 'reply', note: 'n0000night01', text: 'POSTIT check the moon', author: 'Ann' });
  await noteOn('n0000whole01', { kind: 'scene', id: sceneId }, 'POSTIT whole scene');
  await noteOn('n0000resol01', { kind: 'scene', id: sceneId }, 'POSTIT resolved');
  await put({ id: 'e0000resol01', kind: 'resolve', note: 'n0000resol01' });
  await noteOn('n0000trash01', anchorOn('Mara reached'), 'POSTIT trashed');
  await put({ id: 'e0000trash01', kind: 'trash', note: 'n0000trash01' });
  await noteOn('n0000other01', { kind: 'scene', id: otherId }, 'POSTIT other scene');
  await noteOn('n0000cell001', { kind: 'cell', scene: sceneId, line: 'plotline0001' }, 'POSTIT plot cell');
  await noteOn('n0000loose01', null, 'POSTIT loose');
}

const BLOCK = [
  '# Notes the writer left on this scene',
  'These are the writer’s own notes to themself: questions and reminders, not part of the story.',
  '- On the whole scene: POSTIT whole scene',
  '- On “the lighthouse was dark”: POSTIT the same night',
  '  Reply: POSTIT check the moon',
  '- On “She counted the boats”: POSTIT which boats',
].join('\n');

const panel = () => within(screen.getByRole('tabpanel', { name: 'Assistant' }));
const ask = () => within(panel().getByRole('region', { name: 'Ask Claude' }));
const box = () => ask().getByRole('checkbox', { name: 'Include the notes on this scene' });
const question = () => ask().getByRole('textbox', { name: 'Your question' });

async function openAsk(scene = sceneId) {
  const user = userEvent.setup();
  openApp(bookHref(pid, scene));
  const found = await findEditor();
  await user.click(screen.getByRole('tab', { name: 'Assistant' }));
  return { user, ...found };
}

/** Asks and waits for the answer; returns the request. */
async function askAndWait(user: ReturnType<typeof userEvent.setup>, q: string, answer = 'An answer.'): Promise<AssistantRequest> {
  fake.script({ value: '', deltas: [answer] });
  const before = fake.requests.length;
  await user.type(question(), `${q}{Enter}`);
  await waitFor(() => expect(fake.requests).toHaveLength(before + 1));
  await waitFor(() => expect(ask().getAllByText(answer).length).toBeGreaterThan(0));
  return fake.requests[before]!;
}

/** The request as sent, without its abort signal (a new one each time). */
const sent = (req: AssistantRequest) => JSON.stringify({ ...req, signal: undefined });

const allText = (req: AssistantRequest) => JSON.stringify(req);

describe('Include the notes on this scene', () => {
  it('is off by default, and with it off the request is byte-identical to the same book without notes', async () => {
    const { user } = await openAsk();
    const withoutNotes = await askAndWait(user, 'Why the gallery?');
    cleanup();
    await addNotes();
    resetAssistantStoreForTests();
    const again = await openAsk();
    await waitFor(() => expect(box()).toBeEnabled());
    expect(box()).not.toBeChecked();
    expect(ask().getByText('Sends the open notes on this scene, with their replies, along with your question. Remembered for this book on this device.')).toBeVisible();
    const withNotes = await askAndWait(again.user, 'Why the gallery?');
    expect(sent(withNotes)).toBe(sent(withoutNotes));
    for (const text of NOTE_TEXTS) expect(allText(withNotes)).not.toContain(text);
    expect(ask().getByText(/^About \d+ words sent with this question\.$/)).toBeVisible();
  });

  it('ticked: the open notes on this scene go after the scene and before the question; the stable part is unchanged', async () => {
    await addNotes();
    const { user } = await openAsk();
    const off = await askAndWait(user, 'First?', 'First answer.');
    await waitFor(() => expect(box()).toBeEnabled());
    await user.click(box());
    expect(box()).toBeChecked();
    const on = await askAndWait(user, 'Second?', 'Second answer.');
    expect(on.volatile).toContain(`\n\n${BLOCK}\n\n# The writer’s question\nSecond?`);
    expect(on.volatile.indexOf(BLOCK)).toBeGreaterThan(on.volatile.indexOf('She counted the boats.'));
    // The cache is unaffected: instructions and stable context the same bytes.
    expect(on.stable).toEqual(off.stable);
    expect(on.instructions).toBe(off.instructions);
    // The earlier turn goes back as its question and answer only.
    expect(on.history).toEqual([
      { role: 'user', text: 'Asked while the writer was on the scene “High tide”:\nFirst?' },
      { role: 'assistant', text: 'First answer.' },
    ]);
    for (const text of ['POSTIT resolved', 'POSTIT trashed', 'POSTIT other scene', 'POSTIT plot cell', 'POSTIT loose', 'Ann', '2026']) {
      expect(allText(on)).not.toContain(text);
    }
    expect(ask().getByText(/^About \d+ words sent with this question, with 3 notes\.$/)).toBeVisible();
  });

  it('earlier turns that carried notes are resent without them', async () => {
    await addNotes();
    localStorage.setItem(`${ASK_NOTES_KEY_PREFIX}${pid}`, 'on');
    const { user } = await openAsk();
    await waitFor(() => expect(box()).toBeChecked());
    const first = await askAndWait(user, 'First?', 'First answer.');
    expect(first.volatile).toContain(BLOCK);
    await user.click(box());
    const second = await askAndWait(user, 'Second?', 'Second answer.');
    for (const text of NOTE_TEXTS) expect(allText(second)).not.toContain(text);
  });

  it('is remembered for this book on this device: after a reload and reopening the book; off for another book; never in settings or a zip', async () => {
    await addNotes();
    const { user } = await openAsk();
    await waitFor(() => expect(box()).toBeEnabled());
    await user.click(box());
    expect(localStorage.getItem(`${ASK_NOTES_KEY_PREFIX}${pid}`)).toBe('on');
    cleanup();
    await openAsk();
    await waitFor(() => expect(box()).toBeChecked());
    cleanup();

    // Another book: off.
    const other = (await getStore().createProject('Another', 'novel')).id;
    const s2 = await addScene(getStore(), other, null, 'One', 'Words here.');
    await put({ id: 'n0000book201', kind: 'note', note: 'n0000book201', target: { kind: 'scene', id: s2 }, on: 'x', text: 'Elsewhere.' }, other);
    const u2 = userEvent.setup();
    openApp(bookHref(other, s2));
    await findEditor();
    await u2.click(screen.getByRole('tab', { name: 'Assistant' }));
    await waitFor(() => expect(box()).toBeEnabled());
    expect(box()).not.toBeChecked();

    // Never in the settings database, never in a zip.
    await saveSettings({ assistant: { fix: 'ask' } });
    for (const table of settingsDb.tables) expect(JSON.stringify(await table.toArray())).not.toContain('ask-notes');
    const zip = unzipSync(await exportZip(getStore(), pid, JSON.stringify(settingsFile(await loadSettings()))));
    for (const bytes of Object.values(zip)) expect(strFromU8(bytes)).not.toContain('ask-notes');
  });

  it('unticking it forgets it', async () => {
    await addNotes();
    localStorage.setItem(`${ASK_NOTES_KEY_PREFIX}${pid}`, 'on');
    const { user } = await openAsk();
    await waitFor(() => expect(box()).toBeChecked());
    await user.click(box());
    expect(localStorage.getItem(`${ASK_NOTES_KEY_PREFIX}${pid}`)).toBeNull();
  });

  it('is disabled when the scene has no open notes, and then nothing is sent even if it was ticked', async () => {
    await noteOn('n0000resol01', { kind: 'scene', id: sceneId }, 'POSTIT resolved');
    await put({ id: 'e0000resol01', kind: 'resolve', note: 'n0000resol01' });
    await noteOn('n0000other01', { kind: 'scene', id: otherId }, 'POSTIT other scene');
    localStorage.setItem(`${ASK_NOTES_KEY_PREFIX}${pid}`, 'on');
    const { user } = await openAsk();
    expect(box()).toBeDisabled();
    expect(ask().getByText('This scene has no open notes.')).toBeVisible();
    expect(box()).toHaveAccessibleDescription('This scene has no open notes.');
    const req = await askAndWait(user, 'Anything?');
    for (const text of NOTE_TEXTS) expect(allText(req)).not.toContain(text);
    expect(req.volatile).not.toContain('Notes the writer left');
    expect(ask().getByText(/^About \d+ words sent with this question\.$/)).toBeVisible();
  });

  it('notes past the limit are left out from the end, and the turn says so', async () => {
    for (let i = 0; i < 3; i++) await noteOn(`n0000big${i}000`, { kind: 'scene', id: sceneId }, `POSTIT big ${i} ${'x'.repeat(3000)}`);
    localStorage.setItem(`${ASK_NOTES_KEY_PREFIX}${pid}`, 'on');
    const { user } = await openAsk();
    await waitFor(() => expect(box()).toBeChecked());
    await waitFor(() => expect(box()).toBeEnabled());
    const req = await askAndWait(user, 'Long?');
    expect(req.volatile).toContain('POSTIT big 0');
    expect(req.volatile).toContain('POSTIT big 1');
    expect(req.volatile).not.toContain('POSTIT big 2');
    expect(ask().getByText(/^About [\d,]+ words sent with this question, with 2 notes\.$/)).toBeVisible();
    expect(ask().getByText('2 of 3 notes fitted; the rest were not sent.')).toBeVisible();
  });

  it('a note whose words are gone from the text goes as a note on the scene, without a quote', async () => {
    const elsewhere = 'The storm broke the pier into pieces.';
    const i = elsewhere.indexOf('broke the pier');
    await noteOn('n0000gone001', { kind: 'scene', id: sceneId, anchor: makeAnchor(elsewhere, i, i + 14) }, 'POSTIT gone words');
    localStorage.setItem(`${ASK_NOTES_KEY_PREFIX}${pid}`, 'on');
    const { user } = await openAsk();
    await waitFor(() => expect(box()).toBeEnabled());
    const req = await askAndWait(user, 'Gone?');
    expect(req.volatile).toContain('\n- On the whole scene: POSTIT gone words\n\n# The writer’s question');
    expect(req.volatile).not.toContain('pier');
  });
});

describe('no other request carries a note, even with the box ticked', () => {
  beforeEach(async () => {
    await addNotes();
    localStorage.setItem(`${ASK_NOTES_KEY_PREFIX}${pid}`, 'on');
  });

  it('Claude’s notes on the scene', async () => {
    await saveSettings({ assistant: { notes: 'on' } });
    fake.script({ value: { notes: [], facts: [] } });
    const { user } = await openAsk();
    await user.click(panel().getByRole('button', { name: 'Check this scene' }));
    await waitFor(() => expect(fake.requests).toHaveLength(1));
    expect(fake.requests[0]!.volatile).toContain('She counted the boats.');
    for (const text of NOTE_TEXTS) expect(allText(fake.requests[0]!)).not.toContain(text);
  });

  it('the whole-book check', async () => {
    fake.script({ value: { findings: [] } });
    const { user } = await openAsk();
    await user.click(ask().getByRole('button', { name: 'Check the whole book' }));
    await user.click(await ask().findByRole('button', { name: 'Send the whole book' }));
    await waitFor(() => expect(fake.requests).toHaveLength(1));
    expect(fake.requests[0]!.volatile).toContain('She counted the boats.');
    for (const req of [...fake.requests, ...fake.counted]) for (const text of NOTE_TEXTS) expect(allText(req as AssistantRequest)).not.toContain(text);
  });

  it('typo fixes', async () => {
    await saveSettings({ assistant: { fix: 'on' } });
    fake.script({ value: { fixes: [{ find: 'teh', replace: 'the', kind: 'typo' }] } });
    openApp(bookHref(pid, sceneId));
    const { box: text, editor } = await findEditor();
    act(() => {
      text.focus();
      editor.commands.setTextSelection(editor.state.doc.content.size - 1);
      editor.commands.insertContent(' Teh end came.');
      editor.commands.splitBlock();
      editor.commands.insertContent('Next.');
    });
    await waitFor(() => expect(fake.requests.length).toBeGreaterThan(0));
    for (const req of fake.requests) for (const text of NOTE_TEXTS) expect(allText(req)).not.toContain(text);
  });

  it('continue', async () => {
    await saveSettings({ assistant: { continue: 'on' } });
    fake.script({ value: '', deltas: [' The quay flooded.'] });
    openApp(bookHref(pid, sceneId));
    const { box: text, editor } = await findEditor();
    act(() => {
      text.focus();
      editor.commands.setTextSelection(editor.state.doc.content.size - 1);
      editor.commands.insertContent(' Then');
    });
    await waitFor(() => expect(fake.requests.length).toBeGreaterThan(0));
    expect(fake.requests[0]!.volatile).toContain('She counted the boats. Then');
    for (const req of fake.requests) for (const text of NOTE_TEXTS) expect(allText(req)).not.toContain(text);
  });
});

describe('Claude’s notes', () => {
  const notesRegion = () => within(panel().getByRole('region', { name: 'Claude’s notes' }));

  beforeEach(async () => {
    await saveSettings({ assistant: { notes: 'on' } });
  });

  async function claudeNotes(notes: object[]) {
    fake.script({ value: { notes, facts: [] } });
    const opened = await openAsk();
    await opened.user.click(notesRegion().getByRole('button', { name: 'Check this scene' }));
    await waitFor(() => expect(notesRegion().getAllByRole('listitem')).toHaveLength(notes.length));
    return opened;
  }

  async function kept(): Promise<NoteEvent[]> {
    const files = await getStore().listNoteFiles(pid);
    return files.map((f) => parseNoteFile(f.path, f.text)!).filter((e) => e.source === 'claude');
  }

  it('are under the heading “Claude’s notes”, with the same empty text', async () => {
    await openAsk();
    expect(notesRegion().getByText('No notes on this scene yet.')).toBeVisible();
    expect(panel().queryByRole('region', { name: 'Notes' })).toBeNull();
  });

  it('“Keep as a note” makes a note on the same words, from Claude, with the suggestion; the writer’s name is not put on it', async () => {
    setNoteName('Ann');
    const note = 'The light was lit in chapter 2: is it dark now on purpose?';
    const { user } = await claudeNotes([
      { quote: 'the lighthouse was dark', kind: 'continuity', note, suggestion: { find: 'dark', replace: 'unlit' } },
    ]);
    // Whole rows (localRev, remoteRev, dirty and all) and the scene index (Task 10 M7).
    const rows = async () => ({
      files: (await getStore().db.files.where('projectId').equals(pid).toArray()).filter((f) => !f.path.startsWith('notes/')),
      index: await getStore().db.sceneIndex.where('projectId').equals(pid).toArray(),
    });
    const files = await rows();
    await user.click(notesRegion().getByRole('button', { name: `Keep as a note: ${note.slice(0, 40).trimEnd()}…` }));
    expect(await notesRegion().findByText('Kept as a note in Procrastinote.')).toBeVisible();
    expect(notesRegion().queryByRole('button', { name: /^Keep as a note/ })).toBeNull();
    const events = await kept();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      kind: 'note',
      source: 'claude',
      author: 'Claude',
      target: { kind: 'scene', id: sceneId, anchor: { quote: 'the lighthouse was dark', start: PLAIN.indexOf('the lighthouse was dark') } },
      text: `${note}\nSuggested change: replace “dark” with “unlit”.`,
      on: '2 High tide',
    });
    // Nothing else in the book changed.
    expect(await rows()).toEqual(files);
  });

  it('a double click on “Keep as a note” keeps one note (Task 10 review I1)', async () => {
    const { user } = await claudeNotes([{ quote: 'the lighthouse was dark', kind: 'pacing', note: 'Slow.' }]);
    await user.dblClick(notesRegion().getByRole('button', { name: 'Keep as a note: Slow.' }));
    await notesRegion().findByText('Kept as a note in Procrastinote.');
    expect(await kept()).toHaveLength(1);
  });

  it('after Keep as a note, focus goes to the line that says it was kept (Task 10 M3)', async () => {
    const { user } = await claudeNotes([{ quote: 'the lighthouse was dark', kind: 'pacing', note: 'Slow.' }]);
    await user.click(notesRegion().getByRole('button', { name: 'Keep as a note: Slow.' }));
    const line = await notesRegion().findByText('Kept as a note in Procrastinote.');
    await waitFor(() => expect(line).toHaveFocus());
  });

  it('a keep that fails can be tried again', async () => {
    const { user } = await claudeNotes([{ quote: 'the lighthouse was dark', kind: 'pacing', note: 'Slow.' }]);
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const write = vi.spyOn(getStore(), 'addNoteEvent').mockRejectedValueOnce(new Error('disk full'));
    await user.click(notesRegion().getByRole('button', { name: 'Keep as a note: Slow.' }));
    await waitFor(() => expect(error).toHaveBeenCalled());
    expect(await kept()).toHaveLength(0);
    // Said beside the note and in Note changes (final review I3).
    expect(await notesRegion().findByText('Could not save this note. Try again.')).toBeVisible();
    await waitFor(() => expect(screen.getByRole('status', { name: 'Note changes' })).toHaveTextContent('Could not save this note. Try again.'));
    write.mockRestore();
    await user.click(notesRegion().getByRole('button', { name: 'Keep as a note: Slow.' }));
    await notesRegion().findByText('Kept as a note in Procrastinote.');
    expect(notesRegion().queryByText('Could not save this note. Try again.')).toBeNull();
    expect(await kept()).toHaveLength(1);
  });

  it('a note whose words are gone from the text is kept as a note on the whole scene', async () => {
    const { user } = await claudeNotes([{ quote: 'words that are not in the scene', kind: 'pacing', note: 'Slow.' }]);
    await user.click(notesRegion().getByRole('button', { name: 'Keep as a note: Slow.' }));
    await notesRegion().findByText('Kept as a note in Procrastinote.');
    const events = await kept();
    expect(events).toHaveLength(1);
    expect(events[0]!.target).toEqual({ kind: 'scene', id: sceneId });
    expect(events[0]).toMatchObject({ text: 'Slow.', author: 'Claude', source: 'claude' });
  });
});
