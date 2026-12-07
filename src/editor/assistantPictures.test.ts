// Step 7, Task 8 (preflight F22, owner default G13): the editor's requests to Claude when the
// scene holds pictures, and what comes back into the text. Every request goes through the real
// context builder (src/assistant/context.ts); none may carry a picture's path, id, caption or
// bytes. Nothing Claude sends back can add, remove or change a picture line: every way an answer
// goes into the text acts inside one paragraph, and an answer that carries a picture marker or a
// picture's path is refused.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Editor, type AnyExtension } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';
import Document from '@tiptap/extension-document';
import Paragraph from '@tiptap/extension-paragraph';
import Text from '@tiptap/extension-text';
import Bold from '@tiptap/extension-bold';
import Italic from '@tiptap/extension-italic';
import History from '@tiptap/extension-history';
import { Continue, resetContinueMemoryForTests } from './continuePlugin';
import { FixAsYouType, resetFixMemoryForTests } from './fixPlugin';
import { Notes, resetNotesMemoryForTests } from './notesPlugin';
import { Picture } from './pictureNode';
import { docToMd, mdToDoc } from './markdown';
import { FakeAssistant, type FakeStep } from '../assistant/fakeProvider';
import { setAssistant } from '../assistant/claudeProvider';
import { resetAssistantStatusForTests } from '../assistant/status';
import { getContinueActions, getNotesActions, getSceneNotes, resetAssistantStoreForTests } from '../assistant/assistantStore';
import { resetKeyboardForTests } from './keyboard';
import { resetSettingsForTests, saveSettings } from '../settings/settings';
import { TIMINGS } from '../assistant/defaults';
import { CONTINUE_TEXT } from '../assistant/prompts';
import { buildContext } from '../assistant/context';
import { writePictureLine } from '../project/pictures';
import type { SceneMeta } from '../project/types';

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
const ID = 'k3v9q2m8x1ab';
const CAPTION = 'At dawn, by J. Fenn';
const LINE = writePictureLine({ id: ID, ext: 'jpg', description: 'A heron on the weir', caption: CAPTION });
const DECORATION = writePictureLine({ id: 'z9y8x7w6v5u4', ext: 'png', description: '' });
const P1 = 'The tide rose over the quay while Mara watched from the sea wall, her green eyes narrowed against the spray.';
const P2 = 'Two boats broke loose and drifted out past the harbour light before anyone could reach them in time.';

let fake: FakeAssistant;
let editors: Editor[] = [];

/** The context as the app builds it, for a book of this one scene. */
async function loadContext(body: string) {
  const meta: SceneMeta = {
    id: SID, title: 'Low water', synopsis: '', status: 'first-draft', pov: '', place: '',
    wordTarget: null, updated: '2026-12-05T10:00:00.000Z', facts: [], factsEdited: [],
  };
  return buildContext({ manifest: { binder: [{ id: SID, type: 'scene' }] }, scenes: [{ meta, body }], currentSceneId: SID, bible: [] });
}

async function assistant(on: { fix?: 'on' | 'off'; continue?: 'on' | 'off'; notes?: 'on' | 'off' }) {
  vi.useRealTimers();
  await saveSettings({ assistant: { fix: on.fix ?? 'off', continue: on.continue ?? 'off', notes: on.notes ?? 'off' } });
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
}

beforeEach(async () => {
  await resetSettingsForTests();
  resetAssistantStatusForTests();
  resetAssistantStoreForTests();
  resetContinueMemoryForTests();
  resetFixMemoryForTests();
  resetNotesMemoryForTests();
  resetKeyboardForTests();
  fake = new FakeAssistant();
  setAssistant(fake);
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

function makeEditor(md: string, extensions: AnyExtension[]): Editor {
  const element = document.createElement('div');
  document.body.append(element);
  const editor = new Editor({ element, extensions: [Document, Paragraph, Text, Bold, Italic, History, Picture, ...extensions], content: mdToDoc(md) });
  editors.push(editor);
  editor.view.focus();
  return editor;
}

/** Every request so far, as the text it would put on the wire. */
const wire = () => JSON.stringify(fake.requests.map(({ signal: _signal, ...rest }) => rest));

function expectNothingOfThePicture(): void {
  const sent = wire();
  expect(sent).not.toContain('](images/');
  expect(sent).not.toContain('images/');
  expect(sent).not.toContain(ID);
  expect(sent).not.toContain('z9y8x7w6v5u4');
  expect(sent).not.toContain(CAPTION);
  expect(sent).not.toContain('blob:');
}

/** The picture lines of the editor's text, as saved. */
const pictureLines = (editor: Editor) => docToMd(editor.getJSON()).split('\n').filter((l) => l.includes('](images/'));

function caretToEnd(editor: Editor) {
  editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, editor.state.doc.content.size - 1)));
}

