import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isClaudesChange } from '../history/claudesChange';
import { Editor } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';
import Document from '@tiptap/extension-document';
import Paragraph from '@tiptap/extension-paragraph';
import Text from '@tiptap/extension-text';
import Bold from '@tiptap/extension-bold';
import Italic from '@tiptap/extension-italic';
import History from '@tiptap/extension-history';
import { ListNodes } from './lists';
import { textblocks } from './textblocks';
import { CHANGED_TEXT, FixAsYouType, TOO_LONG_NOTICE, resetFixMemoryForTests } from './fixPlugin';
import { FakeAssistant } from '../assistant/fakeProvider';
import { setAssistant } from '../assistant/claudeProvider';
import { getAssistantStatus, resetAssistantStatusForTests, setAssistantStatus } from '../assistant/status';
import { getFixActions, getSceneAssist, resetAssistantStoreForTests, getAnnouncement } from '../assistant/assistantStore';
import { resetSettingsForTests, saveSettings } from '../settings/settings';
import { FIX_LIMITS, TIMINGS } from '../assistant/defaults';
import { AssistantUnavailable, abortError, type AssistantProvider, type AssistantResult } from '../assistant/types';

// The sync scheduler, as far as the fix plugin asks: whether a pass is running, and when one ends.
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
let fake: FakeAssistant;
let editors: Editor[] = [];

async function setFix(fix: 'on' | 'ask' | 'off', bookOff = false) {
  vi.useRealTimers();
  await saveSettings({
    assistant: { fix },
    perBook: bookOff ? { [PID]: { assistantOff: true, updated: new Date().toISOString() } } : {},
  });
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
}

