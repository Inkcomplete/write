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
import { Continue, continueAnnouncement, CONTINUE_TOO_LONG_NOTICE, firstSentence, resetContinueMemoryForTests } from './continuePlugin';
import { FixAsYouType, resetFixMemoryForTests } from './fixPlugin';
import { ListKeys, ListNodes } from './lists';
import { docToMd } from './markdown';
import { FakeAssistant } from '../assistant/fakeProvider';
import { setAssistant } from '../assistant/claudeProvider';
import { resetAssistantStatusForTests, setAssistantStatus } from '../assistant/status';
import { getAnnouncement, getContinueActions, getSceneAssist, resetAssistantStoreForTests } from '../assistant/assistantStore';
import { resetKeyboardForTests } from './keyboard';
import { getUsage, resetUsageForTests } from '../assistant/usage';
import { resetSettingsForTests, saveSettings } from '../settings/settings';
import { CONTINUE_LIMITS, TIMINGS } from '../assistant/defaults';
import { CONTINUE_TEXT } from '../assistant/prompts';
import { countWords } from '../project/wordCount';
import { AssistantUnavailable, abortError, type AssistantProvider, type AssistantRequest, type AssistantResult, type UnavailableReason } from '../assistant/types';

const PID = 'book-1';
const SID = 'scene-1';
let fake: FakeAssistant;
let editors: Editor[] = [];
let loaded: string[] = [];

/** Stands in for the book: the stable part and the scene with its text. */
async function loadContext(body: string) {
  loaded.push(body);
  return { stable: ['STABLE CONTEXT'], scene: `# The scene being written: Low water\n\n${body}` };
}

async function setContinue(value: 'on' | 'off', bookOff = false) {
  vi.useRealTimers();
  await saveSettings({
    assistant: { continue: value, fix: 'off' },
    perBook: { [PID]: { assistantOff: bookOff, updated: new Date().toISOString() } },
  });
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
}

beforeEach(async () => {
  await resetSettingsForTests();
  resetAssistantStatusForTests();
  resetAssistantStoreForTests();
  resetContinueMemoryForTests();
  resetFixMemoryForTests();
  resetUsageForTests();
  resetKeyboardForTests();
  loaded = [];
  fake = new FakeAssistant();
  setAssistant(fake);
  await setContinue('on');
});

afterEach(() => {
  for (const e of editors) if (!e.isDestroyed) e.destroy();
  editors = [];
  setAssistant(null);
  vi.useRealTimers();
  vi.restoreAllMocks();
  delete (window as { matchMedia?: unknown }).matchMedia;
});

function makeEditor(html: string, { withFix = false, context = loadContext, lists = false } = {}): Editor {
  const element = document.createElement('div');
  document.body.append(element);
  const extensions: AnyExtension[] = [Document, Paragraph, Text, Bold, Italic, History, Continue.configure({ projectId: PID, sceneId: SID, loadContext: context })];
  if (withFix) extensions.push(FixAsYouType.configure({ projectId: PID, sceneId: SID }));
  // As in the prose editor: the lists and their keys (Tab), after Continue.
  if (lists) extensions.push(...ListNodes, ListKeys);
  const editor = new Editor({ element, extensions, content: html });
  editors.push(editor);
  editor.view.focus();
  return editor;
}

const end = (editor: Editor) => editor.state.doc.content.size - 1;

/** Types at the end of the scene, as the writer would, leaving the caret after it. */
function typeEnd(editor: Editor, text: string) {
  const pos = end(editor);
  const tr = editor.state.tr.insertText(text, pos);
  editor.view.dispatch(tr.setSelection(TextSelection.create(tr.doc, pos + text.length)));
}

function caretTo(editor: Editor, pos: number) {
  editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, pos)));
}

const ghost = (editor: Editor) => editor.view.dom.querySelector<HTMLElement>('.continue-ghost');
const ghostText = (editor: Editor) => ghost(editor)?.textContent ?? null;
const idle = () => vi.advanceTimersByTimeAsync(TIMINGS.continueIdleMs);

function key(editor: Editor, k: string, init: KeyboardEventInit = {}): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init });
  editor.view.dom.dispatchEvent(event);
  return event;
}

const reply = (...deltas: Array<string | { reset: true }>) => ({ value: '', deltas });

/** A stream the test drives piece by piece; cancelling it rejects with AbortError, as Claude's does. */
class ManualStream implements AssistantProvider {
  readonly calls: Array<{
    req: AssistantRequest;
    text(delta: string): void;
    reset(): void;
    finish(): void;
    fail(reason: UnavailableReason): void;
  }> = [];

