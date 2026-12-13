import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isClaudesChange } from '../history/claudesChange';
import { Editor, type AnyExtension } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';
import Document from '@tiptap/extension-document';
import Paragraph from '@tiptap/extension-paragraph';
import Text from '@tiptap/extension-text';
import Bold from '@tiptap/extension-bold';
import Italic from '@tiptap/extension-italic';
import History from '@tiptap/extension-history';
import { undo } from '@tiptap/pm/history';
import { Notes, resetNotesMemoryForTests, type NotesOptions } from './notesPlugin';
import { ownKey } from './fixItems';
import { FixAsYouType, resetFixMemoryForTests } from './fixPlugin';
import { Continue, resetContinueMemoryForTests } from './continuePlugin';
import { docToMd } from './markdown';
import { FakeAssistant } from '../assistant/fakeProvider';
import { setAssistant } from '../assistant/claudeProvider';
import { resetAssistantStatusForTests, setAssistantStatus } from '../assistant/status';
import { ListNodes } from './lists';
import { textblocks } from './textblocks';
import { getAnnouncement, getNotesActions, getSceneNotes, resetAssistantStoreForTests } from '../assistant/assistantStore';
import { resetKeyboardForTests } from './keyboard';
import { resetSettingsForTests, saveSettings } from '../settings/settings';
import { NOTES_LIMITS, TIMINGS } from '../assistant/defaults';
import { NOTES_TEXT } from '../assistant/prompts';
import { NOTES_REFUSED_TEXT, NOTES_TOO_LONG_TEXT, NOTES_TOO_SHORT_TEXT, NOTE_CHANGED_TEXT } from '../assistant/notes';
import type { FakeStep } from '../assistant/fakeProvider';
import { makeAnchor } from '../notes/anchor';

const sync = vi.hoisted(() => ({ running: false, listeners: new Set<() => void>() }));
vi.mock('../sync/syncScheduler', () => ({
  syncPassRunning: () => sync.running,
  onPassDone: (l: () => void) => {
    sync.listeners.add(l);
    return () => sync.listeners.delete(l);
  },
}));

const PID = 'book-1';
const SID = 'scene-1';
const P1 = 'The tide rose over the quay while Mara watched from the sea wall, her green eyes narrowed against the spray.';
const P2 = 'Two boats broke loose and drifted out past the harbour light before anyone could reach them in time.';
const HTML = `<p>${P1}</p><p>${P2}</p>`;
let fake: FakeAssistant;
let editors: Editor[] = [];
let given: string[][] = [];
let facts: { facts: string[]; factsEdited: string[] };
let rev: string | null;
/** Enough writing (over NOTES_LIMITS.minChange characters) for an automatic run. */
const MORE = ' More.' + ' The water kept rising over the stones.'.repeat(8);

async function settings(notes: 'on' | 'off', extra: { fix?: 'on' | 'off'; continue?: 'on' | 'off' } = {}) {
  vi.useRealTimers();
  await saveSettings({ assistant: { notes, fix: extra.fix ?? 'off', continue: extra.continue ?? 'off' } });
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
}

beforeEach(async () => {
  await resetSettingsForTests();
  resetAssistantStatusForTests();
  resetAssistantStoreForTests();
  resetNotesMemoryForTests();
  resetFixMemoryForTests();
  resetContinueMemoryForTests();
  resetKeyboardForTests();
  given = [];
  rev = 'rev-1';
  facts = { facts: ['Mara is afraid of boats'], factsEdited: ['Mara is afraid of boats'] };
  fake = new FakeAssistant();
  setAssistant(fake);
  await settings('on');
});

