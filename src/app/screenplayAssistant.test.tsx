// The assistant in a screenplay (step 5, Task 8; preflight F9, F10, F29, F30, F31, F51, F52), in the
// open book: the same switches as a novel; fixes and notes' suggestions only inside action,
// dialogue and parenthetical text; a continuation as at most one element, accepted with Tab while it
// shows; what is sent is the scene's Fountain and the book's .fountain scenes only.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Editor } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';
import { addScene, findEditor, freshStore, openApp } from './testing';
import { flushPendingSave } from './autosave';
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
import { instructionsFor } from '../assistant/prompts';
import { SCREENPLAY_NOTES_SCHEMA } from '../assistant/notes';
import { planFixes } from '../editor/fixGuard';
import { resetSettingsForTests, saveSettings } from '../settings/settings';
import { resetVaultForTests, setApiKey } from '../vault/vault';
import { fakePasskeys, TEST_API_KEY as KEY, TEST_PASSPHRASE as PASS } from '../vault/testing';
import { serializeSceneFile } from '../project/sceneFile';
import type { ProjectStore } from '../store/projectStore';

vi.mock('../vault/params', () => ({ PBKDF2_ITERATIONS: 1000 }));
vi.mock('../assistant/defaults', async (importOriginal) => {
  const real = await importOriginal<typeof import('../assistant/defaults')>();
  return { ...real, TIMINGS: { ...real.TIMINGS, fixIdleMs: 30, continueIdleMs: 30 } };
});

const SCENE = 'INT. DOCK - NIGHT\n\nMara waits on teh dock.\n\nMARA\n(quietly)\nNot tonight.\n';

let store: ProjectStore;
let pid: string;
let sceneId: string;
let fake: FakeAssistant;

beforeEach(async () => {
  store = await freshStore();
  localStorage.clear();
  pid = (await store.createProject('Harbour Lights', 'screenplay')).id;
  await addScene(store, pid, null, 'EXT. HARBOUR - DAY', 'EXT. HARBOUR - DAY\n\nGulls wheel.\n', { synopsis: 'The ferry is late.' });
  sceneId = await addScene(store, pid, null, 'INT. DOCK - NIGHT', SCENE);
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
  await saveSettings({ assistant: { fix: 'off', continue: 'off', notes: 'off' } });
});

afterEach(() => {
  cleanup();
  setAssistant(null);
  vi.restoreAllMocks();
  localStorage.clear();
});

const panel = () => within(screen.getByRole('tabpanel', { name: 'Assistant' }));
const lines = (box: HTMLElement) => [...box.querySelectorAll<HTMLElement>('p.line')].map((p) => [p.dataset.lineType, p.textContent]);
const savedBody = async () => {
  await act(() => flushPendingSave());
  return (await getStore().readScene(pid, sceneId)).body;
};
const pause = (ms = 150) => act(() => new Promise((r) => setTimeout(r, ms)));

/** Puts the caret at the end of line `index` (or of the script) and types `text` there. */
function typeAt(editor: Editor, index: number | 'end', text: string) {
  act(() => {
    const doc = editor.state.doc;
    let pos = 0;
    const last = index === 'end' ? doc.childCount - 1 : index;
    for (let i = 0; i <= last; i++) pos += doc.child(i).nodeSize;
    editor.view.focus();
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(doc, pos - 1)));
    editor.view.dispatch(editor.state.tr.insertText(text));
  });
}

async function open(id = sceneId) {
  const user = userEvent.setup();
  openApp(bookHref(pid, id));
  const found = await findEditor();
  await user.click(screen.getByRole('tab', { name: 'Assistant' }));
  return { user, ...found };
}