beforeEach(async () => {
  await resetSettingsForTests();
  resetAssistantStatusForTests();
  resetAssistantStoreForTests();
  resetFixMemoryForTests();
  fake = new FakeAssistant();
  setAssistant(fake);
  await setFix('on');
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

function makeEditor(html: string, sceneId = SID): Editor {
  const element = document.createElement('div');
  document.body.append(element);
  const editor = new Editor({
    element,
    extensions: [Document, Paragraph, Text, Bold, Italic, ...ListNodes, History, FixAsYouType.configure({ projectId: PID, sceneId })],
    content: html,
  });
  editors.push(editor);
  return editor;
}

/** Document position of the start of paragraph `n` (0-based). */
function paraStart(editor: Editor, n: number): number {
  let pos = 0;
  for (let i = 0; i < n; i++) pos += editor.state.doc.child(i).nodeSize;
  return pos;
}

/** Types `text` at offset `offset` of paragraph `n`, leaving the caret after it. */
function typeAt(editor: Editor, n: number, offset: number, text: string) {
  const pos = paraStart(editor, n) + 1 + offset;
  const tr = editor.state.tr.insertText(text, pos);
  editor.view.dispatch(tr.setSelection(TextSelection.create(tr.doc, pos + text.length)));
}

/** Types at the end of paragraph `n`. */
function typeEnd(editor: Editor, n: number, text: string) {
  typeAt(editor, n, editor.state.doc.child(n).content.size, text);
}

/** Puts the caret at the end of the last paragraph, away from any fix. */
function caretToEnd(editor: Editor) {
  editor.commands.setTextSelection(editor.state.doc.content.size - 1);
}

const texts = (editor: Editor) => {
  const out: string[] = [];
  editor.state.doc.forEach((p) => out.push(p.textContent));
  return out;
};

const idle = () => vi.advanceTimersByTimeAsync(TIMINGS.fixIdleMs);
const answer = (...fixes: Array<[string, string]>) => ({ value: { fixes: fixes.map(([find, replace]) => ({ find, replace, kind: 'typo' })) } });

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}

describe('fix as you type', () => {
  it('asks 1.5 s after typing stops in a paragraph, once per changed paragraph', async () => {
    const editor = makeEditor('<p>First para here.</p><p>Second para.</p><p>Third para.</p>');
    fake.script(answer(), answer(), answer());
    typeEnd(editor, 1, ' More');
    await vi.advanceTimersByTimeAsync(1000);
    typeEnd(editor, 1, ' words'); // the wait starts again
    await vi.advanceTimersByTimeAsync(TIMINGS.fixIdleMs - 1);
    expect(fake.requests).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(fake.requests).toHaveLength(1);
    const req = fake.requests[0]!;
    expect(req.model).toBe('fast');
    expect(req.stable).toEqual([]);
    expect(req.schema).toBeDefined();
    // The paragraph and its two neighbours, nothing else.
    expect(req.volatile).toContain('Paragraph to check:\nSecond para. More words');
    expect(req.volatile).toContain('First para here.');
    expect(req.volatile).toContain('Third para.');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(fake.requests).toHaveLength(1);

    typeEnd(editor, 0, ' A');
    typeEnd(editor, 2, ' B');
    await idle();
    expect(fake.requests).toHaveLength(3);
  });

  it('applies a fix as one transaction that a single undo reverts', async () => {
    const editor = makeEditor('<p>One two.</p><p>Second.</p>');
    fake.script(answer(['teh', 'the']));
    const updates = vi.fn(() => isClaudesChange());
    typeAt(editor, 0, 0, 'teh cat ');
    await vi.advanceTimersByTimeAsync(100);
    editor.on('update', updates);
    await vi.advanceTimersByTimeAsync(TIMINGS.fixIdleMs);
    expect(texts(editor)).toEqual(['the cat One two.', 'Second.']);
    expect(updates).toHaveBeenCalledTimes(1);
    expect(updates.mock.results.at(-1)!.value).toBe(true); // marked as Claude's change for the save path (step 8, F11)

    // Typing right after the fix, even inside the fixed word, is a step of its own, and the writer's.
    typeAt(editor, 0, 1, 'x');
    expect(updates.mock.results.at(-1)!.value).toBe(false);
    expect(texts(editor)).toEqual(['txhe cat One two.', 'Second.']);
    editor.commands.undo();
    expect(texts(editor)).toEqual(['the cat One two.', 'Second.']);
    typeEnd(editor, 1, ' X');
    editor.commands.undo();
    expect(texts(editor)).toEqual(['the cat One two.', 'Second.']);
    editor.commands.undo();
    expect(texts(editor)).toEqual(['teh cat One two.', 'Second.']);
    editor.commands.undo();
    expect(texts(editor)).toEqual(['One two.', 'Second.']);
  });

  it('a fix is underlined and listed in the panel with before and after, and announced once', async () => {
    const editor = makeEditor('<p>Start.</p>');
    fake.script(answer(['teh', 'the'], ['adn', 'and']));
    typeAt(editor, 0, 0, 'teh cat adn dog ');
    await idle();
    expect(texts(editor)).toEqual(['the cat and dog Start.']);
    const marks = [...editor.view.dom.querySelectorAll('.fix-applied')].map((el) => el.textContent);
    expect(marks).toEqual(['the', 'and']);
    expect(getSceneAssist(SID).fixes).toEqual([
      expect.objectContaining({ before: 'adn', after: 'and', status: 'applied' }),
      expect.objectContaining({ before: 'teh', after: 'the', status: 'applied' }),
    ]);
    // One polite announcement for the answer, not one per fix or per character.
    expect(getAnnouncement()).toEqual({ text: 'Fixed 2 slips: “adn” to “and”, “teh” to “the”.', n: 1 });
  });

  it('Undo in the panel restores the original even after other typing elsewhere', async () => {
    const editor = makeEditor('<p>Start.</p><p>Other.</p>');
    fake.script(answer(['teh', 'the']));
    typeAt(editor, 0, 0, 'teh cat ');
    await idle();
    expect(texts(editor)).toEqual(['the cat Start.', 'Other.']);
    typeAt(editor, 0, 0, 'Then '); // before the fix, in its paragraph
    typeEnd(editor, 1, ' More.');
    editor.view.dispatch(editor.state.tr.insert(0, editor.schema.nodes.paragraph!.create(null, editor.schema.text('New first.'))));
    const id = getSceneAssist(SID).fixes[0]!.id;
    getFixActions(SID)!.undo(id);
    expect(texts(editor)).toEqual(['New first.', 'Then teh cat Start.', 'Other. More.']);
    expect(getSceneAssist(SID).fixes).toEqual([]);
  });

  it('a fix whose paragraph changed since the request was sent is discarded', async () => {
    // A provider that ignores cancelling, so the answer arrives whatever happens.
    let release!: (v: unknown) => void;
    const deaf: AssistantProvider = {
      complete: <T,>() =>
        new Promise<AssistantResult<T>>((r) => {
          release = (value) => r({ value: value as T, usage: { input: 0, cachedRead: 0, cacheWrite: 0, output: 0 }, model: 'x' });
        }),
      stream: () => Promise.reject(new Error('no')),
      countTokens: async () => 0,
    };
    setAssistant(deaf);
    const editor = makeEditor('<p>Start.</p>');
    typeAt(editor, 0, 0, 'teh cat ');
    await idle();
    typeEnd(editor, 0, ' Later');
    release({ fixes: [{ find: 'teh', replace: 'the', kind: 'typo' }] });
    await vi.advanceTimersByTimeAsync(0);
    expect(texts(editor)).toEqual(['teh cat Start. Later']);
  });

  it('an answer for text that changed without cancelling (a suggestion accepted meanwhile) is discarded', async () => {
    await setFix('ask');
    const gate = deferred();
    const editor = makeEditor('<p>Start.</p>');
    fake.script(answer(['dont', 'don’t']), { ...answer(['adn', 'and']), gate: gate.promise });
    typeAt(editor, 0, 0, 'dont go ');
    await idle();
    const suggestion = getSceneAssist(SID).fixes[0]!;
    typeEnd(editor, 0, ' adn more');
    await idle();
    expect(fake.requests).toHaveLength(2);
    getFixActions(SID)!.accept(suggestion.id); // the paragraph is one character longer now
    expect(texts(editor)).toEqual(['don’t go Start. adn more']);
    await setFix('on');
    fake.script(answer(['adn', 'and']));
    gate.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(texts(editor)).toEqual(['don’t go Start. adn more']);
    // The paragraph as it is now is asked about afresh.
    caretToEnd(editor);
    editor.commands.setTextSelection(1);
    await idle();
    expect(fake.requests).toHaveLength(3);
    expect(fake.requests[2]!.volatile).toContain('don’t go Start. adn more');
    expect(texts(editor)).toEqual(['don’t go Start. and more']);
  });

  it('a fix lands in the right place after edits elsewhere: other paragraphs added, removed and typed in', async () => {
    const gate = deferred();
    const editor = makeEditor('<p>Above.</p><p>Start.</p><p>Below.</p>');
    fake.script({ ...answer(['teh', 'the']), gate: gate.promise });
    typeAt(editor, 1, 0, 'teh cat ');
    await idle();
    expect(fake.requests).toHaveLength(1);
    editor.view.dispatch(editor.state.tr.insertText('New. ', 1)); // in the paragraph above
    editor.view.dispatch(editor.state.tr.insert(0, editor.schema.nodes.paragraph!.create(null, editor.schema.text('Top.'))));
    editor.view.dispatch(editor.state.tr.delete(paraStart(editor, 3), paraStart(editor, 3) + editor.state.doc.child(3).nodeSize));
    caretToEnd(editor);
    gate.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(texts(editor)).toEqual(['Top.', 'New. Above.', 'the cat Start.']);
  });

  it('typing in the paragraph aborts its pending request; typing elsewhere does not', async () => {
    const gate = deferred();
    const editor = makeEditor('<p>Start.</p><p>Other.</p>');
    fake.script({ ...answer(), gate: gate.promise });
    typeAt(editor, 0, 0, 'teh cat ');
    await idle();
    const signal = fake.requests[0]!.signal;
    typeEnd(editor, 1, ' x');
    expect(signal.aborted).toBe(false);
    typeEnd(editor, 0, ' y');
    expect(signal.aborted).toBe(true);
  });

  it('a fix whose "find" is not present exactly once in the paragraph is discarded', async () => {
    const editor = makeEditor('<p>Start.</p>');
    fake.script(answer(['teh', 'the'], ['missing', 'mising']));
    typeAt(editor, 0, 0, 'teh cat and teh dog ');
    await idle();
    expect(texts(editor)).toEqual(['teh cat and teh dog Start.']);
  });

  it('a fix that changes more than one word, or swaps a word for another, is discarded', async () => {
    const editor = makeEditor('<p>Start.</p>');
    fake.script(answer(['The cat sat', 'A dog stood'], ['cat', 'bat'], ['quickly ran', 'ran quickly']));
    typeAt(editor, 0, 0, 'The cat sat and quickly ran ');
    await idle();
    expect(texts(editor)).toEqual(['The cat sat and quickly ran Start.']);
  });

  it('never touches text inside the caret’s current word; the fix waits until the caret leaves', async () => {
    const editor = makeEditor('<p>Start.</p>');
    fake.script(answer(['teh', 'the']));
    typeEnd(editor, 0, ' teh'); // caret right after "teh"
    await idle();
    expect(texts(editor)).toEqual(['Start. teh']);
    editor.commands.setTextSelection(2);
    await vi.advanceTimersByTimeAsync(0);
    expect(texts(editor)).toEqual(['Start. the']);
    expect(editor.state.selection.from).toBe(2);
  });

  it('keeps the caret and selection where they were when a fix lands', async () => {
    const editor = makeEditor('<p>Start.</p><p>Other words here.</p>');
    fake.script(answer(['tehre', 'there']));
    typeAt(editor, 0, 0, 'tehre ');
    // Select "words" in the next paragraph.
    const p1 = paraStart(editor, 1);
    editor.commands.setTextSelection({ from: p1 + 7, to: p1 + 12 });
    await idle();
    expect(texts(editor)[0]).toBe('there Start.');
    const { from, to } = editor.state.selection;
    expect(editor.state.doc.textBetween(from, to)).toBe('words');
  });

  it('marks (bold, italic) across the fixed text are preserved', async () => {
    const editor = makeEditor('<p><em>teh</em> and t<strong>eh</strong> end</p>');
    fake.script(answer(['teh and', 'the and'], ['teh end', 'the end']));
    typeEnd(editor, 0, '.');
    caretToEnd(editor);
    editor.commands.setTextSelection(1);
    await idle();
    // The first fix is at the caret (offset 0) and waits; move away.
    caretToEnd(editor);
    await vi.advanceTimersByTimeAsync(0);
    expect(editor.getHTML()).toBe('<p><em>the</em> and t<strong>he</strong> end.</p>');
    expect(getSceneAssist(SID).fixes).toHaveLength(2);
  });

  it('"ask" mode underlines and lists the suggestion; nothing changes until Accept', async () => {
    await setFix('ask');
    const editor = makeEditor('<p>Start.</p>');
    fake.script(answer(['teh', 'the']));
    typeAt(editor, 0, 0, 'teh cat ');
    await idle();
    expect(texts(editor)).toEqual(['teh cat Start.']);
    expect([...editor.view.dom.querySelectorAll('.fix-suggested')].map((el) => el.textContent)).toEqual(['teh']);
    const [item] = getSceneAssist(SID).fixes;
    expect(item).toMatchObject({ before: 'teh', after: 'the', status: 'suggested' });
    const updates = vi.fn(() => isClaudesChange());
    editor.on('update', updates);
    getFixActions(SID)!.accept(item!.id);
    expect(texts(editor)).toEqual(['the cat Start.']);
    expect(updates.mock.results.at(-1)!.value).toBe(true); // marked as Claude's change for the save path (step 8, F11)
    expect(getSceneAssist(SID).fixes[0]).toMatchObject({ status: 'applied' });
    editor.commands.undo();
    expect(texts(editor)).toEqual(['teh cat Start.']);
  });

  it('"ask" mode: Dismiss removes the suggestion and changes nothing', async () => {
    await setFix('ask');
    const editor = makeEditor('<p>Start.</p>');
    fake.script(answer(['teh', 'the']));
    typeAt(editor, 0, 0, 'teh cat ');
    await idle();
    getFixActions(SID)!.undo(getSceneAssist(SID).fixes[0]!.id);
    expect(texts(editor)).toEqual(['teh cat Start.']);
    expect(getSceneAssist(SID).fixes).toEqual([]);
    expect(editor.view.dom.querySelectorAll('.fix-suggested')).toHaveLength(0);
  });

  it('"off" mode and per-book off: no request at all', async () => {
    await setFix('off');
    const editor = makeEditor('<p>Start.</p>');
    typeAt(editor, 0, 0, 'teh cat ');
    await vi.advanceTimersByTimeAsync(10_000);
    await setFix('on', true);
    typeAt(editor, 0, 0, 'more ');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(fake.requests).toHaveLength(0);
  });

  it('switching fixes off cancels a request; back on, the paragraph is asked about when next changed or idle', async () => {
    const gate = deferred();
    const editor = makeEditor('<p>Start.</p>');
    fake.script({ ...answer(), gate: gate.promise }, answer(['teh', 'the']));
    typeAt(editor, 0, 0, 'teh cat ');
    await idle();
    const signal = fake.requests[0]!.signal;
    await setFix('off');
    expect(signal.aborted).toBe(true);
    await setFix('on');
    typeEnd(editor, 0, 'x');
    const end = paraStart(editor, 0) + editor.state.doc.child(0).nodeSize - 1;
    editor.view.dispatch(editor.state.tr.delete(end - 1, end)); // back to the text that was never answered
    await idle();
    expect(fake.requests).toHaveLength(2);
    expect(texts(editor)).toEqual(['the cat Start.']);
  });

  it('hidden tab: no request until it is shown again', async () => {
    const editor = makeEditor('<p>Start.</p>');
    fake.script(answer());
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    typeAt(editor, 0, 0, 'teh cat ');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(fake.requests).toHaveLength(0);
    visibility.mockReturnValue('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.requests).toHaveLength(1);
  });

  it('locked, no key, offline, bad key or off: no request until the assistant can work again', async () => {
    const editor = makeEditor('<p>Start.</p>');
    fake.script(answer());
    for (const s of ['locked', 'no-key', 'offline', 'bad-key', 'off'] as const) {
      setAssistantStatus(s);
      typeEnd(editor, 0, ` ${s}`);
      await vi.advanceTimersByTimeAsync(10_000);
    }
    expect(fake.requests).toHaveLength(0);
    setAssistantStatus('ok');
    typeEnd(editor, 0, ' again');
    await idle();
    expect(fake.requests).toHaveLength(1);
  });

  it('a paragraph already checked and unchanged is not sent again', async () => {
    const editor = makeEditor('<p>Start.</p><p>Other.</p>');
    fake.script(answer());
    typeAt(editor, 0, 0, 'teh cat ');
    await idle();
    expect(fake.requests).toHaveLength(1);
    typeEnd(editor, 0, 'x');
    const end = paraStart(editor, 0) + editor.state.doc.child(0).nodeSize - 1;
    editor.view.dispatch(editor.state.tr.delete(end - 1, end));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(fake.requests).toHaveLength(1);
  });

  it('at most two requests wait at once; the rest follow as answers come', async () => {
    const gates = [deferred(), deferred()];
    const editor = makeEditor('<p>A.</p><p>B.</p><p>C.</p>');
    fake.script({ ...answer(), gate: gates[0]!.promise }, { ...answer(), gate: gates[1]!.promise }, answer());
    for (let i = 0; i < 3; i++) typeEnd(editor, i, ' words here');
    await idle();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(fake.requests).toHaveLength(2);
    expect(vi.getTimerCount()).toBe(0); // nothing spinning while it waits
    gates[0]!.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.requests).toHaveLength(3);
    gates[1]!.resolve();
  });

  it('two paragraphs with the same text are asked about once', async () => {
    const gate = deferred();
    const editor = makeEditor('<p>A.</p><p>B.</p>');
    fake.script({ ...answer(), gate: gate.promise });
    typeEnd(editor, 0, ' Same words');
    typeEnd(editor, 1, ' Same words');
    // Make both read the same.
    editor.view.dispatch(editor.state.tr.insertText('A', paraStart(editor, 1) + 1, paraStart(editor, 1) + 2));
    await idle();
    expect(fake.requests).toHaveLength(1);
    gate.resolve();
  });

  it('an undone fix is not offered again for that paragraph in this session', async () => {
    const editor = makeEditor('<p>Start.</p>');
    fake.script(answer(['teh', 'the']), answer(['teh', 'the']));
    typeAt(editor, 0, 0, 'teh cat ');
    await idle();
    expect(texts(editor)).toEqual(['the cat Start.']);
    editor.commands.undo();
    expect(texts(editor)).toEqual(['teh cat Start.']);
    expect(getSceneAssist(SID).fixes).toEqual([]);
    typeEnd(editor, 0, ' More.');
    await idle();
    expect(fake.requests).toHaveLength(2);
    expect(texts(editor)).toEqual(['teh cat Start. More.']);
  });

  it('a fix undone in one place is still made in another', async () => {
    const editor = makeEditor('<p>Start.</p><p>Other.</p>');
    fake.script(answer(['teh', 'the']), answer(['teh', 'the']));
    typeAt(editor, 0, 0, 'teh cat ');
    await idle();
    getFixActions(SID)!.undo(getSceneAssist(SID).fixes[0]!.id);
    expect(texts(editor)[0]).toBe('teh cat Start.');
    typeAt(editor, 1, 0, 'teh dog ');
    await idle();
    expect(texts(editor)).toEqual(['teh cat Start.', 'the dog Other.']);
  });

  it('provider errors set the panel state and never throw into the editor; busy is tried again later', async () => {
    const editor = makeEditor('<p>Start.</p>');
    fake.script({ fail: 'overloaded' }, answer(['teh', 'the']));
    typeAt(editor, 0, 0, 'teh cat ');
    await idle();
    expect(getAssistantStatus()).toBe('overloaded');
    expect(fake.requests).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(TIMINGS.fixRetryMs);
    expect(fake.requests).toHaveLength(2);
    expect(getAssistantStatus()).toBe('ok');
    expect(texts(editor)).toEqual(['the cat Start.']);
  });

  it('refused, unfinished, cut-short or unexpected answers show nothing and are not asked again', async () => {
    const editor = makeEditor('<p>A.</p><p>B.</p><p>C.</p><p>D.</p><p>E.</p>');
    fake.script({ fail: 'refused' }, { fail: 'incomplete' }, { fail: 'truncated' }, { fail: 'other' }, { value: 'nonsense' });
    for (let i = 0; i < 5; i++) typeEnd(editor, i, ' words here');
    await idle();
    await idle();
    await idle();
    expect(fake.requests).toHaveLength(5);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fake.requests).toHaveLength(5);
    expect(getAssistantStatus()).toBe('ok');
    expect(getSceneAssist(SID)).toEqual({ fixes: [], notice: null });
    expect(texts(editor)[0]).toBe('A. words here');
  });

  it('a paragraph too long for one request is skipped and noted once, in plain words', async () => {
    const editor = makeEditor('<p>A.</p><p>B.</p>');
    fake.script({ fail: 'too-long' });
    typeEnd(editor, 0, ` ${'word '.repeat(FIX_LIMITS.maxChars / 5)}`);
    await idle();
    expect(fake.requests).toHaveLength(0);
    expect(getSceneAssist(SID).notice).toBe(TOO_LONG_NOTICE);
    typeEnd(editor, 1, ' short words');
    await idle();
    expect(fake.requests).toHaveLength(1); // the API said too long: same plain note, no error
    expect(getSceneAssist(SID).notice).toBe(TOO_LONG_NOTICE);
    expect(getAssistantStatus()).toBe('ok');
  });

  it('empty and very short paragraphs are not sent', async () => {
    const editor = makeEditor('<p>A</p><p></p>');
    typeEnd(editor, 0, 'b');
    typeEnd(editor, 1, ' ');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(fake.requests).toHaveLength(0);
  });

  it('no fix goes in while an IME composition is in progress', async () => {
    const editor = makeEditor('<p>Start.</p><p>Other.</p>');
    fake.script(answer(['teh', 'the']));
    typeAt(editor, 0, 0, 'teh cat ');
    caretToEnd(editor);
    const composing = vi.spyOn(editor.view, 'composing', 'get').mockReturnValue(true);
    await idle();
    expect(texts(editor)[0]).toBe('teh cat Start.');
    composing.mockReturnValue(false);
    editor.view.dom.dispatchEvent(new Event('compositionend'));
    await vi.advanceTimersByTimeAsync(0);
    expect(texts(editor)[0]).toBe('the cat Start.');
  });

  it('closing the editor (scene switch, pulled change, leaving the book) cancels requests and drops late answers', async () => {
    const gate = deferred();
    const editor = makeEditor('<p>Start.</p>');
    fake.script({ ...answer(['teh', 'the']), gate: gate.promise });
    typeAt(editor, 0, 0, 'teh cat ');
    await idle();
    const signal = fake.requests[0]!.signal;
    editor.destroy();
    expect(signal.aborted).toBe(true);
    const next = makeEditor('<p>teh cat Start.</p>', 'scene-2');
    gate.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(texts(next)).toEqual(['teh cat Start.']);
    expect(getSceneAssist(SID)).toEqual({ fixes: [], notice: null });
    expect(getFixActions(SID)).toBeNull();
  });

  it('a provider that throws synchronously or rejects oddly never reaches the editor', async () => {
    const throwing: AssistantProvider = {
      complete: () => {
        throw new Error('boom');
      },
      stream: () => Promise.reject(abortError()),
      countTokens: async () => 0,
    };
    setAssistant(throwing);
    const editor = makeEditor('<p>Start.</p>');
    typeAt(editor, 0, 0, 'teh cat ');
    await idle();
    setAssistant({ ...throwing, complete: () => Promise.reject(new AssistantUnavailable('other')) });
    typeEnd(editor, 0, ' x');
    await idle();
    expect(texts(editor)).toEqual(['teh cat Start. x']);
  });
});