afterEach(() => {
  sync.running = false;
  sync.listeners.clear();
  for (const e of editors) if (!e.isDestroyed) e.destroy();
  editors = [];
  setAssistant(null);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function loadContext(body: string) {
  return { stable: ['STABLE CONTEXT'], scene: `# The scene being written: Low water\n\n${body}` };
}

function options(over: Partial<NotesOptions> = {}): NotesOptions {
  return {
    projectId: PID,
    sceneId: SID,
    loadContext,
    facts: () => facts,
    onFacts: (f) => void given.push(f),
    revision: () => Promise.resolve(rev),
    ...over,
  };
}

function makeEditor(html = HTML, { extra = [] as AnyExtension[], over = {} as Partial<NotesOptions> } = {}): Editor {
  const element = document.createElement('div');
  document.body.append(element);
  const editor = new Editor({
    element,
    extensions: [Document, Paragraph, Text, Bold, Italic, History, ...extra, Notes.configure(options(over))],
    content: html,
  });
  editors.push(editor);
  return editor;
}

/** Types at the end of the scene, leaving the caret after it. */
function typeEnd(editor: Editor, text: string) {
  const pos = editor.state.doc.content.size - 1;
  const tr = editor.state.tr.insertText(text, pos);
  editor.view.dispatch(tr.setSelection(TextSelection.create(tr.doc, pos + text.length)));
}

const idle = () => vi.advanceTimersByTimeAsync(TIMINGS.notesIdleMs);
const notes = () => getSceneNotes(SID).notes;
const anchors = (editor: Editor) => [...editor.view.dom.querySelectorAll('.note-anchor')].map((e) => e.textContent);
const markers = (editor: Editor) => [...editor.view.dom.querySelectorAll('.note-marker')].map((e) => e.textContent);

const answer = (n: object[], f: string[] = []): FakeStep => ({ value: { notes: n, facts: f } });
const eyes = { quote: 'her green eyes', kind: 'continuity', note: 'Her eyes were grey in scene 2.', suggestion: { find: 'green', replace: 'grey' } };
const boats = { quote: 'Two boats broke loose', kind: 'pacing', note: 'This could land harder.' };

describe('when notes are asked for', () => {
  it('runs 20 s after the scene was last changed, only if it changed since the last run, and on "Check this scene"', async () => {
    fake.script(answer([]), answer([]), answer([]));
    const editor = makeEditor();
    await idle();
    expect(fake.requests).toHaveLength(0); // opening a scene is not a change
    typeEnd(editor, MORE);
    await vi.advanceTimersByTimeAsync(TIMINGS.notesIdleMs - 1);
    typeEnd(editor, ' Again.');
    await vi.advanceTimersByTimeAsync(TIMINGS.notesIdleMs - 1);
    expect(fake.requests).toHaveLength(0); // the wait starts again with each change
    await vi.advanceTimersByTimeAsync(1);
    expect(fake.requests).toHaveLength(1);
    const req = fake.requests[0]!;
    expect(req.model).toBe('deep');
    expect(req.maxRetries).toBe(0);
    expect(req.instructions).toBe(NOTES_TEXT.instructions);
    expect(req.stable).toEqual(['STABLE CONTEXT']);
    expect(req.volatile).toContain(`${P2}${MORE} Again.`);
    expect(req.volatile).toContain(`${NOTES_TEXT.writerFacts}:\n- Mara is afraid of boats`);
    expect(req.schema).toBeDefined();
    expect(req.maxTokens).toBe(16_000);
    expect(NOTES_LIMITS.maxTokens).toBe(16_000);

    // Typed and taken back: the text is the one already checked, so no request.
    typeEnd(editor, 'x');
    editor.commands.undo();
    await idle();
    expect(fake.requests).toHaveLength(1);

    // On request, at once.
    getNotesActions(SID)!.checkNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.requests).toHaveLength(2);
    // The stable context is the same bytes every run, so it stays cached.
    expect(fake.requests[1]!.stable).toEqual(req.stable);
    expect(fake.requests[1]!.instructions).toBe(req.instructions);
  });

  it('editing aborts a running request (a late answer is never shown); the next automatic run keeps the 5-minute gap', async () => {
    let release!: () => void;
    fake.script({ ...answer([eyes]), gate: new Promise<void>((r) => (release = r)) }, answer([]));
    const editor = makeEditor();
    typeEnd(editor, MORE);
    await idle();
    expect(fake.requests).toHaveLength(1);
    expect(getSceneNotes(SID).running).toBe(true);
    typeEnd(editor, ' And more.');
    expect(fake.requests[0]!.signal.aborted).toBe(true);
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(notes()).toEqual([]);
    await idle();
    expect(fake.requests).toHaveLength(1);
    // The aborted run was asked, so it counts towards the gap.
    await vi.advanceTimersByTimeAsync(TIMINGS.notesGapMs - TIMINGS.notesIdleMs - 1);
    expect(fake.requests).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(fake.requests).toHaveLength(2);
    expect(TIMINGS.notesGapMs).toBe(300_000);
  });

  it('no request: notes off, book off, status not allowing, tab hidden, empty or very short scene', async () => {
    const editor = makeEditor();
    await settings('off');
    typeEnd(editor, ' More.');
    await idle();
    getNotesActions(SID)!.checkNow();
    await idle();
    expect(fake.requests).toHaveLength(0);

    await settings('on');
    for (const status of ['off', 'no-key', 'locked', 'offline', 'bad-key'] as const) {
      setAssistantStatus(status);
      typeEnd(editor, ' x');
      await idle();
    }
    expect(fake.requests).toHaveLength(0);
    setAssistantStatus('ok');

    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    typeEnd(editor, MORE);
    await idle();
    expect(fake.requests).toHaveLength(0);
    // Back in view: the change waiting is checked.
    fake.script(answer([]));
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.requests).toHaveLength(1);

    const short = makeEditor('<p>Short.</p>', { over: { sceneId: 'scene-2' } });
    typeEnd(short, ' Very.');
    await idle();
    expect(fake.requests).toHaveLength(1);
    getNotesActions('scene-2')!.checkNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.requests).toHaveLength(1);
    expect(getSceneNotes('scene-2').notice).toBe(NOTES_TOO_SHORT_TEXT);
    expect(NOTES_LIMITS.minChars).toBe(100);
  });

  it('waits while a fix or continuation request for the scene is in flight, and during a composition', async () => {
    await settings('on', { fix: 'on' });
    let releaseFix!: () => void;
    fake.script({ value: { fixes: [] }, gate: new Promise<void>((r) => (releaseFix = r)) }, answer([]));
    const editor = makeEditor(HTML, { extra: [FixAsYouType.configure({ projectId: PID, sceneId: SID })] });
    typeEnd(editor, MORE);
    await vi.advanceTimersByTimeAsync(TIMINGS.fixIdleMs);
    expect(fake.requests).toHaveLength(1); // the fix
    await idle();
    expect(fake.requests).toHaveLength(1); // notes wait for it
    releaseFix();
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.requests).toHaveLength(2);
    expect(fake.requests[1]!.model).toBe('deep');

    // A composition: nothing until it ends.
    const both = { value: { fixes: [], notes: [], facts: [] } };
    fake.script(both, both);
    typeEnd(editor, MORE);
    await vi.advanceTimersByTimeAsync(TIMINGS.fixIdleMs);
    Object.defineProperty(editor.view, 'composing', { configurable: true, get: () => true });
    await vi.advanceTimersByTimeAsync(TIMINGS.notesGapMs);
    const sent = fake.requests.filter((r) => r.model === 'deep').length;
    expect(sent).toBe(1);
    Object.defineProperty(editor.view, 'composing', { configurable: true, get: () => false });
    editor.view.dom.dispatchEvent(new Event('compositionend'));
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.requests.filter((r) => r.model === 'deep')).toHaveLength(2);
  });

  it('waits for a continuation request on its way', async () => {
    await settings('on', { continue: 'on' });
    let releaseContinue!: () => void;
    fake.script({ value: '', deltas: [' It rained.'], gate: new Promise<void>((r) => (releaseContinue = r)) }, answer([]));
    const editor = makeEditor(HTML, { extra: [Continue.configure({ projectId: PID, sceneId: SID, loadContext })] });
    editor.view.focus();
    typeEnd(editor, MORE);
    await vi.advanceTimersByTimeAsync(TIMINGS.continueIdleMs);
    expect(fake.requests).toHaveLength(1);
    await idle();
    expect(fake.requests).toHaveLength(1);
    releaseContinue();
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.requests).toHaveLength(2);
  });

  it('while Claude is busy, notes share the editor’s single probe and its growing wait', async () => {
    await settings('on', { fix: 'on' });
    let release!: () => void;
    // An answer either kind can read.
    const both = { value: { fixes: [], notes: [], facts: [] } };
    fake.script({ fail: 'overloaded' }, { ...both, gate: new Promise<void>((r) => (release = r)) }, both);
    const editor = makeEditor(HTML, { extra: [FixAsYouType.configure({ projectId: PID, sceneId: SID })] });
    getNotesActions(SID)!.checkNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.requests).toHaveLength(1);
    // A fix waiting meanwhile does not go before the probe wait is over.
    typeEnd(editor, MORE);
    await vi.advanceTimersByTimeAsync(TIMINGS.fixRetryMs - 1);
    expect(fake.requests).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(fake.requests).toHaveLength(2); // one probe for the whole editor, not one per kind
    expect(fake.requests.every((r) => r.maxRetries === 0)).toBe(true);
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.requests).toHaveLength(3); // the probe answered: the other goes
    expect(new Set(fake.requests.slice(1).map((r) => r.model))).toEqual(new Set(['fast', 'deep']));
  });
  it('while busy, notes never go while the probe (here a fix) is out', async () => {
    await settings('on', { fix: 'on' });
    let release!: () => void;
    fake.script({ value: { fixes: [] }, gate: new Promise<void>((r) => (release = r)) }, answer([]));
    const editor = makeEditor(HTML, { extra: [FixAsYouType.configure({ projectId: PID, sceneId: SID })] });
    setAssistantStatus('overloaded');
    typeEnd(editor, ' More.');
    await vi.advanceTimersByTimeAsync(TIMINGS.fixIdleMs);
    expect(fake.requests).toHaveLength(1);
    getNotesActions(SID)!.checkNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.requests).toHaveLength(1);
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.requests).toHaveLength(2);
    expect(fake.requests[1]!.model).toBe('deep');
  });
  it('while busy, a fix never goes while the probe (here notes) is out', async () => {
    await settings('on', { fix: 'on' });
    let release!: () => void;
    fake.script({ ...answer([]), gate: new Promise<void>((r) => (release = r)) }, { value: { fixes: [] } });
    const editor = makeEditor(HTML, { extra: [FixAsYouType.configure({ projectId: PID, sceneId: SID })] });
    setAssistantStatus('overloaded');
    getNotesActions(SID)!.checkNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.requests).toHaveLength(1);
    // Typing cancels the notes run, so type in another way: the fix's paragraph is due while notes are out.
    (editor.storage as unknown as { sceneNotes: { controller: { onTransactions(): void } } }).sceneNotes.controller.onTransactions = () => undefined;
    typeEnd(editor, ' More.');
    await vi.advanceTimersByTimeAsync(TIMINGS.fixIdleMs * 4);
    expect(fake.requests).toHaveLength(1);
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.requests).toHaveLength(2);
    expect(fake.requests[1]!.model).toBe('fast');
  });
});