describe('fix as you type in a screenplay', () => {
  it('fixes a slip in an action line: screenplay instructions, the line’s text sent, one byte pair changed, saved', async () => {
    await saveSettings({ assistant: { fix: 'on' } });
    fake.script({ value: { fixes: [{ find: 'teh', replace: 'the', kind: 'typo' }] } });
    const { editor, box } = await open();
    typeAt(editor, 1, ' Rain.');
    await waitFor(() => expect(lines(box)[1]).toEqual(['action', 'Mara waits on the dock. Rain.']));
    const req = fake.requests[0]!;
    expect(req.instructions).toBe(instructionsFor('screenplay', 'fix'));
    expect(req.volatile).toContain('Paragraph to check:\nMara waits on teh dock. Rain.');
    expect(await savedBody()).toBe('INT. DOCK - NIGHT\n\nMara waits on the dock. Rain.\n\nMARA\n(quietly)\nNot tonight.\n');
  });

  it('never asks about a scene heading or a character name', async () => {
    await saveSettings({ assistant: { fix: 'on' } });
    const { editor } = await open();
    typeAt(editor, 0, ' X');
    typeAt(editor, 2, ' X');
    await pause();
    expect(fake.requests).toHaveLength(0);
  });

  it('discards a fix that would make the parser read a line as another type, and keeps the others', async () => {
    await saveSettings({ assistant: { fix: 'on' } });
    const text = 'Extt. view of the bayy.';
    // (the prose guard alone would let both through)
    expect(planFixes(text, [{ find: 'Extt.', replace: 'Ext.', kind: 'typo' }])).toHaveLength(1);
    fake.script({ value: { fixes: [{ find: 'Extt.', replace: 'Ext.', kind: 'typo' }, { find: 'bayy', replace: 'bay', kind: 'typo' }] } });
    const scene = await addScene(store, pid, null, 'INT. A - DAY', 'INT. A - DAY\n\nExtt. view of the bay.\n\nEnd.\n');
    const { editor, box } = await open(scene);
    typeAt(editor, 1, '');
    act(() => {
      editor.view.dispatch(editor.state.tr.insertText('y', editor.state.selection.from - 1));
      editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, editor.state.doc.content.size - 1)));
    });
    await waitFor(() => expect(lines(box)[1]).toEqual(['action', 'Extt. view of the bay.']));
    expect(fake.requests).toHaveLength(1);
    // "Ext. view …" would read as a scene heading: that fix never went in
    await pause();
    expect(lines(box)[1]).toEqual(['action', 'Extt. view of the bay.']);
  });
});

describe('continue in a screenplay', () => {
  beforeEach(async () => {
    await saveSettings({ assistant: { continue: 'on' } });
  });

  it('sends the scene’s Fountain and the line type; Tab accepts the one element shown; then Tab changes the line type again', async () => {
    fake.script({ value: '', deltas: ['\n\nA ferry ', 'horn sounds.'] });
    const { editor, box } = await open();
    typeAt(editor, 'end', ' Ever.');
    await waitFor(() => expect(box.querySelector('.continue-ghost')).not.toBeNull());
    const req = fake.requests[0]!;
    expect(req.instructions).toBe(instructionsFor('screenplay', 'continue'));
    expect(req.volatile).toContain('MARA\n(quietly)\nNot tonight. Ever.');
    expect(req.volatile).toContain('The writer is on a line of this type: Dialogue.');
    expect(req.stable.join('\n')).toContain('The ferry is late.');
    expect(fireEvent.keyDown(box, { key: 'Tab' })).toBe(false);
    expect(lines(box).slice(-2)).toEqual([
      ['dialogue', 'Not tonight. Ever.'],
      ['action', 'A ferry horn sounds.'],
    ]);
    expect(await savedBody()).toBe('INT. DOCK - NIGHT\n\nMara waits on teh dock.\n\nMARA\n(quietly)\nNot tonight. Ever.\n\nA ferry horn sounds.\n');
    // no suggestion now: Tab changes the line type as always
    act(() => void fireEvent.keyDown(box, { key: 'Tab' }));
    expect(lines(box).at(-1)![0]).not.toBe('action');
  });

  it('a continuation that would change a line already there is refused without a word', async () => {
    fake.script({ value: '', deltas: ['\nThen nothing.'] });
    const scene = await addScene(store, pid, null, 'INT. ROOF - DAY', 'INT. ROOF - DAY\n\nCUT TO:\n');
    const { editor, box } = await open(scene);
    typeAt(editor, 'end', '');
    act(() => {
      editor.view.dispatch(editor.state.tr.insertText(' '));
      editor.view.dispatch(editor.state.tr.delete(editor.state.selection.from - 1, editor.state.selection.from));
    });
    await waitFor(() => expect(fake.requests).toHaveLength(1));
    await pause();
    expect(box.querySelector('.continue-ghost')).toBeNull();
  });

  // (Task 8 review M1) the full stop in "INT." is not the end of a sentence
  it('a scene heading is shown and goes in whole', async () => {
    fake.script({ value: '', deltas: ['\n\nINT. HOUSE', ' - DAY\n\nShe sits.'] });
    const { editor, box } = await open();
    typeAt(editor, 'end', ' Ever.');
    await waitFor(() => expect(box.querySelector('.continue-ghost')?.textContent).toContain('INT. HOUSE - DAY'));
    expect(fireEvent.keyDown(box, { key: 'Tab' })).toBe(false);
    expect(lines(box).at(-1)).toEqual(['scene', 'INT. HOUSE - DAY']);
  });

  // (Task 8 review M1) Claude meant a name and a line of speech; only the name would go in
  it.each([['\nMARA\nHi.'], ['\n\nBOB\nHello there.']])('a character’s name alone on a new line (%j) is refused without a word', async (delta) => {
    fake.script({ value: '', deltas: [delta] });
    const { editor, box } = await open();
    typeAt(editor, 'end', ' Ever.');
    await waitFor(() => expect(fake.requests).toHaveLength(1));
    await pause();
    expect(box.querySelector('.continue-ghost')).toBeNull();
  });

  // (Task 8 review M2) another Fountain app would hide everything after a "/*" or "[["
  it.each([[' /* old'], [' and [[ a note']])('a continuation that opens a comment or a note (%j) is refused', async (delta) => {
    fake.script({ value: '', deltas: [delta] });
    const { editor, box } = await open();
    typeAt(editor, 'end', ' Ever');
    await waitFor(() => expect(fake.requests).toHaveLength(1));
    await pause();
    expect(box.querySelector('.continue-ghost')).toBeNull();
  });

  it('Escape dismisses a suggestion and arms leave: the next Tab leaves the script', async () => {
    fake.script({ value: '', deltas: ['\n\nGulls cry.'] });
    const { editor, box } = await open();
    typeAt(editor, 'end', ' Ever.');
    await waitFor(() => expect(box.querySelector('.continue-ghost')).not.toBeNull());
    act(() => void fireEvent.keyDown(box, { key: 'Escape' }));
    expect(box.querySelector('.continue-ghost')).toBeNull();
    expect(fireEvent.keyDown(box, { key: 'Tab' })).toBe(true); // left to the browser: focus moves on
    expect(lines(box).at(-1)).toEqual(['dialogue', 'Not tonight. Ever.']);
  });
});