  stream(req: AssistantRequest, onText: (d: string) => void, onReset: () => void): Promise<AssistantResult> {
    return new Promise((resolve, reject) => {
      let text = '';
      req.signal.addEventListener('abort', () => reject(abortError()), { once: true });
      this.calls.push({
        req,
        text: (d) => {
          text += d;
          onText(d);
        },
        reset: () => {
          text = '';
          onReset();
        },
        finish: () => resolve({ value: text, usage: { input: 0, cachedRead: 0, cacheWrite: 0, output: 0 }, model: 'm' }),
        fail: (reason) => reject(new AssistantUnavailable(reason)),
      });
    });
  }
  complete(): Promise<never> {
    throw new Error('not used');
  }
  countTokens(): Promise<number> {
    return Promise.resolve(0);
  }
}

describe('continue', () => {
  it('asks 2 s after the caret rests at the very end of the scene, and on Ctrl/Cmd+Enter', async () => {
    const editor = makeEditor('<p>The river dropped.</p>');
    fake.script(reply(' The boats sat in mud.'), reply(' It rained.'));
    typeEnd(editor, ' Then');
    await vi.advanceTimersByTimeAsync(TIMINGS.continueIdleMs - 1);
    expect(fake.requests).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(fake.requests).toHaveLength(1);
    const req = fake.requests[0]!;
    expect(req.model).toBe('fast');
    expect(req.instructions).toBe(CONTINUE_TEXT.instructions);
    expect(req.stable).toEqual(['STABLE CONTEXT']);
    expect(req.volatile).toContain('# The scene being written: Low water\n\nThe river dropped. Then');
    // The exact end of the text, with its spaces, so Claude starts in the right place.
    expect(req.volatile).toContain(`${CONTINUE_TEXT.endsWith}\n«The river dropped. Then»`);
    // Room for the model's thinking, which counts against the limit; the stream stops at the first sentence anyway.
    expect(req.maxTokens).toBe(CONTINUE_LIMITS.maxTokens);
    expect(CONTINUE_LIMITS.maxTokens).toBe(2000);
    expect(req.schema).toBeUndefined();
    expect(loaded).toEqual(['The river dropped. Then']);

    // Ctrl/Cmd+Enter asks at once, without the wait.
    typeEnd(editor, ' x');
    expect(key(editor, 'Enter', { ctrlKey: true }).defaultPrevented).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.requests).toHaveLength(2);
    await idle();
    expect(fake.requests).toHaveLength(2);
  });

  it('shows the continuation as grey text that is not part of the document', async () => {
    const editor = makeEditor('<p>The river dropped.</p>', { withFix: true });
    await saveSettingsKeepingTimers({ assistant: { continue: 'on', fix: 'on' } });
    fake.script({ value: { fixes: [] } }, reply(' The boats', ' sat in mud.'));
    const updates = vi.fn();
    typeEnd(editor, ' Then');
    await vi.advanceTimersByTimeAsync(TIMINGS.fixIdleMs); // the fix check of the paragraph goes first
    editor.on('update', updates);
    await vi.advanceTimersByTimeAsync(TIMINGS.continueIdleMs);
    expect(ghostText(editor)).toBe(' The boats sat in mud.');
    expect(ghost(editor)!.getAttribute('contenteditable')).toBe('false');
    // Not in the document: not in the Markdown that is saved, journalled and synced, not counted.
    expect(editor.getText()).toBe('The river dropped. Then');
    expect(docToMd(editor.getJSON())).toBe('The river dropped. Then');
    expect(countWords(docToMd(editor.getJSON()))).toBe(4);
    expect(updates).not.toHaveBeenCalled();
    // Copying everything copies only the writer's text.
    const all = editor.state.doc.content.size;
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, 1, all - 1)));
    expect(ghost(editor)).toBeNull(); // the selection changed, so the grey text went
    const copied = editor.view.serializeForClipboard(editor.state.selection.content());
    expect(copied.text).toBe('The river dropped. Then');
    // The fix checker was asked once, about the writer's text only.
    expect(fake.requests.filter((r) => r.schema)).toHaveLength(1);
    expect(fake.requests[0]!.volatile).not.toContain('boats');
  });

  it('Tab inserts it as one undo step and removes the grey text', async () => {
    const editor = makeEditor('<p>The river dropped.</p>');
    fake.script(reply(' The boats sat in mud.'));
    typeEnd(editor, ' Then');
    await vi.advanceTimersByTimeAsync(100);
    const updates = vi.fn(() => isClaudesChange());
    editor.on('update', updates);
    await idle();
    expect(ghostText(editor)).toBe(' The boats sat in mud.');
    expect(key(editor, 'Tab').defaultPrevented).toBe(true);
    expect(editor.getText()).toBe('The river dropped. Then The boats sat in mud.');
    expect(ghost(editor)).toBeNull();
    expect(updates).toHaveBeenCalledTimes(1); // one ordinary edit, through onChange
    expect(updates.mock.results.at(-1)!.value).toBe(true); // marked as Claude's change for the save path (step 8, F11)
    expect(editor.state.selection.empty && editor.state.selection.from).toBe(end(editor));
    typeEnd(editor, ' Next');
    editor.commands.undo();
    expect(editor.getText()).toBe('The river dropped. Then The boats sat in mud.');
    editor.commands.undo();
    expect(editor.getText()).toBe('The river dropped. Then');
  });

  it('any typing, click elsewhere or Escape dismisses it and aborts a pending request', async () => {
    const stream = new ManualStream();
    setAssistant(stream);
    const editor = makeEditor('<p>The river dropped.</p>');
    const cases: Array<[string, () => void]> = [
      ['typing', () => typeEnd(editor, 'x')],
      ['moving the caret', () => caretTo(editor, 2)],
      ['a click', () => editor.view.dom.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))],
      ['Escape', () => expect(key(editor, 'Escape').defaultPrevented).toBe(true)],
      ['the tab hidden', () => hide(true)],
      ['the window losing focus', () => window.dispatchEvent(new Event('blur'))],
    ];
    for (const [what, act] of cases) {
      hide(false);
      caretTo(editor, end(editor));
      typeEnd(editor, ` ${what}.`);
      await idle();
      const call = stream.calls.at(-1)!;
      call.text(' And');
      expect(ghostText(editor), what).toBe(' And');
      act();
      expect(ghost(editor), what).toBeNull();
      expect(call.req.signal.aborted, what).toBe(true);
      call.text(' more.'); // a late piece is ignored
      await vi.advanceTimersByTimeAsync(0);
      expect(ghost(editor), what).toBeNull();
    }
    hide(false);
    // A request still loading its context is cancelled too, and never sent.
    let release!: () => void;
    const slow = makeEditor('<p>Slow.</p>', {
      context: (body) => new Promise((r) => (release = () => r({ stable: [], scene: body }))),
    });
    const before = stream.calls.length;
    typeEnd(slow, ' Text');
    await idle();
    key(slow, 'Escape');
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(stream.calls).toHaveLength(before);
    // Escape with nothing to dismiss keeps its normal behaviour.
    expect(key(slow, 'Escape').defaultPrevented).toBe(false);
  });

  it('more than one sentence in the reply is cut to the first, and the rest is not waited for', async () => {
    const stream = new ManualStream();
    setAssistant(stream);
    const editor = makeEditor('<p>The river dropped.</p>');
    typeEnd(editor, ' The boats');
    await idle();
    const call = stream.calls[0]!;
    call.text(' sat in mud.');
    expect(ghostText(editor)).toBe(' sat in mud.');
    call.text(' Gulls');
    expect(ghostText(editor)).toBe(' sat in mud.');
    expect(call.req.signal.aborted).toBe(true); // the second sentence is not paid for
    await vi.advanceTimersByTimeAsync(0);
    expect(ghostText(editor)).toBe(' sat in mud.'); // cancelling it ourselves keeps the first
    expect(getAnnouncement()?.text).toBe('Suggestion: sat in mud. Press Tab to accept.');
    key(editor, 'Tab');
    expect(editor.getText()).toBe('The river dropped. The boats sat in mud.');

    // A finished reply of several sentences, or lines, is cut too.
    fake.script(reply(' Gulls came. Then rain.'), reply(' Mud\nand more.'));
    setAssistant(fake);
    typeEnd(editor, ' Then');
    await idle();
    expect(ghostText(editor)).toBe(' Gulls came.');
    key(editor, 'Escape');
    typeEnd(editor, ' x');
    await idle();
    expect(ghostText(editor)).toBe(' Mud');
    // Usage is what the provider counted: one per request, never more.
    expect(getUsage().requests).toBe(2);
  });

  it('no request when the caret is not at the end, the scene is empty, or Continue is off', async () => {
    fake.script(reply(' never.'));
    const editor = makeEditor('<p>The river dropped.</p><p>Second.</p>');
    // Not at the very end: in the first paragraph, or with a selection.
    typeEnd(editor, ' a');
    caretTo(editor, 5);
    await idle();
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, end(editor) - 3, end(editor))));
    await idle();
    expect(key(editor, 'Enter', { metaKey: true }).defaultPrevented).toBe(false);
    // An empty scene.
    const empty = makeEditor('<p></p>');
    typeEnd(empty, ' ');
    await idle();
    expect(key(empty, 'Enter', { ctrlKey: true }).defaultPrevented).toBe(false);
    // An IME composition in progress.
    editor.view.focus();
    caretTo(editor, end(editor));
    typeEnd(editor, ' b');
    vi.spyOn(editor.view, 'composing', 'get').mockReturnValue(true);
    await idle();
    vi.restoreAllMocks();
    // Not focused.
    typeEnd(editor, ' c');
    editor.view.dom.blur();
    await idle();
    editor.view.focus();
    // Hidden tab, or a status that does not allow it.
    hide(true);
    typeEnd(editor, ' d');
    await idle();
    hide(false);
    for (const status of ['no-key', 'locked', 'off', 'offline', 'bad-key'] as const) {
      setAssistantStatus(status);
      typeEnd(editor, ' e');
      await idle();
      expect(key(editor, 'Enter', { ctrlKey: true }).defaultPrevented).toBe(false);
    }
    setAssistantStatus('ok');
    // Continue off, or the assistant off for this book.
    await setContinue('off');
    typeEnd(editor, ' f');
    await idle();
    expect(key(editor, 'Enter', { ctrlKey: true }).defaultPrevented).toBe(false);
    await setContinue('on', true);
    typeEnd(editor, ' g');
    await idle();
    expect(fake.requests).toHaveLength(0);
    // And on again: it asks.
    await setContinue('on');
    typeEnd(editor, ' h');
    await idle();
    expect(fake.requests).toHaveLength(1);
  });

  it('switching Continue off, or the status changing, removes the grey text and cancels', async () => {
    const stream = new ManualStream();
    setAssistant(stream);
    const editor = makeEditor('<p>The river dropped.</p>');
    typeEnd(editor, ' Then');
    await idle();
    stream.calls[0]!.text(' And');
    setAssistantStatus('offline');
    expect(ghost(editor)).toBeNull();
    expect(stream.calls[0]!.req.signal.aborted).toBe(true);
    setAssistantStatus('ok');
    key(editor, 'Enter', { ctrlKey: true });
    await vi.advanceTimersByTimeAsync(0);
    stream.calls[1]!.text(' And');
    await saveSettingsKeepingTimers({ assistant: { continue: 'off' } });
    expect(ghost(editor)).toBeNull();
    expect(stream.calls[1]!.req.signal.aborted).toBe(true);
  });

  it('a dismissed continuation is not requested again until the text changes', async () => {
    fake.script(reply(' One.'), reply(' Two.'), reply(' Three.'));
    const editor = makeEditor('<p>The river dropped.</p>');
    typeEnd(editor, ' Then');
    await idle();
    expect(ghostText(editor)).toBe(' One.');
    key(editor, 'Escape');
    caretTo(editor, 3);
    caretTo(editor, end(editor));
    await idle();
    expect(fake.requests).toHaveLength(1);
    // Ctrl/Cmd+Enter asks again for the same text.
    key(editor, 'Enter', { metaKey: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.requests).toHaveLength(2);
    expect(ghostText(editor)).toBe(' Two.');
    // A changed text is asked about after the wait.
    typeEnd(editor, ' x');
    await idle();
    expect(fake.requests).toHaveLength(3);
    // Text that had an answer, even after leaving and coming back to the scene.
    editor.destroy();
    const again = makeEditor('<p>The river dropped. Then x</p>');
    caretTo(again, end(again));
    await idle();
    expect(fake.requests).toHaveLength(3);
  });

  it('the grey text is hidden from screen readers and announced politely with the sentence itself, once complete', async () => {
    expect(continueAnnouncement(' the boats sat.')).toBe('Suggestion: the boats sat. Press Tab to accept.');
    expect(continueAnnouncement(' and then')).toBe('Suggestion: and then. Press Tab to accept.');
    expect(continueAnnouncement(' “Go!”')).toBe('Suggestion: “Go!” Press Tab to accept.');
    const stream = new ManualStream();
    setAssistant(stream);
    const editor = makeEditor('<p>The river dropped.</p>');
    typeEnd(editor, ' Then');
    await idle();
    stream.calls[0]!.text(' the boats');
    expect(ghost(editor)!.getAttribute('aria-hidden')).toBe('true');
    expect(getAnnouncement()).toBeNull(); // not before it is complete
    stream.calls[0]!.text(' sat.');
    stream.calls[0]!.finish();
    await vi.advanceTimersByTimeAsync(0);
    expect(getAnnouncement()).toEqual({ text: 'Suggestion: the boats sat. Press Tab to accept.', n: 1 });
    expect(ghostText(editor)).toBe(' the boats sat.');
  });

  it('Tab without a suggestion keeps its normal behaviour', async () => {
    const stream = new ManualStream();
    setAssistant(stream);
    const editor = makeEditor('<p>The river dropped.</p>');
    expect(key(editor, 'Tab').defaultPrevented).toBe(false);
    typeEnd(editor, ' Then');
    await idle();
    // Asked, nothing shown yet.
    expect(key(editor, 'Tab').defaultPrevented).toBe(false);
    expect(editor.getText()).toBe('The river dropped. Then');
  });

  it('Tab during the stream accepts what is shown, as one edit, and stops the rest', async () => {
    const stream = new ManualStream();
    setAssistant(stream);
    const editor = makeEditor('<p>The river dropped.</p>');
    typeEnd(editor, ' Then');
    await idle();
    stream.calls[0]!.text(' the boats ');
    key(editor, 'Tab');
    expect(editor.getText()).toBe('The river dropped. Then the boats');
    expect(stream.calls[0]!.req.signal.aborted).toBe(true);
    stream.calls[0]!.text(' sank.');
    expect(editor.getText()).toBe('The river dropped. Then the boats');
  });

  it('a fallback restart or a failed stream removes the whole grey text; text after a restart starts anew', async () => {
    const stream = new ManualStream();
    setAssistant(stream);
    const editor = makeEditor('<p>The river dropped.</p>');
    typeEnd(editor, ' Then');
    await idle();
    stream.calls[0]!.text(' the boats');
    stream.calls[0]!.reset();
    expect(ghost(editor)).toBeNull();
    stream.calls[0]!.text(' gulls');
    expect(ghostText(editor)).toBe(' gulls');
    stream.calls[0]!.fail('incomplete');
    await vi.advanceTimersByTimeAsync(0);
    expect(ghost(editor)).toBeNull();
    expect(key(editor, 'Tab').defaultPrevented).toBe(false);
    // With the scripted fake: a reset inside a finished stream.
    fake.script(reply(' Old', { reset: true }, ' New.'));
    setAssistant(fake);
    typeEnd(editor, ' x');
    await idle();
    expect(ghostText(editor)).toBe(' New.');
  });

  it('refusals, cut-short answers, a busy API and limits show nothing and never block typing', async () => {
    const editor = makeEditor('<p>The river dropped.</p>');
    for (const reason of ['refused', 'incomplete', 'truncated', 'overloaded', 'rate-limit', 'other'] as const) {
      fake.script({ fail: reason });
      typeEnd(editor, ` ${reason}`);
      await idle();
      expect(ghost(editor), reason).toBeNull();
      expect(getSceneAssist(SID).notice, reason).toBeNull();
      typeEnd(editor, '!');
      expect(editor.getText().endsWith(`${reason}!`)).toBe(true);
      setAssistantStatus('ok');
    }
    // A provider that throws instead of rejecting is caught too.
    setAssistant({
      ...fake,
      stream: () => {
        throw new Error('boom');
      },
    } as unknown as AssistantProvider);
    typeEnd(editor, ' y');
    await idle();
    expect(ghost(editor)).toBeNull();
    typeEnd(editor, 'z');
    expect(editor.getText().endsWith('yz')).toBe(true);
  });

  it('a scene too long for Claude is noted once in the panel, in plain words', async () => {
    const editor = makeEditor('<p>The river dropped.</p>');
    fake.script({ fail: 'too-long' }, { fail: 'too-long' });
    typeEnd(editor, ' a');
    await idle();
    expect(ghost(editor)).toBeNull();
    expect(getSceneAssist(SID).continueNotice).toBe(CONTINUE_TOO_LONG_NOTICE);
    expect(CONTINUE_TOO_LONG_NOTICE).toBe('This scene is too long for Claude to suggest a next sentence.');
    // Too long to send at all: not sent.
    const big = makeEditor('<p>Big.</p>', {
      context: async (body) => ({ stable: ['x'.repeat(CONTINUE_LIMITS.maxInputTokens * 4)], scene: body }),
    });
    typeEnd(big, ' b');
    await idle();
    expect(fake.requests).toHaveLength(1);
    expect(getSceneAssist(SID).continueNotice).toBe(CONTINUE_TOO_LONG_NOTICE);
  });

  it('closing the editor (a scene switch or a pulled sync change) cancels, and a late answer is dropped', async () => {
    const stream = new ManualStream();
    setAssistant(stream);
    const editor = makeEditor('<p>The river dropped.</p>');
    typeEnd(editor, ' Then');
    await idle();
    const call = stream.calls[0]!;
    editor.destroy();
    expect(call.req.signal.aborted).toBe(true);
    expect(() => call.text(' late')).not.toThrow();
  });

  it('a change from elsewhere (not typing) also removes it, and Tab then does nothing special', async () => {
    fake.script(reply(' The boats sat.'));
    const editor = makeEditor('<p>The river dropped.</p>');
    typeEnd(editor, ' Then');
    await idle();
    expect(ghostText(editor)).toBe(' The boats sat.');
    editor.view.dispatch(editor.state.tr.insertText('X', 1).setMeta('addToHistory', false));
    expect(ghost(editor)).toBeNull();
    expect(key(editor, 'Tab').defaultPrevented).toBe(false);
    expect(editor.getText()).toBe('XThe river dropped. Then');
  });

  it('spaces: after a space or in an empty new paragraph the grey text starts without one; after a full stop it has one', async () => {
    fake.script(reply('  The boats sat.'), reply('Gulls came.'), reply(' Rain.'));
    const editor = makeEditor('<p>The river dropped.</p>');
    typeEnd(editor, ' ');
    await idle();
    expect(ghostText(editor)).toBe('The boats sat.');
    key(editor, 'Escape');
    typeEnd(editor, 'Then.');
    await idle();
    expect(ghostText(editor)).toBe(' Gulls came.');
    key(editor, 'Escape');
    editor.commands.splitBlock();
    await idle();
    expect(fake.requests[2]!.volatile).toContain(CONTINUE_TEXT.newParagraph);
    expect(ghostText(editor)).toBe('Rain.');
    key(editor, 'Tab');
    expect(editor.state.doc.lastChild!.textContent).toBe('Rain.');
  });
});