describe('how often notes run by themselves', () => {
  it('only after at least 300 characters of change since the last run; text typed and taken away does not count', async () => {
    fake.script(answer([]), answer([]));
    const editor = makeEditor();
    expect(NOTES_LIMITS.minChange).toBe(300);
    typeEnd(editor, ' ' + 'x'.repeat(NOTES_LIMITS.minChange - 2));
    await vi.advanceTimersByTimeAsync(TIMINGS.notesGapMs);
    expect(fake.requests).toHaveLength(0);
    // Taken away again: many characters typed, but the text is barely changed.
    editor.commands.undo();
    typeEnd(editor, 'y');
    await vi.advanceTimersByTimeAsync(TIMINGS.notesGapMs);
    expect(fake.requests).toHaveLength(0);
    typeEnd(editor, MORE);
    await idle();
    expect(fake.requests).toHaveLength(1);
    // Counted afresh from the run.
    typeEnd(editor, ' Short.');
    await vi.advanceTimersByTimeAsync(TIMINGS.notesGapMs);
    expect(fake.requests).toHaveLength(1);
  });

  it('at least 5 minutes between automatic runs of a scene; "Check this scene" is not held back', async () => {
    fake.script(answer([]), answer([]), answer([]));
    const editor = makeEditor();
    typeEnd(editor, MORE);
    await idle();
    expect(fake.requests).toHaveLength(1);
    const first = Date.now();
    typeEnd(editor, MORE);
    await vi.advanceTimersByTimeAsync(TIMINGS.notesGapMs - (Date.now() - first) - 1);
    expect(fake.requests).toHaveLength(1);
    getNotesActions(SID)!.checkNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.requests).toHaveLength(2);
    // The check settled the text: there is nothing new for an automatic run.
    await vi.advanceTimersByTimeAsync(TIMINGS.notesGapMs);
    expect(fake.requests).toHaveLength(2);
    typeEnd(editor, MORE);
    await idle();
    expect(fake.requests).toHaveLength(3);
  });

  it('an applied note or a landed fix neither counts as change nor stops a run on its way', async () => {
    let release!: () => void;
    fake.script(answer([eyes]), { ...answer([]), gate: new Promise<void>((r) => (release = r)) }, answer([]));
    const editor = makeEditor();
    getNotesActions(SID)!.checkNow();
    await vi.advanceTimersByTimeAsync(0);
    getNotesActions(SID)!.checkNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.requests).toHaveLength(2);
    getNotesActions(SID)!.apply(notes()[0]!.id);
    // A landed fix, as the fix plugin marks it.
    const at = editor.getText().indexOf('quay') + 1;
    editor.view.dispatch(editor.state.tr.insertText('harbour ', at).setMeta(ownKey, true));
    expect(fake.requests[1]!.signal.aborted).toBe(false);
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(getSceneNotes(SID).running).toBe(false);
    // The writer's own change is still counted from nothing.
    typeEnd(editor, ' ' + 'x'.repeat(NOTES_LIMITS.minChange - 2));
    await vi.advanceTimersByTimeAsync(TIMINGS.notesGapMs);
    expect(fake.requests).toHaveLength(2);
    typeEnd(editor, 'xx');
    await idle();
    expect(fake.requests).toHaveLength(3);
  });

  it('at most 12 automatic runs an hour per book; "Check this scene" still works', async () => {
    expect(NOTES_LIMITS.autoPerWindow).toBe(12);
    expect(TIMINGS.notesWindowMs).toBe(3_600_000);
    const many = Array.from({ length: NOTES_LIMITS.autoPerWindow + 1 }, (_, i) => makeEditor(HTML, { over: { sceneId: `s-${i}` } }));
    fake.script(...many.map(() => answer([])), answer([]), answer([]));
    for (const e of many.slice(0, -1)) typeEnd(e, MORE);
    await idle();
    expect(fake.requests).toHaveLength(NOTES_LIMITS.autoPerWindow);
    const start = Date.now(); // when the twelve went
    typeEnd(many.at(-1)!, MORE);
    await vi.advanceTimersByTimeAsync(TIMINGS.notesGapMs * 2);
    expect(fake.requests).toHaveLength(NOTES_LIMITS.autoPerWindow);
    // Another book is not held back.
    const other = makeEditor(HTML, { over: { projectId: 'book-2', sceneId: 'other' } });
    typeEnd(other, MORE);
    await idle();
    expect(fake.requests).toHaveLength(NOTES_LIMITS.autoPerWindow + 1);
    getNotesActions('s-12')!.checkNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.requests).toHaveLength(NOTES_LIMITS.autoPerWindow + 2);
    typeEnd(many.at(-1)!, MORE);
    await vi.advanceTimersByTimeAsync(start + TIMINGS.notesWindowMs - Date.now() - 1);
    expect(fake.requests).toHaveLength(NOTES_LIMITS.autoPerWindow + 2);
    await vi.advanceTimersByTimeAsync(1);
    expect(fake.requests).toHaveLength(NOTES_LIMITS.autoPerWindow + 3);
  });

  it('the hourly cap is checked again as a run goes: other scenes may have used it up meanwhile', async () => {
    const many = Array.from({ length: NOTES_LIMITS.autoPerWindow }, (_, i) => makeEditor(HTML, { over: { sceneId: `s-${i}` } }));
    fake.script(...many.map(() => answer([])), answer([]));
    for (const e of many) typeEnd(e, MORE);
    await vi.advanceTimersByTimeAsync(TIMINGS.notesIdleMs / 2);
    const late = makeEditor(HTML, { over: { sceneId: 'late' } });
    typeEnd(late, MORE); // due before the others have gone
    await idle();
    expect(fake.requests).toHaveLength(NOTES_LIMITS.autoPerWindow);
  });

  it('a run Claude could not take (busy) does not count towards the gap', async () => {
    fake.script({ fail: 'overloaded' }, answer([]));
    const editor = makeEditor();
    typeEnd(editor, MORE);
    await idle();
    expect(fake.requests).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(TIMINGS.fixRetryMs);
    expect(fake.requests).toHaveLength(2);
    expect(TIMINGS.fixRetryMs).toBeLessThan(TIMINGS.notesGapMs);
  });
});