function typeEnd(editor: Editor, text: string) {
  const pos = editor.state.doc.content.size - 1;
  const tr = editor.state.tr.insertText(text, pos);
  editor.view.dispatch(tr.setSelection(TextSelection.create(tr.doc, pos + text.length)));
}

const reply = (...deltas: string[]): FakeStep => ({ value: '', deltas });
const ghost = (editor: Editor) => editor.view.dom.querySelector('.continue-ghost')?.textContent ?? null;

describe('continue with a picture in the scene', () => {
  beforeEach(() => assistant({ continue: 'on' }));

  it('the scene goes with `[picture: <description>]` and `[picture]`; the continuation goes in after the text, the pictures untouched', async () => {
    const editor = makeEditor(`${P1}\n\n${LINE}\n\n${DECORATION}\n\nThe river dropped.`, [Continue.configure({ projectId: PID, sceneId: SID, loadContext })]);
    fake.script(reply(' The boats sat in mud.'));
    const before = pictureLines(editor);
    typeEnd(editor, ' Then');
    await vi.advanceTimersByTimeAsync(TIMINGS.continueIdleMs);
    expect(fake.requests).toHaveLength(1);
    expect(fake.requests[0]!.volatile).toContain(`${P1}\n\n[picture: A heron on the weir]\n\n[picture]\n\nThe river dropped. Then`);
    expectNothingOfThePicture();
    expect(ghost(editor)).toBe(' The boats sat in mud.');
    getContinueActions(SID)!.accept();
    expect(pictureLines(editor)).toEqual(before);
    expect(docToMd(editor.getJSON())).toBe(`${P1}\n\n${LINE}\n\n${DECORATION}\n\nThe river dropped. Then The boats sat in mud.`);
  });

  it('a scene that ends in a picture (only the gap cursor after it): nothing is asked, by the panel or by Ctrl/Cmd+Enter', async () => {
    const editor = makeEditor(`${P1}\n\n${LINE}`, [Continue.configure({ projectId: PID, sceneId: SID, loadContext })]);
    const md = docToMd(editor.getJSON());
    getContinueActions(SID)!.suggest();
    editor.view.dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true }));
    await vi.advanceTimersByTimeAsync(TIMINGS.continueIdleMs * 2);
    expect(fake.requests).toHaveLength(0);
    expect(docToMd(editor.getJSON())).toBe(md);
  });

  it('the caret on the empty line after a closing picture: Claude is told a new paragraph starts after the picture, and its words go there', async () => {
    const editor = makeEditor(`${P1}\n\n${LINE}`, [Continue.configure({ projectId: PID, sceneId: SID, loadContext })]);
    // As the editor leaves it after inserting a picture at the end: an empty paragraph to type in.
    editor.view.dispatch(editor.state.tr.insert(editor.state.doc.content.size, editor.schema.nodes.paragraph!.create()));
    caretToEnd(editor);
    fake.script(reply('The heron lifted.'));
    getContinueActions(SID)!.suggest();
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.requests).toHaveLength(1);
    const { volatile } = fake.requests[0]!;
    expect(volatile).toContain(`${P1}\n\n[picture: A heron on the weir]\n\n${CONTINUE_TEXT.newParagraph}`);
    expectNothingOfThePicture();
    getContinueActions(SID)!.accept();
    expect(docToMd(editor.getJSON())).toBe(`${P1}\n\n${LINE}\n\nThe heron lifted.`);
  });

  for (const [what, answer] of [
    ['a picture marker', ' [picture: A heron on the weir] It flew.'],
    ['a picture line', ` ![A heron](images/${ID}.jpg)`],
  ] as const) {
    it(`a continuation that carries ${what} is refused: nothing to accept, the text unchanged`, async () => {
      const editor = makeEditor(`${P1}\n\n${LINE}\n\nThe river dropped.`, [Continue.configure({ projectId: PID, sceneId: SID, loadContext })]);
      fake.script(reply(answer));
      const md = docToMd(editor.getJSON());
      caretToEnd(editor);
      getContinueActions(SID)!.suggest();
      await vi.advanceTimersByTimeAsync(0);
      expect(fake.requests).toHaveLength(1);
      expect(ghost(editor)).toBeNull();
      getContinueActions(SID)!.accept();
      expect(docToMd(editor.getJSON())).toBe(md);
    });
  }
});