describe('continue and fixes on the same pause', () => {
  const fixAnswer = (find: string, replace: string) => ({ value: { fixes: [{ find, replace, kind: 'typo' }] } });

  async function fixOn() {
    await saveSettingsKeepingTimers({ assistant: { continue: 'on', fix: 'on' } });
  }

  it('never starts while a fix is out; a fix landing late gives one continuation, shown once', async () => {
    let release!: () => void;
    const editor = makeEditor('<p>The river dropped.</p>', { withFix: true });
    await fixOn();
    fake.script({ ...fixAnswer('teh', 'the'), gate: new Promise<void>((r) => (release = r)) }, reply(' Gulls came.'));
    typeEnd(editor, ' Then teh boats');
    await vi.advanceTimersByTimeAsync(2100);
    expect(fake.requests.map((r) => (r.schema ? 'fix' : 'continue'))).toEqual(['fix']);
    await vi.advanceTimersByTimeAsync(3000);
    expect(fake.requests).toHaveLength(1); // still waiting for the fix
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(editor.getText()).toBe('The river dropped. Then the boats');
    // The 2 s pause after the last keystroke is long over: asked as soon as the fix settled.
    await vi.advanceTimersByTimeAsync(1);
    expect(fake.requests.map((r) => (r.schema ? 'fix' : 'continue'))).toEqual(['fix', 'continue']);
    expect(fake.requests[1]!.volatile).toContain('Then the boats');
    expect(ghostText(editor)).toBe(' Gulls came.');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(fake.requests).toHaveLength(2);
    // Shown, and announced, once (after the fix's own announcement).
    expect(getAnnouncement()).toEqual({ text: 'Suggestion: Gulls came. Press Tab to accept.', n: 2 });
  });

  it('a fix check with nothing to fix also restarts the wait from when it settled', async () => {
    let release!: () => void;
    const editor = makeEditor('<p>The river dropped.</p>', { withFix: true });
    await fixOn();
    fake.script({ value: { fixes: [] }, gate: new Promise<void>((r) => (release = r)) }, reply(' Gulls came.'));
    typeEnd(editor, ' Then the boats');
    await vi.advanceTimersByTimeAsync(2500);
    release();
    await vi.advanceTimersByTimeAsync(1);
    expect(fake.requests).toHaveLength(2); // no further 2 s wait after the fix settled
    expect(ghostText(editor)).toBe(' Gulls came.');
  });

  it('a fix check that settles quickly does not delay the continuation past 2 s after the last keystroke', async () => {
    const editor = makeEditor('<p>The river dropped.</p>', { withFix: true });
    await fixOn();
    fake.script({ value: { fixes: [] } }, reply(' Gulls came.'));
    typeEnd(editor, ' Then the boats');
    await vi.advanceTimersByTimeAsync(TIMINGS.continueIdleMs - 1);
    expect(fake.requests.map((r) => (r.schema ? 'fix' : 'continue'))).toEqual(['fix']);
    await vi.advanceTimersByTimeAsync(1);
    expect(fake.requests.map((r) => (r.schema ? 'fix' : 'continue'))).toEqual(['fix', 'continue']);
  });
});