describe('notes in the text and the panel', () => {
  it('notes anchor to their quote and show in the margin and the panel; new notes are announced as a count', async () => {
    fake.script(answer([eyes, boats]));
    const editor = makeEditor();
    getNotesActions(SID)!.checkNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(notes().map((n) => [n.number, n.kind, n.quote, n.anchored, n.changed])).toEqual([
      [1, 'continuity', 'her green eyes', true, false],
      [2, 'pacing', 'Two boats broke loose', true, false],
    ]);
    expect(anchors(editor)).toEqual(['her green eyes', 'Two boats broke loose']);
    expect(markers(editor)).toEqual(['1', '2']);
    expect(getAnnouncement()?.text).toBe('Claude left 2 notes on this scene.');
    // Decorations only: the document, and so the saved text, is untouched.
    expect(docToMd(editor.getJSON())).toBe(`${P1}\n\n${P2}`);
    expect(editor.getText()).not.toContain('1');
  });

  it('a note whose quote is not exactly once in the text has no anchor and no button', async () => {
    fake.script(answer([{ ...eyes, quote: 'the', suggestion: { find: 'the', replace: 'a' } }, { ...boats, quote: 'not in the scene' }]));
    const editor = makeEditor();
    getNotesActions(SID)!.checkNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(notes().map((n) => [n.anchored, n.changed])).toEqual([
      [false, false],
      [false, false],
    ]);
    expect(anchors(editor)).toEqual([]);
    getNotesActions(SID)!.apply(notes()[0]!.id);
    expect(editor.getText()).toBe(`${P1}\n\n${P2}`);
  });

  it('a note whose passage changed loses its anchor and says so; the button then does nothing', async () => {
    fake.script(answer([eyes]));
    const editor = makeEditor();
    getNotesActions(SID)!.checkNow();
    await vi.advanceTimersByTimeAsync(0);
    const at = editor.getText().indexOf('green');
    editor.commands.insertContentAt(at + 1 + 'green'.length, 'ish'); // "greenish eyes"
    expect(notes()[0]!.changed).toBe(true);
    expect(NOTE_CHANGED_TEXT).toBe('This text has changed since the note.');
    expect(anchors(editor)).toEqual([]);
    const before = editor.getText();
    getNotesActions(SID)!.apply(notes()[0]!.id);
    expect(editor.getText()).toBe(before);
    // Typed back exactly: the note is whole again.
    editor.commands.undo();
    expect(notes()[0]!.changed).toBe(false);
  });

  it('a note never changes text; its button applies the suggestion as one undo step', async () => {
    fake.script(answer([eyes]));
    const editor = makeEditor();
    const updates = vi.fn(() => isClaudesChange());
    editor.on('update', updates);
    getNotesActions(SID)!.checkNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(updates).not.toHaveBeenCalled();
    expect(editor.getText()).toBe(`${P1}\n\n${P2}`);
    getNotesActions(SID)!.apply(notes()[0]!.id);
    expect(updates).toHaveBeenCalledTimes(1);
    expect(updates.mock.results.at(-1)!.value).toBe(true); // marked as Claude's change for the save path (step 8, F11)
    expect(editor.getText()).toContain('her grey eyes narrowed');
    expect(notes()).toEqual([]); // settled: the note leaves the list and its mark the text
    expect(anchors(editor)).toEqual([]);
    undo(editor.state, editor.view.dispatch);
    expect(editor.getText()).toBe(`${P1}\n\n${P2}`);
  });

  it('typing just after applying a note is its own undo step', async () => {
    fake.script(answer([eyes]));
    const editor = makeEditor();
    getNotesActions(SID)!.checkNow();
    await vi.advanceTimersByTimeAsync(0);
    typeEnd(editor, ' A');
    getNotesActions(SID)!.apply(notes()[0]!.id);
    typeEnd(editor, 'B');
    undo(editor.state, editor.view.dispatch);
    expect(editor.getText()).toContain('grey eyes');
    expect(editor.getText()).toMatch(/ A$/);
    undo(editor.state, editor.view.dispatch);
    expect(editor.getText()).toContain('green eyes');
  });

  it('Dismiss removes a note and its mark; dismissed notes do not return for unchanged text', async () => {
    fake.script(answer([eyes, boats]), answer([eyes, boats]));
    const editor = makeEditor();
    getNotesActions(SID)!.checkNow();
    await vi.advanceTimersByTimeAsync(0);
    getNotesActions(SID)!.dismiss(notes()[0]!.id);
    expect(notes().map((n) => [n.number, n.quote])).toEqual([[1, 'Two boats broke loose']]);
    expect(anchors(editor)).toEqual(['Two boats broke loose']);
    expect(markers(editor)).toEqual(['1']);
    getNotesActions(SID)!.checkNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.requests).toHaveLength(2);
    expect(notes().map((n) => n.quote)).toEqual(['Two boats broke loose']);
  });

  it('Show moves the caret to the passage, only when asked', async () => {
    fake.script(answer([boats]));
    const editor = makeEditor();
    typeEnd(editor, '');
    const caret = editor.state.selection.head;
    getNotesActions(SID)!.checkNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(editor.state.selection.head).toBe(caret);
    getNotesActions(SID)!.show(notes()[0]!.id);
    const start = editor.state.doc.child(0).nodeSize + 1;
    expect(editor.state.selection.from).toBe(start);
    expect(editor.state.selection.empty).toBe(true);
  });

  it('notes are kept for the session: reopening the scene finds them again by their quote', async () => {
    fake.script(answer([eyes]));
    const first = makeEditor();
    getNotesActions(SID)!.checkNow();
    await vi.advanceTimersByTimeAsync(0);
    first.destroy();
    expect(getSceneNotes(SID).notes).toEqual([]);
    const again = makeEditor();
    await vi.advanceTimersByTimeAsync(0);
    expect(notes().map((n) => [n.quote, n.anchored, n.changed])).toEqual([['her green eyes', true, false]]);
    expect(anchors(again)).toEqual(['her green eyes']);
    again.destroy();
    // Reopened with the passage gone (changed elsewhere): shown without an anchor, as changed.
    const changed = makeEditor(`<p>${P1.replace('green', 'blue')}</p><p>${P2}</p>`);
    await vi.advanceTimersByTimeAsync(0);
    expect(notes().map((n) => [n.anchored, n.changed])).toEqual([[false, true]]);
    expect(anchors(changed)).toEqual([]);
  });

  it('Notes off: no request; existing notes stay until dismissed', async () => {
    fake.script(answer([eyes]));
    const editor = makeEditor();
    getNotesActions(SID)!.checkNow();
    await vi.advanceTimersByTimeAsync(0);
    await settings('off');
    typeEnd(editor, ' More.');
    await idle();
    expect(fake.requests).toHaveLength(1);
    expect(notes()).toHaveLength(1);
    getNotesActions(SID)!.dismiss(notes()[0]!.id);
    expect(notes()).toEqual([]);
  });

  it('switching notes off aborts a request on its way', async () => {
    fake.script({ ...answer([eyes]), gate: new Promise(() => {}) });
    makeEditor();
    getNotesActions(SID)!.checkNow();
    await vi.advanceTimersByTimeAsync(0);
    await settings('off');
    expect(fake.requests[0]!.signal.aborted).toBe(true);
  });

  it('closing the scene (switch, sync pull, leaving the book) cancels; a late answer is never shown anywhere', async () => {
    let release!: () => void;
    fake.script({ ...answer([eyes]), gate: new Promise<void>((r) => (release = r)) });
    const editor = makeEditor();
    getNotesActions(SID)!.checkNow();
    await vi.advanceTimersByTimeAsync(0);
    editor.destroy();
    expect(fake.requests[0]!.signal.aborted).toBe(true);
    const other = makeEditor(HTML, { over: { sceneId: 'scene-2' } });
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(getSceneNotes(SID).notes).toEqual([]);
    expect(getSceneNotes('scene-2').notes).toEqual([]);
    expect(anchors(other)).toEqual([]);
    expect(given).toEqual([]);
  });
});