describe('notes in a screenplay', () => {
  beforeEach(async () => {
    await saveSettings({ assistant: { notes: 'on' } });
  });

  it('asks with the screenplay schema; an unfilmable note reads as the pattern; its suggestion applies as one edit; none in a capitals line', async () => {
    fake.script({
      value: {
        notes: [
          { quote: 'waits on teh dock', kind: 'unfilmable', note: 'ignored', suggestion: { find: 'waits', replace: 'paces' } },
          { quote: 'MARA', kind: 'continuity', note: 'Is she here?', suggestion: { find: 'MARA', replace: 'Mara' } },
        ],
        facts: [],
      },
    });
    // (a scene under 100 characters is not checked, as in a novel)
    const long = SCENE + '\nThe ferry horn sounds across the water, long and low, and the lights of the harbour go out one by one.\n';
    await store.writeScene(pid, (await store.readScene(pid, sceneId)).meta, long);
    const { user, box } = await open();
    const notes = within(panel().getByRole('region', { name: 'Claude’s notes' }));
    await user.click(notes.getByRole('button', { name: 'Check this scene' }));
    expect(await notes.findByText('“waits on teh dock” tells us a thought. Show it with an action?')).toBeVisible();
    expect(notes.getByText('Unfilmable')).toBeVisible();
    const req = fake.requests[0]!;
    expect(req.instructions).toBe(instructionsFor('screenplay', 'notes'));
    expect(req.schema).toEqual(SCREENPLAY_NOTES_SCHEMA);
    expect(req.volatile).toContain(long);
    // the suggestion in the character name is not offered
    expect(notes.queryByRole('button', { name: /Apply note 2/ })).toBeNull();
    await user.click(notes.getByRole('button', { name: 'Apply note 1: “waits” to “paces”' }));
    expect(lines(box)[1]).toEqual(['action', 'Mara paces on teh dock.']);
    expect(await savedBody()).toBe(long.replace('waits', 'paces'));
  });
});

describe('notes in a screenplay: what is not offered', () => {
  beforeEach(async () => {
    await saveSettings({ assistant: { notes: 'on' } });
  });

  // (Task 8 review M2, M4)
  it('a suggestion that puts "/*" or "[[" in a line gets no button, and an unfilmable note outside action is not shown', async () => {
    fake.script({
      value: {
        notes: [
          { quote: 'waits on teh dock', kind: 'continuity', note: 'Where?', suggestion: { find: 'waits', replace: 'looks /* away' } },
          { quote: 'on teh', kind: 'pacing', note: 'Slow.', suggestion: { find: 'on teh', replace: 'on [[the' } },
          { quote: 'Not tonight', kind: 'unfilmable', note: 'ignored' },
        ],
        facts: [],
      },
    });
    const long = SCENE + '\nThe ferry horn sounds across the water, long and low, and the lights of the harbour go out one by one.\n';
    await store.writeScene(pid, (await store.readScene(pid, sceneId)).meta, long);
    const { user } = await open();
    const notes = within(panel().getByRole('region', { name: 'Claude’s notes' }));
    await user.click(notes.getByRole('button', { name: 'Check this scene' }));
    expect(await notes.findByText('Where?')).toBeVisible();
    expect(notes.getByText('Slow.')).toBeVisible();
    expect(notes.queryByRole('button', { name: /Apply note/ })).toBeNull();
    expect(notes.queryByText(/Not tonight/)).toBeNull();
    expect(notes.queryByText('Unfilmable')).toBeNull();
  });
});