describe('while Claude is busy or at its limit', () => {
  const kinds = () => fake.requests.map((r) => (r.schema ? 'fix' : 'continue'));

  it('sends no retries of its own and waits for the shared probe, like every other feature', async () => {
    const editor = makeEditor('<p>The river dropped.</p>');
    fake.script({ fail: 'rate-limit' }, reply(' Gulls came.'));
    typeEnd(editor, ' Then');
    await idle();
    expect(fake.requests).toHaveLength(1);
    expect(fake.requests[0]!.maxRetries).toBe(0);
    // Every pause would otherwise ask again at once.
    typeEnd(editor, ' the boats');
    await idle();
    typeEnd(editor, ' sat');
    expect(key(editor, 'Enter', { ctrlKey: true }).defaultPrevented).toBe(false);
    await idle();
    expect(fake.requests).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(TIMINGS.fixRetryMs);
    expect(fake.requests).toHaveLength(2);
    expect(fake.requests[1]!.maxRetries).toBe(0);
    expect(ghostText(editor)).toBe(' Gulls came.');
  });

  it('a waiting fix takes the one probe first; the continuation follows once Claude answers', async () => {
    const editor = makeEditor('<p>The river dropped.</p>', { withFix: true });
    await saveSettingsKeepingTimers({ assistant: { continue: 'on', fix: 'on' } });
    fake.script({ fail: 'overloaded' }, { value: { fixes: [] } }, reply(' Gulls came.'));
    typeEnd(editor, ' Then the boats');
    await vi.advanceTimersByTimeAsync(TIMINGS.fixIdleMs);
    expect(kinds()).toEqual(['fix']);
    await vi.advanceTimersByTimeAsync(TIMINGS.fixRetryMs - TIMINGS.fixIdleMs);
    expect(kinds()).toEqual(['fix']);
    await vi.advanceTimersByTimeAsync(TIMINGS.fixIdleMs + 10);
    expect(kinds()).toEqual(['fix', 'fix', 'continue']);
    expect(ghostText(editor)).toBe(' Gulls came.');
  });
});