describe('outcomes', () => {
  it('a refusal shows "Claude declined to comment on this scene." and nothing else changes', async () => {
    fake.script(answer([eyes], ['A fact']), { fail: 'refused' });
    const editor = makeEditor();
    getNotesActions(SID)!.checkNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(given).toEqual([['A fact']]);
    typeEnd(editor, MORE);
    await idle();
    expect(getSceneNotes(SID).notice).toBe(NOTES_REFUSED_TEXT);
    expect(NOTES_REFUSED_TEXT).toBe('Claude declined to comment on this scene.');
    expect(notes()).toHaveLength(1);
    expect(given).toHaveLength(1);
    expect(editor.getText()).toBe(`${P1}\n\n${P2}${MORE}`);
  });

  it('too long: one plain note in the panel, no request; the API saying so gives the same note', async () => {
    const long = `<p>${'word '.repeat(NOTES_LIMITS.maxInputTokens)}</p>`;
    makeEditor(long);
    getNotesActions(SID)!.checkNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.requests).toHaveLength(0);
    expect(getSceneNotes(SID).notice).toBe(NOTES_TOO_LONG_TEXT);

    fake.script({ fail: 'too-long' });
    makeEditor(HTML, { over: { sceneId: 'scene-2' } });
    getNotesActions('scene-2')!.checkNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(getSceneNotes('scene-2').notice).toBe(NOTES_TOO_LONG_TEXT);
  });

  it.each(['incomplete', 'other'] as const)('%s: nothing shown, and the same text is not asked again by itself', async (reason) => {
    fake.script({ fail: reason });
    const editor = makeEditor();
    typeEnd(editor, MORE);
    await idle();
    expect(getSceneNotes(SID).notice).toBeNull();
    expect(notes()).toEqual([]);
    await vi.advanceTimersByTimeAsync(TIMINGS.notesGapMs);
    expect(fake.requests).toHaveLength(1);
    expect(editor.getText()).toContain('More.');
  });

  it('cut short at the token limit (thinking counts against it): the plain "too long" note, not asked again by itself', async () => {
    fake.script({ fail: 'truncated' });
    makeEditor();
    typeEnd(editors[0]!, MORE);
    await idle();
    expect(getSceneNotes(SID).notice).toBe(NOTES_TOO_LONG_TEXT);
    expect(notes()).toEqual([]);
    await vi.advanceTimersByTimeAsync(TIMINGS.notesGapMs);
    expect(fake.requests).toHaveLength(1);
  });

  it('rate limit or busy: no message of its own, asked again once Claude can be asked', async () => {
    fake.script({ fail: 'rate-limit' }, answer([boats]));
    const editor = makeEditor();
    typeEnd(editor, MORE);
    await idle();
    expect(getSceneNotes(SID).notice).toBeNull();
    await vi.advanceTimersByTimeAsync(TIMINGS.fixRetryMs);
    expect(fake.requests).toHaveLength(2);
    expect(notes()).toHaveLength(1);
    expect(editor.getText()).toContain('More.');
  });

  it('an answer of the wrong shape shows nothing and never throws into the editor', async () => {
    fake.script({ value: 'not json at all' });
    const editor = makeEditor();
    getNotesActions(SID)!.checkNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(notes()).toEqual([]);
    expect(given).toEqual([]);
    typeEnd(editor, ' Still typing.');
    expect(editor.getText()).toContain('Still typing.');
  });
});

