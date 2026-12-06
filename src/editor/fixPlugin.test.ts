import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Editor } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';
import Document from '@tiptap/extension-document';
import Paragraph from '@tiptap/extension-paragraph';
import Text from '@tiptap/extension-text';
import Bold from '@tiptap/extension-bold';
import Italic from '@tiptap/extension-italic';
import History from '@tiptap/extension-history';
import { FixAsYouType, TOO_LONG_NOTICE, resetFixMemoryForTests } from './fixPlugin';
import { FakeAssistant } from '../assistant/fakeProvider';
import { setAssistant } from '../assistant/claudeProvider';
import { getAssistantStatus, resetAssistantStatusForTests, setAssistantStatus } from '../assistant/status';
import { getFixActions, getSceneAssist, resetAssistantStoreForTests, getAnnouncement } from '../assistant/assistantStore';
import { resetSettingsForTests, saveSettings } from '../settings/settings';
import { FIX_LIMITS, TIMINGS } from '../assistant/defaults';
import { AssistantUnavailable, abortError, type AssistantProvider, type AssistantResult } from '../assistant/types';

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
    extensions: [Document, Paragraph, Text, Bold, Italic, History, FixAsYouType.configure({ projectId: PID, sceneId })],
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
    const updates = vi.fn();
    typeAt(editor, 0, 0, 'teh cat ');
    await vi.advanceTimersByTimeAsync(100);
    editor.on('update', updates);
    await vi.advanceTimersByTimeAsync(TIMINGS.fixIdleMs);
    expect(texts(editor)).toEqual(['the cat One two.', 'Second.']);
    expect(updates).toHaveBeenCalledTimes(1);

    // Typing right after the fix, even inside the fixed word, is a step of its own.
    typeAt(editor, 0, 1, 'x');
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
    getFixActions(SID)!.accept(item!.id);
    expect(texts(editor)).toEqual(['the cat Start.']);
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