describe('without a hardware keyboard', () => {
  function touchOnly() {
    window.matchMedia = ((query: string) =>
      ({ matches: query === '(pointer: coarse)', media: query }) as MediaQueryList) as typeof window.matchMedia;
  }

  it('is not requested automatically until a key only a hardware keyboard has is pressed', async () => {
    touchOnly();
    fake.script(reply(' Gulls came.'));
    const editor = makeEditor('<p>The river dropped.</p>');
    typeEnd(editor, ' Then');
    // Keys an on-screen keyboard also sends do not count.
    for (const k of ['a', 'Backspace', 'Enter', 'Shift']) window.dispatchEvent(new KeyboardEvent('keydown', { key: k }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Unidentified', keyCode: 229 } as KeyboardEventInit));
    await idle();
    expect(fake.requests).toHaveLength(0);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }));
    caretTo(editor, end(editor));
    typeEnd(editor, ' x');
    await idle();
    expect(fake.requests).toHaveLength(1);
  });

  it('a device that may have a keyboard (or cannot tell) asks automatically', async () => {
    fake.script(reply(' Gulls came.'));
    const editor = makeEditor('<p>The river dropped.</p>');
    typeEnd(editor, ' Then');
    await idle();
    expect(fake.requests).toHaveLength(1);
  });

  it('the suggest action asks at once, from the end of the scene, without focus in the text', async () => {
    touchOnly();
    fake.script(reply(' Gulls came.'), reply(' Rain.'));
    const editor = makeEditor('<p>The river dropped.</p>');
    caretTo(editor, 3);
    editor.view.dom.blur();
    getContinueActions(SID)!.suggest();
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.requests).toHaveLength(1);
    expect(ghostText(editor)).toBe(' Gulls came.');
    expect(getSceneAssist(SID).continueShown).toBe(true);
    // The buttons' actions: Accept puts it in, as one edit.
    getContinueActions(SID)!.accept();
    expect(editor.getText()).toBe('The river dropped. Gulls came.');
    expect(getSceneAssist(SID).continueShown).toBe(false);
    getContinueActions(SID)!.suggest();
    await vi.advanceTimersByTimeAsync(0);
    expect(ghostText(editor)).toBe(' Rain.');
    getContinueActions(SID)!.dismiss();
    expect(ghost(editor)).toBeNull();
    expect(getSceneAssist(SID).continueShown).toBe(false);
  });
});