describe('facts', () => {
  it('returned facts are handed to the book (which merges and saves them), even an empty list', async () => {
    fake.script(answer([], ['The quay floods', 'Two boats lost']), answer([], []));
    const editor = makeEditor();
    getNotesActions(SID)!.checkNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(given).toEqual([['The quay floods', 'Two boats lost']]);
    typeEnd(editor, MORE);
    await idle();
    expect(given).toEqual([['The quay floods', 'Two boats lost'], []]);
  });

  it('the assistant’s earlier facts go back after the cache breakpoint, apart from the writer’s, asking for the same wording', async () => {
    facts = { facts: ['Mara is afraid of boats', 'The quay floods'], factsEdited: ['Mara is afraid of boats'] };
    fake.script(answer([]));
    makeEditor();
    getNotesActions(SID)!.checkNow();
    await vi.advanceTimersByTimeAsync(0);
    const req = fake.requests[0]!;
    expect(req.volatile).toContain(`${NOTES_TEXT.writerFacts}:\n- Mara is afraid of boats\n\n${NOTES_TEXT.earlierFacts}:\n- The quay floods`);
    expect(req.stable.join('')).not.toContain('The quay floods');
    expect(req.instructions).toContain('keep the exact wording');
  });

  it('facts are dropped if sync changed the scene file since the run began', async () => {
    let release!: () => void;
    fake.script({ ...answer([], ['The quay floods']), gate: new Promise<void>((r) => (release = r)) }, answer([], ['Again']));
    makeEditor();
    getNotesActions(SID)!.checkNow();
    await vi.advanceTimersByTimeAsync(0);
    rev = 'rev-2';
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(given).toEqual([]);
    expect(notes()).toEqual([]); // the notes themselves are still shown
    getNotesActions(SID)!.checkNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(given).toEqual([['Again']]);
  });

  it('facts wait while the writer is editing the facts, then check sync again before going', async () => {
    let busy = true;
    let calls = 0;
    fake.script(answer([], ['The quay floods']));
    makeEditor(HTML, {
      over: {
        factsBusy: () => busy,
        revision: () => {
          calls += 1;
          if (calls === 2) sync.running = true; // a pass starts while the revision is read
          return Promise.resolve(rev);
        },
      },
    });
    getNotesActions(SID)!.checkNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(given).toEqual([]);
    expect(calls).toBe(1);
    busy = false;
    document.dispatchEvent(new Event('focusout'));
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toBe(2);
    expect(given).toEqual([]); // held again: the pass
    sync.running = false;
    for (const l of [...sync.listeners]) l();
    await vi.advanceTimersByTimeAsync(0);
    expect(given).toEqual([['The quay floods']]);
  });

  it('a held facts update rechecks the sync pass when the writer leaves the facts', async () => {
    let busy = true;
    fake.script(answer([], ['The quay floods']));
    makeEditor(HTML, { over: { factsBusy: () => busy } });
    getNotesActions(SID)!.checkNow();
    await vi.advanceTimersByTimeAsync(0);
    sync.running = true;
    busy = false;
    document.dispatchEvent(new Event('focusout'));
    await vi.advanceTimersByTimeAsync(0);
    expect(given).toEqual([]);
    sync.running = false;
    for (const l of [...sync.listeners]) l();
    await vi.advanceTimersByTimeAsync(0);
    expect(given).toEqual([['The quay floods']]);
  });

  it('facts wait while a sync pass is running, and are dropped if the scene closes first', async () => {
    fake.script(answer([], ['The quay floods']), answer([], ['Later']));
    const editor = makeEditor();
    sync.running = true;
    getNotesActions(SID)!.checkNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(given).toEqual([]);
    sync.running = false;
    for (const l of sync.listeners) l();
    await vi.advanceTimersByTimeAsync(0);
    expect(given).toEqual([['The quay floods']]);

    sync.running = true;
    getNotesActions(SID)!.checkNow();
    await vi.advanceTimersByTimeAsync(0);
    editor.destroy();
    sync.running = false;
    for (const l of [...sync.listeners]) l();
    await vi.advanceTimersByTimeAsync(0);
    expect(given).toEqual([['The quay floods']]);
  });
});