describe('fix round 1', () => {
  // C-1: a fix is tracked by its whole word.
  it('Ctrl/Cmd+Z of a fix that removed a letter at the end of a word marks it undone; panel Undo then writes nothing', async () => {
    const editor = makeEditor('<p>Start.</p>');
    fake.script(answer(['untill', 'until']));
    typeAt(editor, 0, 0, 'Wait untill dawn. ');
    await idle();
    expect(texts(editor)).toEqual(['Wait until dawn. Start.']);
    const id = getSceneAssist(SID).fixes[0]!.id;
    editor.commands.undo();
    expect(texts(editor)).toEqual(['Wait untill dawn. Start.']);
    expect(getSceneAssist(SID).fixes).toEqual([]);
    expect(editor.view.dom.querySelectorAll('.fix-applied')).toHaveLength(0);
    getFixActions(SID)!.undo(id);
    expect(texts(editor)).toEqual(['Wait untill dawn. Start.']);
  });

  it('a fix undone with Ctrl/Cmd+Z is not applied again after an edit elsewhere in the paragraph', async () => {
    const editor = makeEditor('<p>Start.</p>');
    fake.script(answer(['untill', 'until']), answer(['untill', 'until']));
    typeAt(editor, 0, 0, 'Wait untill dawn. ');
    await idle();
    editor.commands.undo();
    typeEnd(editor, 0, ' More.');
    await idle();
    expect(fake.requests).toHaveLength(2);
    expect(texts(editor)).toEqual(['Wait untill dawn. Start. More.']);
    expect(getSceneAssist(SID).fixes).toEqual([]);
  });

  it('when the word changed after the fix, panel Undo changes nothing and the row says so', async () => {
    const editor = makeEditor('<p>Start.</p>');
    fake.script(answer(['teh', 'the']));
    typeAt(editor, 0, 0, 'teh cat ');
    await idle();
    expect(texts(editor)).toEqual(['the cat Start.']);
    typeAt(editor, 0, 3, 're'); // "there"
    const [row] = getSceneAssist(SID).fixes;
    expect(row).toMatchObject({ before: 'teh', after: 'the', changed: true });
    expect(CHANGED_TEXT).toBe('This text has changed since the fix.');
    getFixActions(SID)!.undo(row!.id);
    expect(texts(editor)).toEqual(['there cat Start.']);
    expect(editor.view.dom.querySelectorAll('.fix-applied')).toHaveLength(0);
    // Typed back to the fixed word: the fix is whole again.
    const p = paraStart(editor, 0) + 1;
    editor.view.dispatch(editor.state.tr.delete(p + 3, p + 5));
    expect(getSceneAssist(SID).fixes[0]).toMatchObject({ changed: false });
    getFixActions(SID)!.undo(row!.id);
    expect(texts(editor)).toEqual(['teh cat Start.']);
  });

  // Rule 12: tracking.
  it('a fixed word deleted leaves the list, and the word typed again can be fixed again', async () => {
    const editor = makeEditor('<p>Start.</p>');
    fake.script(answer(['teh', 'the']), answer(['teh', 'the']));
    typeAt(editor, 0, 0, 'teh cat ');
    await idle();
    expect(texts(editor)).toEqual(['the cat Start.']);
    const p = paraStart(editor, 0) + 1;
    editor.view.dispatch(editor.state.tr.delete(p, p + 3));
    expect(getSceneAssist(SID).fixes).toEqual([]);
    typeAt(editor, 0, 0, 'teh big');
    caretToEnd(editor);
    await idle();
    expect(fake.requests).toHaveLength(2);
    expect(texts(editor)).toEqual(['the big cat Start.']);
    expect(getSceneAssist(SID).fixes).toHaveLength(1);
    expect(getSceneAssist(SID).fixes[0]).toMatchObject({ changed: false, status: 'applied' });
  });

  it('redo of a fix undone with Ctrl/Cmd+Z brings its row back', async () => {
    const editor = makeEditor('<p>Start.</p>');
    fake.script(answer(['teh', 'the']));
    typeAt(editor, 0, 0, 'teh cat ');
    await idle();
    editor.commands.undo();
    expect(texts(editor)).toEqual(['teh cat Start.']);
    expect(getSceneAssist(SID).fixes).toEqual([]);
    editor.commands.redo();
    expect(texts(editor)).toEqual(['the cat Start.']);
    expect(getSceneAssist(SID).fixes).toEqual([expect.objectContaining({ before: 'teh', after: 'the', changed: false, status: 'applied' })]);
    expect(editor.view.dom.querySelectorAll('.fix-applied')).toHaveLength(1);
    getFixActions(SID)!.undo(getSceneAssist(SID).fixes[0]!.id);
    expect(texts(editor)).toEqual(['teh cat Start.']);
  });

  it('once part of the fixed word is deleted, the row stays changed even if the writer types it back', async () => {
    const editor = makeEditor('<p>Start.</p>');
    fake.script(answer(['teh', 'the']));
    typeAt(editor, 0, 0, 'teh cat ');
    await idle();
    const p = paraStart(editor, 0) + 1;
    editor.view.dispatch(editor.state.tr.delete(p + 2, p + 3)); // "th"
    expect(getSceneAssist(SID).fixes[0]).toMatchObject({ changed: true });
    typeAt(editor, 0, 2, 'e'); // typed back by the writer
    expect(texts(editor)).toEqual(['the cat Start.']);
    const [row] = getSceneAssist(SID).fixes;
    expect(row).toMatchObject({ changed: true });
    getFixActions(SID)!.undo(row!.id);
    expect(texts(editor)).toEqual(['the cat Start.']);
  });

  // Ruling 2: the caret never moves because a fix landed.
  it('a fix landing before the caret in its paragraph leaves the caret where it was: the next "." goes there', async () => {
    const editor = makeEditor('<p>Start.</p><p>Other words.</p>');
    fake.script(answer(['untill', 'until']));
    typeAt(editor, 0, 0, 'Wait untill dawn and then');
    // The caret sits after "then", in the middle of the paragraph.
    await idle();
    expect(texts(editor)[0]).toBe('Wait until dawn and thenStart.');
    editor.view.dispatch(editor.state.tr.insertText('.'));
    expect(texts(editor)[0]).toBe('Wait until dawn and then.Start.');
  });

  it('a fix landing in another paragraph leaves the caret where it was', async () => {
    const editor = makeEditor('<p>One.</p><p>Two words here.</p>');
    fake.script(answer(['untill', 'until']));
    typeAt(editor, 0, 0, 'Wait untill dawn ');
    const p1 = paraStart(editor, 1) + 1;
    editor.commands.setTextSelection(p1 + 3); // after "Two"
    await idle();
    expect(texts(editor)).toEqual(['Wait until dawn One.', 'Two words here.']);
    editor.view.dispatch(editor.state.tr.insertText('.'));
    expect(texts(editor)).toEqual(['Wait until dawn One.', 'Two. words here.']);
  });

  // Ruling 4: no SDK retries; one probe at a time while Claude is busy or at its limit.
  it('fix requests ask the SDK not to retry by itself', async () => {
    const editor = makeEditor('<p>Start.</p>');
    fake.script(answer());
    typeAt(editor, 0, 0, 'teh cat ');
    await idle();
    expect(fake.requests[0]!.maxRetries).toBe(0);
  });

  // Ruling 3: the prompt keeps real words unless the sentence is ungrammatical without the change.
  it('tells Claude to change a real word only when the sentence is ungrammatical without the change', async () => {
    const editor = makeEditor('<p>Start.</p>');
    fake.script(answer());
    typeAt(editor, 0, 0, 'teh cat ');
    await idle();
    const sent = fake.requests[0]!.instructions;
    expect(sent).toMatch(/real, correctly spelt word only when the sentence is ungrammatical without the change/);
    expect(sent).toMatch(/Never add or remove a comma/);
  });

  it('while busy, one probe at a time: 30 s, then doubling; a success lets the queue go again', async () => {
    const editor = makeEditor('<p>A.</p><p>B.</p><p>C.</p>');
    fake.script({ fail: 'overloaded' }, { fail: 'overloaded' }, { fail: 'overloaded' }, answer(), answer(), answer());
    for (let i = 0; i < 3; i++) typeEnd(editor, i, ' words here');
    await idle();
    expect(fake.requests).toHaveLength(2); // both out before Claude said it was busy
    expect(getAssistantStatus()).toBe('overloaded');
    await vi.advanceTimersByTimeAsync(TIMINGS.fixRetryMs - 1);
    expect(fake.requests).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(fake.requests).toHaveLength(3); // one probe, not one per paragraph
    await vi.advanceTimersByTimeAsync(2 * TIMINGS.fixRetryMs - 1);
    expect(fake.requests).toHaveLength(3);
    await vi.advanceTimersByTimeAsync(1);
    expect(fake.requests).toHaveLength(4); // the probe succeeds
    expect(getAssistantStatus()).toBe('ok');
    // (A zero wait set during a fake-timer tick runs 1 ms later.)
    await vi.advanceTimersByTimeAsync(1);
    expect(fake.requests).toHaveLength(6); // the rest of the queue, at once
  });

  it('the wait between probes stops growing at 10 minutes', async () => {
    const editor = makeEditor('<p>A.</p>');
    fake.script(...Array.from({ length: 7 }, () => ({ fail: 'rate-limit' as const })));
    typeEnd(editor, 0, ' words here');
    await idle();
    // 30 s, 60 s, 120 s, 240 s, 480 s, then 600 s (capped), 600 s.
    for (const wait of [30, 60, 120, 240, 480, 600]) await vi.advanceTimersByTimeAsync(wait * 1000);
    expect(fake.requests).toHaveLength(7);
    expect(TIMINGS.fixRetryMaxMs).toBe(600_000);
  });

  // Rule 11: Retry-After is a floor: max(Retry-After, current backoff), never under 1 s.
  it('waits for a Retry-After longer than the backoff', async () => {
    const editor = makeEditor('<p>A.</p>');
    fake.script({ fail: 'rate-limit', retryAfterMs: 45_000 }, answer());
    typeEnd(editor, 0, ' words here');
    await idle();
    await vi.advanceTimersByTimeAsync(44_999);
    expect(fake.requests).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(fake.requests).toHaveLength(2);
  });

  it.each([5_000, 0, -3_000])('a Retry-After of %i ms never shortens the backoff (30 s)', async (retryAfterMs) => {
    const editor = makeEditor('<p>A.</p>');
    fake.script({ fail: 'rate-limit', retryAfterMs }, answer());
    typeEnd(editor, 0, ' words here');
    await idle();
    await vi.advanceTimersByTimeAsync(29_999);
    expect(fake.requests).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(fake.requests).toHaveLength(2);
  });

  // Ruling 5: a large paste is not checked until the writer edits it.
  it('a paste of more than 3 paragraphs is not checked; a pasted paragraph is checked once the writer edits it', async () => {
    const editor = makeEditor('<p>Start.</p>');
    fake.script(answer(['teh', 'the']));
    editor.commands.setTextSelection(editor.state.doc.content.size - 1);
    editor.view.pasteHTML(
      '<p>teh one here</p><p>teh two here</p><p>teh three here</p><p>teh four here</p>',
      new Event('paste') as ClipboardEvent,
    );
    await vi.advanceTimersByTimeAsync(10_000);
    expect(fake.requests).toHaveLength(0);
    typeEnd(editor, 2, '!');
    caretToEnd(editor);
    await idle();
    expect(fake.requests).toHaveLength(1);
    expect(fake.requests[0]!.volatile).toContain('Paragraph to check:\nteh three here!');
  });

  it('a paste of a deep list that the editor flattens counts as one paste: nothing is checked', async () => {
    const editor = makeEditor('<p>Start.</p><p></p>');
    fake.script(answer(['teh', 'the']), answer(['teh', 'the']), answer(['teh', 'the']), answer(['teh', 'the']));
    editor.commands.setTextSelection(editor.state.doc.content.size - 1);
    // Six paragraphs, four levels deep: the paste is skipped, and the flattening that follows it
    // (an appended transaction without the paste's mark) must be skipped with it.
    editor.view.pasteHTML(
      '<ul><li>teh a<ul><li>teh b<ul><li>teh c<ul><li>teh d</li><li>teh e</li><li>teh f</li></ul></li></ul></li></ul></li></ul>',
      new Event('paste') as ClipboardEvent,
    );
    // It was flattened to three levels, so the appended transaction did run.
    expect(texts(editor).join('|')).toContain('teh f');
    let deepest = 0;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === 'listItem') deepest = Math.max(deepest, editor.state.doc.resolve(pos).depth);
    });
    expect(deepest).toBe(5); // an item at the third level (doc > ul > li > ul > li > ul > li)
    await vi.advanceTimersByTimeAsync(10_000);
    expect(fake.requests).toHaveLength(0);
    expect(texts(editor).join('|')).not.toContain('the ');
  });

  it('a small paste (up to 3 paragraphs) is checked like typing', async () => {
    const editor = makeEditor('<p>Start.</p>');
    fake.script(answer(), answer());
    editor.commands.setTextSelection(editor.state.doc.content.size - 1);
    editor.view.pasteHTML('<p>one two</p><p>three four</p>', new Event('paste') as ClipboardEvent);
    await idle();
    expect(fake.requests.length).toBeGreaterThan(0);
  });

  it('a small paste into a list that the editor then puts in shape is still checked like typing (Task 4 review, minor 2)', async () => {
    const editor = makeEditor('<ul><li><p>Start here.</p><ul><li><p>Deep</p></li></ul></li></ul>');
    fake.script(answer(), answer(), answer());
    let at = 0;
    editor.state.doc.descendants((node, pos) => {
      if (node.isText && node.text === 'Deep') at = pos + 4;
    });
    editor.commands.setTextSelection(at);
    // Two items in two lists of one kind: inside an item they are joined into one list after the paste.
    editor.view.pasteHTML('<ul><li>one two</li></ul><ul><li>three four</li></ul>', new Event('paste') as ClipboardEvent);
    expect(texts(editor).join('|')).toContain('three four');
    await idle();
    expect(fake.requests.length).toBeGreaterThan(0);
  });

  // Ruling 6.
  it('"ask" mode never lists the same suggestion twice', async () => {
    await setFix('ask');
    const editor = makeEditor('<p>Start.</p>');
    fake.script(answer(['teh', 'the']), answer(['teh', 'the']));
    typeAt(editor, 0, 0, 'teh cat ');
    await idle();
    typeEnd(editor, 0, ' More.');
    await idle();
    expect(fake.requests).toHaveLength(2);
    expect(getSceneAssist(SID).fixes).toHaveLength(1);
  });

  it('a suggestion whose word changed offers nothing and says so', async () => {
    await setFix('ask');
    const editor = makeEditor('<p>Start.</p>');
    fake.script(answer(['teh', 'the']));
    typeAt(editor, 0, 0, 'teh cat ');
    await idle();
    typeAt(editor, 0, 3, 'n'); // "tehn"
    const [row] = getSceneAssist(SID).fixes;
    expect(row).toMatchObject({ changed: true });
    getFixActions(SID)!.accept(row!.id);
    expect(texts(editor)[0]).toBe('tehn cat Start.');
  });

  it('no fix goes in while a sync pass is running; it goes in when the pass ends', async () => {
    const editor = makeEditor('<p>Start.</p>');
    fake.script(answer(['teh', 'the']));
    typeAt(editor, 0, 0, 'teh cat ');
    sync.running = true;
    await idle();
    expect(texts(editor)).toEqual(['teh cat Start.']);
    sync.running = false;
    for (const l of sync.listeners) l();
    await vi.advanceTimersByTimeAsync(0);
    expect(texts(editor)).toEqual(['the cat Start.']);
  });

  it('a fix held for the caret is dropped after two minutes', async () => {
    const editor = makeEditor('<p>Start.</p>');
    fake.script(answer(['teh', 'the']));
    typeEnd(editor, 0, ' teh');
    await idle();
    await vi.advanceTimersByTimeAsync(FIX_LIMITS.holdMs);
    editor.commands.setTextSelection(2);
    await vi.advanceTimersByTimeAsync(0);
    expect(texts(editor)).toEqual(['Start. teh']);
  });

  it('passes story-bible names to the guard', async () => {
    const element = document.createElement('div');
    document.body.append(element);
    const editor = new Editor({
      element,
      extensions: [Document, Paragraph, Text, History, FixAsYouType.configure({ projectId: PID, sceneId: SID, names: () => ['thorne'] })],
      content: '<p>Start.</p>',
    });
    editors.push(editor);
    fake.script(answer(['thorne', 'thorn']));
    typeAt(editor, 0, 0, 'the thorne grew ');
    await idle();
    expect(texts(editor)).toEqual(['the thorne grew Start.']);
  });
});