describe('review minors', () => {
  it('a shown suggestion goes when a composition starts or the text loses focus', async () => {
    fake.script(reply(' One.'), reply(' Two.'));
    const editor = makeEditor('<p>The river dropped.</p>');
    typeEnd(editor, ' a');
    await idle();
    expect(ghostText(editor)).toBe(' One.');
    editor.view.dom.dispatchEvent(new CompositionEvent('compositionstart'));
    expect(ghost(editor)).toBeNull();
    editor.view.dom.dispatchEvent(new CompositionEvent('compositionend'));
    await vi.advanceTimersByTimeAsync(100);
    typeEnd(editor, ' b');
    await idle();
    expect(ghostText(editor)).toBe(' Two.');
    editor.view.dom.blur();
    expect(ghost(editor)).toBeNull();
  });

  it('going back to a recent text (backspace, undo) does not ask again', async () => {
    fake.script(reply(' One.'), reply(' Two.'));
    const editor = makeEditor('<p>The river dropped.</p>');
    typeEnd(editor, ' a');
    await idle();
    typeEnd(editor, 'b');
    await idle();
    expect(fake.requests).toHaveLength(2);
    editor.view.dispatch(editor.state.tr.delete(end(editor) - 1, end(editor)));
    await idle();
    expect(fake.requests).toHaveLength(2);
  });

  it('Escape while nothing is shown yet cancels but keeps its normal behaviour', async () => {
    const stream = new ManualStream();
    setAssistant(stream);
    const editor = makeEditor('<p>The river dropped.</p>');
    typeEnd(editor, ' a');
    await idle();
    expect(key(editor, 'Escape').defaultPrevented).toBe(false);
    expect(stream.calls[0]!.req.signal.aborted).toBe(true);
  });

  it('Tab during the stream accepts whole words only', async () => {
    const stream = new ManualStream();
    setAssistant(stream);
    const editor = makeEditor('<p>The river dropped.</p>');
    typeEnd(editor, ' Then');
    await idle();
    stream.calls[0]!.text(' the bo');
    expect(key(editor, 'Tab').defaultPrevented).toBe(true);
    expect(editor.getText()).toBe('The river dropped. Then the');
  });

  it('Tab before the first word is whole leaves the grey text where it is', async () => {
    const stream = new ManualStream();
    setAssistant(stream);
    const editor = makeEditor('<p>The river dropped.</p>');
    typeEnd(editor, ' Then');
    await idle();
    stream.calls[0]!.text(' th');
    expect(key(editor, 'Tab').defaultPrevented).toBe(true);
    expect(editor.getText()).toBe('The river dropped. Then');
    expect(ghostText(editor)).toBe(' th');
  });

  it('dismissing an announced suggestion takes the announcement back', async () => {
    fake.script(reply(' One.'));
    const editor = makeEditor('<p>The river dropped.</p>');
    typeEnd(editor, ' a');
    await idle();
    expect(getAnnouncement()?.text).toBe('Suggestion: One. Press Tab to accept.');
    key(editor, 'Escape');
    expect(getAnnouncement()?.text).toBe('');
  });

  it('zero-width joiners and non-joiners are kept: Persian words and emoji sequences arrive whole', async () => {
    fake.script(reply(' می\u200cخواهم بروم 👩\u200d👧.'));
    const editor = makeEditor('<p>The river dropped.</p>');
    typeEnd(editor, ' Then');
    await idle();
    expect(ghostText(editor)).toBe(' می\u200cخواهم بروم 👩\u200d👧.');
  });

  it('control and invisible characters never reach the text; a line or paragraph separator ends it', async () => {
    fake.script(reply(' The​ boats\tsat\u0007. Next'));
    const editor = makeEditor('<p>The river dropped.</p>');
    typeEnd(editor, ' Then');
    await idle();
    expect(ghostText(editor)).toBe(' The boats sat.');
  });
});