describe('what a screenplay sends', () => {
  async function stray() {
    // a stray .md scene and a note page in the screenplay: neither is ever sent
    const strayId = 'straymd00001';
    const meta = { id: strayId, title: 'Stray prose', synopsis: 'Stray synopsis.', status: 'to-write' as const, pov: '', place: '', wordTarget: null, updated: '', facts: [], factsEdited: [] };
    await store.writeRawFile(pid, `manuscript/${strayId}.md`, serializeSceneFile(meta, 'Stray prose text.'));
    await store.updateBinder(pid, (b) => [...b, { id: strayId, type: 'scene' }]);
    await addScene(store, pid, null, 'Ideas', 'Private idea text.', { page: 'note', synopsis: 'Note synopsis.' });
    return strayId;
  }

  it('Ask: screenplay instructions, the scene’s Fountain, other scenes’ cards; never the stray .md or the note page', async () => {
    await stray();
    fake.script({ value: '', deltas: ['Because.'] });
    const { user } = await open();
    const ask = within(panel().getByRole('region', { name: 'Ask Claude' }));
    await user.type(ask.getByRole('textbox', { name: 'Your question' }), 'Why the dock?{Enter}');
    await waitFor(() => expect(fake.requests).toHaveLength(1));
    const req = fake.requests[0]!;
    expect(req.instructions).toBe(instructionsFor('screenplay', 'ask'));
    expect(req.volatile).toContain(SCENE);
    const sent = [req.instructions, ...req.stable, req.volatile].join('\n');
    expect(sent).toContain('The ferry is late.');
    for (const text of ['Stray prose', 'Stray synopsis.', 'Private idea text.', 'Note synopsis.']) expect(sent).not.toContain(text);
  });

  it('Check the whole book: every .fountain scene’s text; never the stray .md or the note page', async () => {
    await stray();
    fake.tokens = 10;
    fake.script({ value: { findings: [] } });
    const { user } = await open();
    const ask = within(panel().getByRole('region', { name: 'Ask Claude' }));
    await user.click(ask.getByRole('button', { name: 'Check the whole book' }));
    await user.click(await ask.findByRole('button', { name: 'Send the whole book' }));
    await waitFor(() => expect(fake.requests).toHaveLength(1));
    const req = fake.requests[0]!;
    expect(req.instructions).toBe(instructionsFor('screenplay', 'wholeBook'));
    expect(req.volatile).toContain('EXT. HARBOUR - DAY\n\nGulls wheel.\n');
    expect(req.volatile).toContain(SCENE);
    for (const text of ['Stray prose', 'Private idea text.', 'Note synopsis.']) expect(req.volatile).not.toContain(text);
  });

  it('nothing is sent while the book’s assistant is off', async () => {
    await saveSettings({ assistant: { fix: 'on', continue: 'on', notes: 'on' }, perBook: { [pid]: { assistantOff: true } } });
    const { editor } = await open();
    typeAt(editor, 1, ' Rain.');
    typeAt(editor, 'end', ' Ever.');
    await pause(300);
    expect(fake.requests).toHaveLength(0);
  });

  it('a stray .md scene in a screenplay and a note page get no assistant', async () => {
    await saveSettings({ assistant: { fix: 'on', continue: 'on' } });
    const strayId = await stray();
    const { editor } = await open(strayId);
    act(() => {
      editor.commands.setTextSelection(editor.state.doc.content.size - 1);
      editor.commands.insertContent(' Teh end.');
    });
    await pause(300);
    expect(fake.requests).toHaveLength(0);
  });

  it('a stray .fountain scene in a novel gets no assistant', async () => {
    await saveSettings({ assistant: { fix: 'on', continue: 'on' } });
    const novel = (await store.createProject('The Salt Road', 'novel')).id;
    const id = 'strayscript1';
    const meta = { id, title: 'Stray', synopsis: '', status: 'to-write' as const, pov: '', place: '', wordTarget: null, updated: '', facts: [], factsEdited: [] };
    await store.writeRawFile(novel, `manuscript/${id}.fountain`, serializeSceneFile(meta, SCENE));
    await store.updateBinder(novel, (b) => [...b, { id, type: 'scene' }]);
    openApp(bookHref(novel, id));
    const { editor } = await findEditor();
    typeAt(editor, 1, ' Rain.');
    typeAt(editor, 'end', ' Ever.');
    await pause(300);
    expect(fake.requests).toHaveLength(0);
  });
});