describe('fixes inside list items (text formatting)', () => {
  const LIST = '<p>Before the list.</p><ul><li><p>First item here.</p></li><li><p>Second item.</p><ol><li><p>Inner item.</p></li></ol></li></ul><p>After the list.</p>';

  /** The text blocks' texts, items' paragraphs included, in reading order. */
  const blockTexts = (editor: Editor) => textblocks(editor.state.doc).map((b) => b.node.textContent);

  /** Types at the end of the text block holding `text`, leaving the caret after it. */
  function typeAfter(editor: Editor, text: string, typed: string) {
    const block = textblocks(editor.state.doc).find((b) => b.node.textContent === text)!;
    const pos = block.pos + 1 + block.node.content.size;
    const tr = editor.state.tr.insertText(typed, pos);
    editor.view.dispatch(tr.setSelection(TextSelection.create(tr.doc, pos + typed.length)));
  }

  it('checks an item as a paragraph and puts the fix in that item', async () => {
    const editor = makeEditor(LIST);
    fake.script(answer(['teh', 'the']));
    typeAfter(editor, 'Second item.', ' teh end');
    caretToEnd(editor);
    await idle();
    expect(fake.requests).toHaveLength(1);
    expect(fake.requests[0]!.volatile).toContain('Paragraph to check:\nSecond item. teh end');
    expect(blockTexts(editor)).toEqual(['Before the list.', 'First item here.', 'Second item. the end', 'Inner item.', 'After the list.']);
    expect(editor.state.doc.childCount).toBe(3); // the list is still one list
  });

  it('the neighbours of an item are the text blocks before and after it', async () => {
    const editor = makeEditor(LIST);
    fake.script(answer(), answer());
    typeAfter(editor, 'Second item.', ' More');
    caretToEnd(editor);
    await idle();
    const req = fake.requests[0]!.volatile;
    expect(req).toContain('First item here.');
    expect(req).toContain('Inner item.');
    expect(req).not.toContain('Before the list.');
    expect(req).not.toContain('After the list.');
    typeAfter(editor, 'First item here.', ' Yes');
    typeAfter(editor, 'Inner item.', ' Yes');
    caretToEnd(editor);
    await idle();
    expect(fake.requests.map((r) => r.volatile.match(/Paragraph to check:\n(.*)/)![1])).toEqual(['Second item. More', 'First item here. Yes', 'Inner item. Yes']);
    expect(fake.requests[1]!.volatile).toContain('Before the list.');
    expect(fake.requests[2]!.volatile).toContain('After the list.');
  });

  it('in an item, a suggestion is accepted there and a fix is undone there from the panel', async () => {
    await setFix('ask');
    const editor = makeEditor(LIST);
    fake.script(answer(['teh', 'the']));
    typeAfter(editor, 'Inner item.', ' teh end');
    caretToEnd(editor);
    await idle();
    const [item] = getSceneAssist(SID).fixes;
    getFixActions(SID)!.accept(item!.id);
    expect(blockTexts(editor)[3]).toBe('Inner item. the end');
    expect(getSceneAssist(SID).fixes[0]).toMatchObject({ status: 'applied' });
    getFixActions(SID)!.undo(item!.id);
    expect(blockTexts(editor)[3]).toBe('Inner item. teh end');
  });
});