describe('Continue and lists (text formatting)', () => {
  const LIST = '<ul><li><p>Aldar, the smith.</p><ul><li><p>His hammer.</p></li></ul></li></ul>';

  it('with a suggestion on screen in a scene that holds a list, Tab accepts it', async () => {
    fake.script(reply(' The boats sat in mud.'));
    const editor = makeEditor(`${LIST}<p>The river dropped.</p>`, { lists: true });
    const list = editor.state.doc.child(0);
    typeEnd(editor, ' Then');
    await idle();
    expect(ghostText(editor)).toBe(' The boats sat in mud.');
    expect(key(editor, 'Tab').defaultPrevented).toBe(true);
    expect(editor.state.doc.lastChild!.textContent).toBe('The river dropped. Then The boats sat in mud.');
    expect(editor.state.doc.child(0).eq(list)).toBe(true);
    expect(ghost(editor)).toBeNull();
  });

  it('is not offered while the scene ends in a list', async () => {
    fake.script(reply(' never.'));
    const editor = makeEditor(`<p>The river dropped.</p>${LIST}`, { lists: true });
    typeEnd(editor, ' Then');
    await idle();
    expect(key(editor, 'Enter', { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(() => getContinueActions(SID)!.suggest()).not.toThrow();
    await idle();
    expect(fake.requests).toHaveLength(0);
    expect(ghost(editor)).toBeNull();
  });
});

describe('firstSentence', () => {
  it('cuts at the first sentence end that the next sentence confirms', () => {
    expect(firstSentence(' sat in mud. Gulls', true)).toEqual({ text: ' sat in mud.', complete: true });
    expect(firstSentence(' sat in mud. ', false)).toEqual({ text: ' sat in mud.', complete: false });
    expect(firstSentence(' sat in mud.', true)).toEqual({ text: ' sat in mud.', complete: true });
    expect(firstSentence(' sat in mud', false)).toEqual({ text: ' sat in mud', complete: false });
    expect(firstSentence('“Run!” she said. Then', false)).toEqual({ text: '“Run!” she said.', complete: true });
    expect(firstSentence('Mr. Hale came in. He', false)).toEqual({ text: 'Mr. Hale came in.', complete: true });
    expect(firstSentence('“Go.” He went.', true)).toEqual({ text: '“Go.”', complete: true });
    expect(firstSentence('Wait… What?', true)).toEqual({ text: 'Wait…', complete: true });
    expect(firstSentence('One line\nTwo', false)).toEqual({ text: 'One line', complete: true });
    expect(firstSentence('Ends here.  ', true)).toEqual({ text: 'Ends here.', complete: true });
    expect(firstSentence('J. R. Hale came. He', false)).toEqual({ text: 'J. R. Hale came.', complete: true });
    expect(firstSentence('One\rTwo', false)).toEqual({ text: 'One', complete: true });
  });
});

function hide(hidden: boolean) {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(hidden ? 'hidden' : 'visible');
  document.dispatchEvent(new Event('visibilitychange'));
}

async function saveSettingsKeepingTimers(patch: Parameters<typeof saveSettings>[0]) {
  vi.useRealTimers();
  await saveSettings(patch);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
}