describe('keeping a note as one of the writer’s notes (step 5b Task 10, F39)', () => {
  it('gives the note’s passage as an anchor in the plain text, and null once its words are gone', async () => {
    fake.script(answer([eyes, boats]));
    const editor = makeEditor();
    getNotesActions(SID)!.checkNow();
    await vi.advanceTimersByTimeAsync(0);
    await vi.waitFor(() => expect(notes()).toHaveLength(2));
    const plain = `${P1}\n${P2}`;
    const i = plain.indexOf('her green eyes');
    expect(getNotesActions(SID)!.anchorOf(notes()[0]!.id)).toEqual(makeAnchor(plain, i, i + 14));
    expect(getNotesActions(SID)!.anchorOf(notes()[0]!.id)).toMatchObject({ quote: 'her green eyes', start: i });
    expect(getNotesActions(SID)!.anchorOf(notes()[1]!.id)).toMatchObject({ quote: 'Two boats broke loose', start: P1.length + 1, prefix: '' });
    // Its words deleted: no anchor.
    const at = editor.state.doc.textContent.indexOf('her green eyes') + 1;
    editor.view.dispatch(editor.state.tr.delete(at, at + 'her green eyes'.length));
    expect(getNotesActions(SID)!.anchorOf(notes()[0]!.id)).toBeNull();
    expect(getNotesActions(SID)!.anchorOf('no-such-note')).toBeNull();
  });

  it('marks a kept note, which stays marked when the same note comes again', async () => {
    fake.script(answer([eyes]), answer([eyes]));
    makeEditor();
    getNotesActions(SID)!.checkNow();
    await vi.advanceTimersByTimeAsync(0);
    await vi.waitFor(() => expect(notes()).toHaveLength(1));
    expect(notes()[0]!.kept).toBeUndefined();
    getNotesActions(SID)!.markKept(notes()[0]!.id);
    expect(notes()[0]!.kept).toBe(true);
    getNotesActions(SID)!.checkNow();
    await vi.advanceTimersByTimeAsync(0);
    await vi.waitFor(() => expect(fake.requests).toHaveLength(2));
    expect(notes()[0]!.kept).toBe(true);
  });
});