describe('fix as you type next to a picture', () => {
  beforeEach(() => assistant({ fix: 'on' }));
  const fixes = (...pairs: Array<[string, string]>): FakeStep => ({ value: { fixes: pairs.map(([find, replace]) => ({ find, replace, kind: 'typo' })) } });

  it('the paragraph and its neighbours go without the picture; the fix lands and the picture line is byte-identical', async () => {
    const editor = makeEditor(`${LINE}\n\nThe heron stood in teh water.\n\n${DECORATION}`, [FixAsYouType.configure({ projectId: PID, sceneId: SID })]);
    fake.script(fixes(['teh', 'the']));
    const before = pictureLines(editor);
    // Type in the paragraph between the two pictures.
    const pos = editor.state.doc.child(0).nodeSize + editor.state.doc.child(1).nodeSize - 1;
    editor.view.dispatch(editor.state.tr.insertText(' Still.', pos));
    await vi.advanceTimersByTimeAsync(TIMINGS.fixIdleMs);
    expect(fake.requests).toHaveLength(1);
    expect(fake.requests[0]!.volatile).toBe('Paragraph to check:\nThe heron stood in teh water. Still.');
    expectNothingOfThePicture();
    await vi.advanceTimersByTimeAsync(TIMINGS.fixIdleMs * 4);
    expect(docToMd(editor.getJSON())).toBe(`${LINE}\n\nThe heron stood in the water. Still.\n\n${DECORATION}`);
    expect(pictureLines(editor)).toEqual(before);
  });

  it('a fix that would bring a picture marker into the text is refused', async () => {
    const editor = makeEditor(`${LINE}\n\nThe heron, picture: still.`, [FixAsYouType.configure({ projectId: PID, sceneId: SID })]);
    fake.script(fixes(['picture:', '[picture:']));
    const pos = editor.state.doc.content.size - 1;
    editor.view.dispatch(editor.state.tr.insertText(' Yes.', pos));
    await vi.advanceTimersByTimeAsync(TIMINGS.fixIdleMs * 5);
    expect(fake.requests).toHaveLength(1);
    expect(docToMd(editor.getJSON())).toBe(`${LINE}\n\nThe heron, picture: still. Yes.`);
  });
});

describe('notes with a picture in the scene', () => {
  beforeEach(() => assistant({ notes: 'on' }));
  const notesOn = () =>
    Notes.configure({
      projectId: PID,
      sceneId: SID,
      loadContext,
      facts: () => ({ facts: [], factsEdited: [] }),
      onFacts: () => {},
      revision: () => Promise.resolve('rev-1'),
    });
  const answer = (notes: unknown[]): FakeStep => ({ value: { notes, facts: [] } });

  it('the scene goes with descriptions only; a note on the marker finds no place; a suggestion next to the picture leaves its line byte-identical', async () => {
    const editor = makeEditor(`${P1}\n\n${LINE}\n\n${P2}`, [notesOn()]);
    fake.script(
      answer([
        { quote: '[picture: A heron on the weir]', kind: 'continuity', note: 'Say more about the heron.', suggestion: { find: 'heron', replace: 'egret' } },
        { quote: 'Two boats broke loose', kind: 'pacing', note: 'Slow this?', suggestion: { find: 'Two', replace: 'Three' } },
      ]),
    );
    const before = pictureLines(editor);
    getNotesActions(SID)!.checkNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.requests).toHaveLength(1);
    expect(fake.requests[0]!.volatile).toContain(`${P1}\n\n[picture: A heron on the weir]\n\n${P2}`);
    expectNothingOfThePicture();
    const notes = getSceneNotes(SID).notes;
    expect(notes.map((n) => n.anchored)).toEqual([false, true]);
    getNotesActions(SID)!.apply(notes[0]!.id); // no place in the text: nothing happens
    getNotesActions(SID)!.apply(notes[1]!.id);
    expect(docToMd(editor.getJSON())).toBe(`${P1}\n\n${LINE}\n\n${P2.replace('Two', 'Three')}`);
    expect(pictureLines(editor)).toEqual(before);
  });

  it('a suggestion that would bring a picture marker or path into the text is not offered', async () => {
    const editor = makeEditor(`${P1}\n\n${LINE}\n\n${P2}`, [notesOn()]);
    fake.script(
      answer([
        { quote: 'Two boats broke loose', kind: 'continuity', note: 'Show the heron here.', suggestion: { find: 'Two', replace: '[picture: A heron] Two' } },
        { quote: 'drifted out past', kind: 'continuity', note: 'Picture?', suggestion: { find: 'drifted', replace: `drifted ](images/${ID}.jpg)` } },
      ]),
    );
    getNotesActions(SID)!.checkNow();
    await vi.advanceTimersByTimeAsync(0);
    const notes = getSceneNotes(SID).notes;
    expect(notes).toHaveLength(2);
    expect(notes.every((n) => !n.suggestion)).toBe(true);
    for (const n of notes) getNotesActions(SID)!.apply(n.id);
    expect(docToMd(editor.getJSON())).toBe(`${P1}\n\n${LINE}\n\n${P2}`);
  });
});