describe('the world’s rules (Rule the World)', () => {
  const RULES = [{ number: 1, cardId: 'c00000000001', title: 'Devourers' }];
  const BLOCK = '# The world’s rules: the writer’s settled world-building cards\n\n## [1] Devourers (board: Magic)\nThey eat salt.';
  async function worldContext(body: string) {
    return { stable: [BLOCK, 'STABLE CONTEXT'], scene: `# The scene being written: Low water\n\n${body}`, world: { rules: RULES, leftOut: [] } };
  }
  type Kinds = { properties: { notes: { items: { properties: { kind: { enum: string[] }; rule?: unknown } } } } };
  const kindsOf = (schema: unknown) => (schema as Kinds).properties.notes.items.properties.kind.enum;

  it('with rules, the request’s instructions, schema and first stable part carry the world; a world note is published with its rule', async () => {
    fake.script(answer([{ quote: 'Two boats broke loose', kind: 'world', note: 'Boats cannot break loose here.', rule: 1 }, { ...boats, quote: 'harbour light', kind: 'world', rule: 4 }]));
    makeEditor(HTML, { over: { loadContext: worldContext } });
    getNotesActions(SID)!.checkNow();
    await vi.advanceTimersByTimeAsync(0);
    await vi.waitFor(() => expect(fake.requests).toHaveLength(1));
    const req = fake.requests[0]!;
    expect(req.instructions).toContain('Also leave a "world" note');
    expect(req.stable[0]).toBe(BLOCK);
    expect(kindsOf(req.schema)).toEqual(['continuity', 'pacing', 'repetition', 'world']);
    await vi.waitFor(() => expect(notes()).toHaveLength(1));
    expect(notes()[0]).toMatchObject({ kind: 'world', note: 'Boats cannot break loose here.', rule: { cardId: 'c00000000001', title: 'Devourers' } });
  });

  it('without rules, the request is as before: no world in the instructions or the schema, and a world note is dropped', async () => {
    fake.script(answer([{ quote: 'Two boats broke loose', kind: 'world', note: 'X.', rule: 1 }]));
    makeEditor();
    getNotesActions(SID)!.checkNow();
    await vi.waitFor(() => expect(fake.requests).toHaveLength(1));
    const req = fake.requests[0]!;
    expect(req.instructions).toBe(NOTES_TEXT.instructions);
    expect(kindsOf(req.schema)).toEqual(['continuity', 'pacing', 'repetition']);
    expect(JSON.stringify(req.schema)).not.toContain('rule');
    await vi.waitFor(() => expect(getSceneNotes(SID).running).toBe(false));
    expect(notes()).toEqual([]);
  });

  it('in a screenplay the schema holds both unfilmable and world', async () => {
    fake.script(answer([]));
    makeEditor(HTML, { over: { loadContext: worldContext, script: true } });
    getNotesActions(SID)!.checkNow();
    await vi.waitFor(() => expect(fake.requests).toHaveLength(1));
    expect(kindsOf(fake.requests[0]!.schema)).toEqual(['continuity', 'pacing', 'repetition', 'unfilmable', 'world']);
    expect(fake.requests[0]!.instructions).toContain('"unfilmable"');
    expect(fake.requests[0]!.instructions).toContain('"world"');
  });
});

describe('notes inside list items (text formatting)', () => {
  it('marks a quote inside a nested item, and no quote that runs across two items', async () => {
    const html = `<p>${P1}</p><ul><li><p>Aldar, the smith.</p><ol><li><p>His hammer, Dawn, rang over the quay.</p></li></ol></li></ul><p>${P2}</p>`;
    const hammer = { quote: 'His hammer, Dawn', kind: 'continuity', note: 'It was Dusk before.', suggestion: { find: 'Dawn', replace: 'Dusk' } };
    const across = { quote: 'smith.His hammer', kind: 'pacing', note: 'Runs over.' };
    fake.script(answer([hammer, across]));
    const editor = makeEditor(html, { extra: [...ListNodes] });
    getNotesActions(SID)!.checkNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(anchors(editor)).toEqual(['His hammer, Dawn']);
    expect(notes().map((n) => [n.quote, n.anchored])).toEqual([
      ['His hammer, Dawn', true],
      ['smith.His hammer', false],
    ]);
    getNotesActions(SID)!.apply(notes()[0]!.id);
    expect(textblocks(editor.state.doc).map((b) => b.node.textContent)).toEqual([P1, 'Aldar, the smith.', 'His hammer, Dusk, rang over the quay.', P2]);
  });
});
