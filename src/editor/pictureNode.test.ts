// A picture in the text (step 7, Task 5a): a block atom with no text. Notes, undo, word counts and
// the Markdown stay what they were; nothing remote is ever loaded.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Editor, getSchema } from '@tiptap/core';
import Document from '@tiptap/extension-document';
import Paragraph from '@tiptap/extension-paragraph';
import Text from '@tiptap/extension-text';
import Bold from '@tiptap/extension-bold';
import Italic from '@tiptap/extension-italic';
import History from '@tiptap/extension-history';
import { NodeSelection, TextSelection } from '@tiptap/pm/state';
import { undo } from '@tiptap/pm/history';
import { Node as PMNode } from '@tiptap/pm/model';
import { docToMd, mdToDoc } from './markdown';
import { IN_TRASH, NOT_HERE, NOT_IN_BOOK, Picture, pictureAt, type PictureSource, type PictureState } from './pictureNode';
import { NoteMarks, type NoteMarksOptions } from './noteMarksPlugin';
import { ListNodes } from './lists';
import { FocusedUndo } from './focusedUndo';
import { findAnchor, makeAnchor, plainTextOfDoc, plainTextOfMarkdown } from '../notes/anchor';
import { selectionAnchor } from '../app/NotesMargin';
import { countWords } from '../project/wordCount';
import type { Note } from '../notes/fold';

const ID = 'abcdefghij12';
const ID2 = 'zzzzzzzzzzz9';
const LINE = `![A heron on the weir](images/${ID}.jpg "At dawn")`;
const BODY = `The lamp at the top was dark.\n\n${LINE}\n\nThe wind had found the broken pane.`;

let editors: Editor[] = [];
afterEach(() => {
  for (const e of editors) if (!e.isDestroyed) e.destroy();
  editors = [];
  vi.restoreAllMocks();
});

const schema = getSchema([Document, Paragraph, Text, Bold, Italic, Picture]);
const docOf = (md: string) => PMNode.fromJSON(schema, mdToDoc(md));

function source(states: Record<string, PictureState>, problems: Record<string, string> = {}) {
  const listeners = new Set<(what: 'pictures' | 'problems') => void>();
  const s: PictureSource & { changed(what?: 'pictures' | 'problems'): void } = {
    load: vi.fn(async (id: string) => states[id] ?? { kind: 'not-in-book' }),
    problem: (id: string) => problems[id] ?? null,
    subscribe: (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    changed: (what = 'pictures') => listeners.forEach((fn) => fn(what)),
  };
  return s;
}

function mount(body: string, more: { source?: PictureSource; onFile?: (f: File, at: number | null) => void; noteMarks?: NoteMarksOptions } = {}) {
  const updates: string[] = [];
  const editor = new Editor({
    element: document.body.appendChild(document.createElement('div')),
    extensions: [
      Document,
      Paragraph,
      Text,
      Bold,
      Italic,
      ...ListNodes,
      History,
      FocusedUndo,
      Picture.configure({ source: more.source ?? null, onFile: more.onFile ?? null }),
      ...(more.noteMarks ? [NoteMarks.configure(more.noteMarks)] : []),
    ],
    content: mdToDoc(body),
    onUpdate: ({ editor: e }) => updates.push(docToMd(e.getJSON())),
  });
  editors.push(editor);
  return { editor, updates };
}

const flush = () => new Promise((r) => setTimeout(r, 0));
const key = (editor: Editor, k: string) => editor.view.dom.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
const picturePos = (editor: Editor) => {
  let at = -1;
  editor.state.doc.forEach((n, pos) => {
    if (at < 0 && n.type.name === 'picture') at = pos;
  });
  return at;
};

describe('the picture node in the editor', () => {
  it('loads a scene with a picture and writes it back unchanged; loading is not an edit', () => {
    const m = mount(BODY);
    expect(m.editor.state.doc.child(1).type.name).toBe('picture');
    expect(m.editor.state.doc.child(1).attrs).toMatchObject({ id: ID, ext: 'jpg', description: 'A heron on the weir', caption: 'At dawn' });
    expect(docToMd(m.editor.getJSON())).toBe(BODY);
    expect(m.updates).toEqual([]);
  });

  it('inserting a picture is one edit and one undo step; undoing it leaves the text as it was', () => {
    const m = mount('One.\n\nTwo.');
    m.editor.commands.setTextSelection(5); // end of “One.”
    m.editor.commands.insertPicture({ id: ID, ext: 'jpg', description: 'd', caption: null });
    expect(m.updates.at(-1)).toBe(`One.\n\n![d](images/${ID}.jpg)\n\nTwo.`);
    expect(m.updates).toHaveLength(1);
    undo(m.editor.state, m.editor.view.dispatch);
    expect(m.updates.at(-1)).toBe('One.\n\nTwo.');
  });

  it('inserting while words are selected keeps them: the picture goes after their paragraph (review M1)', () => {
    const m = mount('One.\n\nTwo words here.\n\nThree.');
    m.editor.commands.setTextSelection({ from: 8, to: 17 }); // “wo words ”
    m.editor.commands.insertPicture({ id: ID, ext: 'jpg', description: 'd', caption: null });
    expect(m.updates.at(-1)).toBe(`One.\n\nTwo words here.\n\n![d](images/${ID}.jpg)\n\nThree.`);
    // A selection across paragraphs: after the paragraph it ends in.
    m.editor.commands.setTextSelection({ from: 2, to: 9 });
    m.editor.commands.insertPicture({ id: ID2, ext: 'png', description: 'e', caption: null });
    expect(m.updates.at(-1)).toBe(`One.\n\nTwo words here.\n\n![e](images/${ID2}.png)\n\n![d](images/${ID}.jpg)\n\nThree.`);
    // A selected picture is kept too.
    m.editor.commands.setNodeSelection(picturePos(m.editor));
    m.editor.commands.insertPicture({ id: 'qqqqqqqqqqq1', ext: 'jpg', description: 'f', caption: null });
    expect(m.updates.at(-1)).toContain(`![e](images/${ID2}.png)\n\n![f](images/qqqqqqqqqqq1.jpg)\n\n![d]`);
  });

  it('with the caret in a list the picture goes after the whole list', () => {
    const body = '<!-- list -->\n\n- one\n\n    - two\n\n- three\n\nAfter.';
    for (const word of ['one', 'two', 'three']) {
      const m = mount(body);
      let at = -1;
      m.editor.state.doc.descendants((n, pos) => void (n.isText && n.text === word && (at = pos + 1)));
      m.editor.commands.setTextSelection(at);
      m.editor.commands.insertPicture({ id: ID, ext: 'jpg', description: 'd', caption: null });
      const types: string[] = [];
      m.editor.state.doc.forEach((n) => types.push(n.type.name));
      expect(types).toEqual(['bulletList', 'picture', 'paragraph']);
      expect(m.updates.at(-1)).toBe(`<!-- list -->\n\n- one\n\n    - two\n\n- three\n\n![d](images/${ID}.jpg)\n\nAfter.`);
    }
    // At the end of the text, the paragraph to type in comes after the picture.
    const m = mount('<!-- list -->\n\n- one');
    m.editor.commands.setTextSelection(3);
    m.editor.commands.insertPicture({ id: ID, ext: 'jpg', description: 'd', caption: null });
    const types: string[] = [];
    m.editor.state.doc.forEach((n) => types.push(n.type.name));
    expect(types).toEqual(['bulletList', 'picture', 'paragraph']);
  });

  it('a picture at the end gets a paragraph after it to type in, which is not written while empty', () => {
    const m = mount('One.');
    m.editor.commands.setTextSelection(5);
    m.editor.commands.insertPicture({ id: ID, ext: 'png', description: 'd', caption: 'c' });
    expect(m.editor.state.doc.lastChild!.type.name).toBe('paragraph');
    expect(m.editor.state.selection.from).toBe(m.editor.state.doc.content.size - 1);
    expect(m.updates.at(-1)).toBe(`One.\n\n![d](images/${ID}.png "c")`);
    m.editor.commands.insertContent('Three.');
    expect(m.updates.at(-1)).toBe(`One.\n\n![d](images/${ID}.png "c")\n\nThree.`);
  });

  it('Backspace at the start of the paragraph after a picture selects it first, and removes it on the second press', () => {
    const m = mount(BODY);
    const after = picturePos(m.editor) + 1 + 1; // the next paragraph's start
    m.editor.view.dispatch(m.editor.state.tr.setSelection(TextSelection.create(m.editor.state.doc, after)));
    key(m.editor, 'Backspace');
    expect(m.editor.state.selection).toBeInstanceOf(NodeSelection);
    expect((m.editor.state.selection as NodeSelection).node.type.name).toBe('picture');
    expect(m.updates).toEqual([]);
    key(m.editor, 'Backspace');
    expect(m.updates.at(-1)).toBe('The lamp at the top was dark.\n\nThe wind had found the broken pane.');
  });

  it('Delete at the end of the paragraph before a picture selects it first too', () => {
    const m = mount(BODY);
    m.editor.view.dispatch(m.editor.state.tr.setSelection(TextSelection.create(m.editor.state.doc, picturePos(m.editor) - 1)));
    key(m.editor, 'Delete');
    expect((m.editor.state.selection as NodeSelection).node?.type.name).toBe('picture');
    expect(m.updates).toEqual([]);
  });

  it('changing a description or caption changes that line only', () => {
    const m = mount(BODY);
    m.editor.commands.updatePicture(pictureAt(m.editor.state.doc, picturePos(m.editor))!, { description: 'A grey heron', caption: null });
    expect(m.updates.at(-1)).toBe(BODY.replace(LINE, `![A grey heron](images/${ID}.jpg)`));
  });

  describe('the picture changed is found by its id when the text changed meanwhile (4+5 M4)', () => {
    const B = `![A boat](images/${ID2}.png)`;
    const nth = (editor: Editor, n: number) => {
      const at: number[] = [];
      editor.state.doc.forEach((node, pos) => void (node.type.name === 'picture' && at.push(pos)));
      return at[n]!;
    };

    it('another picture now at the old position is never changed', () => {
      const m = mount(`Start.\n\n${LINE}\n\n${B}`);
      const target = pictureAt(m.editor.state.doc, nth(m.editor, 0))!;
      const oldPos = nth(m.editor, 0);
      // Rebuilt from another device: the boat now stands where the heron was.
      m.editor.commands.setContent(mdToDoc(`Start.\n\n${B}\n\n${LINE}`));
      expect(m.editor.state.doc.nodeAt(oldPos)!.attrs.id).toBe(ID2);
      expect(m.editor.commands.updatePicture(target, { description: 'A grey heron', caption: null })).toBe(true);
      expect(m.updates.at(-1)).toBe(`Start.\n\n${B}\n\n![A grey heron](images/${ID}.jpg)`);
    });

    it('the same picture used twice: the use chosen is the one changed', () => {
      const m = mount(`${LINE}\n\nMiddle.\n\n${LINE}`);
      const target = pictureAt(m.editor.state.doc, nth(m.editor, 1))!;
      m.editor.commands.setContent(mdToDoc(`New first line.\n\n${LINE}\n\nMiddle.\n\n${LINE}`));
      m.editor.commands.updatePicture(target, { description: 'Second', caption: null });
      expect(m.updates.at(-1)).toBe(`New first line.\n\n${LINE}\n\nMiddle.\n\n![Second](images/${ID}.jpg)`);
    });

    it('a picture no longer in the text: nothing is changed, and the command says so', () => {
      const m = mount(`Start.\n\n${LINE}\n\n${B}`);
      const target = pictureAt(m.editor.state.doc, nth(m.editor, 0))!;
      m.editor.commands.setContent(mdToDoc(`Start.\n\n${B}`));
      const before = m.updates.length;
      expect(m.editor.commands.updatePicture(target, { description: 'A grey heron', caption: null })).toBe(false);
      expect(m.updates).toHaveLength(before);
      expect(docToMd(m.editor.getJSON())).toBe(`Start.\n\n${B}`);
    });
  });

  it('FocusedUndo still keeps the browser’s undo out while the text has no focus', () => {
    const m = mount(BODY);
    m.editor.commands.setTextSelection(3);
    m.editor.commands.insertContent('x');
    const ev = new InputEvent('beforeinput', { inputType: 'historyUndo', bubbles: true, cancelable: true });
    m.editor.view.dom.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    expect(m.updates).toHaveLength(1);
  });
});

describe('what the writer sees', () => {
  it('the picture from the store through a blob: URL, revoked when the node view goes', async () => {
    const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test/1');
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const s = source({ [ID]: { kind: 'here', blob: new Blob([new Uint8Array([0xff, 0xd8, 0xff])]) } });
    const m = mount(BODY, { source: s });
    await flush();
    const img = m.editor.view.dom.querySelector('figure.picture img') as HTMLImageElement;
    expect(img.getAttribute('src')).toBe('blob:test/1');
    expect(img.alt).toBe('A heron on the weir');
    expect(m.editor.view.dom.querySelector('figure.picture figcaption')!.textContent).toBe('At dawn');
    expect(create).toHaveBeenCalledTimes(1);
    m.editor.commands.setNodeSelection(picturePos(m.editor));
    m.editor.commands.deleteSelection();
    expect(revoke).toHaveBeenCalledWith('blob:test/1');
  });

  it('a placeholder for a picture in the book’s trash says where it is (Replace picture… review M1)', async () => {
    const s = source({ [ID]: { kind: 'in-trash' } });
    const m = mount(`${BODY}\n\n![Gone](images/${ID2}.png)`, { source: s });
    await flush();
    const [first, second] = [...m.editor.view.dom.querySelectorAll('figure.picture')];
    expect(first!.textContent).toContain('A heron on the weir');
    expect(first!.textContent).toContain('This picture is in the trash. Restore it from the Trash screen.');
    expect(IN_TRASH).toBe('This picture is in the trash. Restore it from the Trash screen.');
    expect(second!.textContent).toContain(NOT_IN_BOOK);
    expect(second!.textContent).not.toContain(IN_TRASH);
  });

  it('a framed placeholder with the description: not on this device yet, or not in the book', async () => {
    const s = source({ [ID]: { kind: 'away' } });
    const m = mount(`${BODY}\n\n![Gone](images/${ID2}.png)`, { source: s });
    await flush();
    const [first, second] = [...m.editor.view.dom.querySelectorAll('figure.picture')];
    expect(first!.querySelector('img')).toBeNull();
    expect(first!.textContent).toContain('A heron on the weir');
    expect(first!.textContent).toContain(NOT_HERE);
    expect(NOT_HERE).toBe('Picture not on this device yet.');
    expect(second!.textContent).toContain('Gone');
    expect(second!.textContent).toContain(NOT_IN_BOOK);
    expect(NOT_IN_BOOK).toBe('This picture is not in the book.');
    // When the picture arrives it is shown.
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test/2');
    (s.load as ReturnType<typeof vi.fn>).mockImplementation(async (id: string) => (id === ID ? { kind: 'here', blob: new Blob([]) } : { kind: 'not-in-book' }));
    s.changed();
    await flush();
    expect(first!.querySelector('img')!.getAttribute('src')).toBe('blob:test/2');
  });

  it('passes that change nothing reload nothing; the picture shown stays the same element (review I1)', async () => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test/3');
    const problems: Record<string, string> = {};
    const s = source({ [ID]: { kind: 'here', key: 'digest-1', blob: new Blob([new Uint8Array([0xff, 0xd8, 0xff])]) } }, problems);
    const m = mount(BODY, { source: s });
    await flush();
    const img = m.editor.view.dom.querySelector('figure.picture img');
    expect(s.load).toHaveBeenCalledTimes(1);
    // Problems published again with nothing new for this picture: no reload.
    for (let i = 0; i < 5; i++) s.changed('problems');
    await flush();
    expect(s.load).toHaveBeenCalledTimes(1);
    // The book's pictures changed, this one's bytes did not: read again, the same <img> kept.
    s.changed('pictures');
    await flush();
    expect(s.load).toHaveBeenCalledTimes(2);
    expect(m.editor.view.dom.querySelector('figure.picture img')).toBe(img);
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
    // Its own problem changed: said, and read again.
    problems[ID] = 'Trouble.';
    s.changed('problems');
    await flush();
    expect(m.editor.view.dom.querySelector('.picture-trouble')!.textContent).toBe('Trouble.');
    expect(s.load).toHaveBeenCalledTimes(3);
    expect(m.editor.view.dom.querySelector('figure.picture img')).toBe(img);
  });

  it('a picture that cannot reach the storage says so on the picture', async () => {
    const s = source({ [ID]: { kind: 'away' } }, { [ID]: 'This picture is too large for your storage.' });
    const m = mount(BODY, { source: s });
    await flush();
    expect(m.editor.view.dom.querySelector('.picture-trouble')!.textContent).toBe('This picture is too large for your storage.');
  });

  it('pasted HTML with a remote <img> gives no picture and no image element; the text around it is kept', () => {
    const m = mount('One.');
    m.editor.commands.setTextSelection(5);
    m.editor.view.pasteHTML('<p>Look <img src="https://example.com/x.jpg" alt="x"> here</p><img src="https://example.com/y.png">', new Event('paste') as ClipboardEvent);
    expect(m.editor.view.dom.querySelector('img')).toBeNull();
    let pictures = 0;
    m.editor.state.doc.descendants((n) => void (n.type.name === 'picture' && pictures++));
    expect(pictures).toBe(0);
    expect(m.updates.at(-1)).toContain('Look');
  });

  it('a pasted or dropped image file goes to the host; nothing is inserted by itself', () => {
    const onFile = vi.fn();
    const m = mount('One.', { onFile });
    const file = new File([new Uint8Array([0x89, 0x50])], 'p.png', { type: 'image/png' });
    const handled = m.editor.view.someProp('handlePaste', (f) => f(m.editor.view, { clipboardData: { files: [file], getData: () => '' } } as unknown as ClipboardEvent, null as never));
    expect(handled).toBe(true);
    expect(onFile).toHaveBeenCalledWith(file, null);
    const text = new File(['hi'], 'a.txt', { type: 'text/plain' });
    expect(m.editor.view.someProp('handlePaste', (f) => f(m.editor.view, { clipboardData: { files: [text], getData: () => '' } } as unknown as ClipboardEvent, null as never))).toBeFalsy();
    expect(m.updates).toEqual([]);
  });
});

describe('a paste with an image file on the clipboard (final review I1)', () => {
  /** A paste event as a browser fires it: a clipboard of the given types and files. */
  function paste(m: ReturnType<typeof mount>, data: Record<string, string>, files: File[]) {
    const event = new Event('paste', { bubbles: true, cancelable: true });
    const clipboardData = { files, types: [...Object.keys(data), ...(files.length ? ['Files'] : [])], getData: (t: string) => data[t] ?? '' };
    Object.defineProperty(event, 'clipboardData', { value: clipboardData });
    m.editor.view.dom.dispatchEvent(event);
  }
  const png = () => new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'image.png', { type: 'image/png' });
  let fetches: ReturnType<typeof vi.fn>;
  afterEach(() => expect(fetches).not.toHaveBeenCalled());
  const setup = () => {
    fetches = vi.fn();
    vi.stubGlobal('fetch', fetches);
    const onFile = vi.fn();
    const m = mount('One.', { onFile });
    m.editor.commands.setTextSelection(5);
    return { m, onFile };
  };
  afterEach(() => vi.unstubAllGlobals());

  it('text only: the text is pasted', () => {
    const { m, onFile } = setup();
    paste(m, { 'text/plain': ' Two.' }, []);
    expect(onFile).not.toHaveBeenCalled();
    expect(m.updates.at(-1)).toBe('One. Two.');
  });

  it('an image only: the picture goes to the host and nothing is inserted', () => {
    const { m, onFile } = setup();
    const file = png();
    paste(m, {}, [file]);
    expect(onFile).toHaveBeenCalledWith(file, null);
    expect(m.updates).toEqual([]);
  });

  it('an image with only an <img> as HTML (a copied picture): the picture goes to the host, nothing is fetched', () => {
    const { m, onFile } = setup();
    const file = png();
    paste(m, { 'text/html': '<meta charset="utf-8"><img src="https://example.com/x.png" alt="">' }, [file]);
    expect(onFile).toHaveBeenCalledWith(file, null);
    expect(m.updates).toEqual([]);
    expect(m.editor.view.dom.querySelector('img')).toBeNull();
  });

  it('text and an image (a word processor or spreadsheet): the text is pasted, no picture dialog', () => {
    const { m, onFile } = setup();
    paste(m, { 'text/plain': ' Two.' }, [png()]);
    expect(onFile).not.toHaveBeenCalled();
    expect(m.updates.at(-1)).toBe('One. Two.');
  });

  it('HTML text and an image: the text is pasted, no picture dialog, nothing is fetched', () => {
    const { m, onFile } = setup();
    paste(m, { 'text/html': '<html><head><style>p{color:red}</style></head><body><p>Two <img src="https://example.com/y.png"> three.</p></body></html>', 'text/plain': 'Two three.' }, [png()]);
    expect(onFile).not.toHaveBeenCalled();
    expect(m.updates.at(-1)).toContain('Two');
    expect(m.editor.view.dom.querySelector('img')).toBeNull();
  });

  it('HTML text and an image, with no plain text: the text is pasted, no picture dialog', () => {
    const { m, onFile } = setup();
    paste(m, { 'text/html': '<p>Two.</p>' }, [png()]);
    expect(onFile).not.toHaveBeenCalled();
    expect(m.updates.at(-1)).toContain('Two.');
  });
});

describe('notes and word counts beside a picture (preflight F21, F28)', () => {
  const bodies = [
    BODY,
    LINE,
    `${LINE}\n\nText after.`,
    `Text before.\n\n${LINE}`,
    `A.\n\n${LINE}\n\n![](images/${ID2}.png)\n\nB.`,
    `A.\n\n${LINE}\n\n\n\nB.`,
  ];

  it('a picture has no plain text: the Markdown and the editor agree', () => {
    for (const body of bodies) expect(plainTextOfMarkdown(body), body).toBe(plainTextOfDoc(docOf(body)).text);
    expect(plainTextOfMarkdown(BODY)).toBe('The lamp at the top was dark.\nThe wind had found the broken pane.');
  });

  function note(id: string, body: string, quote: string): Note {
    const plain = plainTextOfMarkdown(body);
    const at = plain.indexOf(quote);
    return {
      id,
      text: id,
      source: 'writer',
      at: '2026-12-07T10:00:00Z',
      leaves: [id],
      others: [],
      trashed: false,
      target: { kind: 'scene', id: 's', anchor: makeAnchor(plain, at, at + quote.length) },
      on: 'Scene',
      colour: 'yellow',
      status: 'open',
      replies: [],
      updated: '2026-12-07T10:00:00Z',
    };
  }

  it('notes before, after and across a picture keep their words when a picture is added, removed, and after a reload', () => {
    const body = 'The lamp at the top was dark.\n\nThe wind had found the broken pane.';
    const notes = [note('before', body, 'top was dark'), note('after', body, 'broken pane'), note('across', body, 'dark.\nThe wind')];
    const opts: NoteMarksOptions = { notes: () => notes, onPlacements: () => {}, activeId: () => null, onActivate: () => {}, onAdd: () => {}, onJump: () => {} };
    const shown = (e: Editor, id: string) =>
      [...e.view.dom.querySelectorAll<HTMLElement>('.postit-mark')]
        .filter((s) => s.dataset.noteIds!.split(' ').includes(id))
        .map((s) => s.textContent)
        .join('');
    const m = mount(body, { noteMarks: opts });
    m.editor.commands.setTextSelection(31); // the end of the first paragraph
    m.editor.commands.insertPicture({ id: ID, ext: 'jpg', description: 'd', caption: null });
    expect(shown(m.editor, 'before')).toBe('top was dark');
    expect(shown(m.editor, 'after')).toBe('broken pane');
    expect(shown(m.editor, 'across')).toBe('dark.The wind');
    const saved = m.updates.at(-1)!;
    expect(saved).toBe(`The lamp at the top was dark.\n\n![d](images/${ID}.jpg)\n\nThe wind had found the broken pane.`);
    // After a reload every note is found again, exactly.
    for (const n of notes) {
      const anchor = (n.target as { anchor: Parameters<typeof findAnchor>[1] }).anchor;
      expect(findAnchor(plainTextOfMarkdown(saved), anchor), n.id).toMatchObject({ exact: true, match: 'exact' });
    }
    const again = mount(saved, { noteMarks: opts });
    expect(shown(again.editor, 'across')).toBe('dark.The wind');
    // Removing the picture moves nothing either.
    m.editor.commands.setNodeSelection(picturePos(m.editor));
    m.editor.commands.deleteSelection();
    expect(m.updates.at(-1)).toBe(body);
    expect(shown(m.editor, 'before')).toBe('top was dark');
    expect(shown(m.editor, 'after')).toBe('broken pane');
  });

  it('with only a picture selected there is nothing to add a note to', () => {
    const m = mount(BODY);
    m.editor.commands.setNodeSelection(picturePos(m.editor));
    expect(selectionAnchor(m.editor)).toBeNull();
  });

  it('a picture adds no words, its description and caption included', () => {
    expect(countWords(BODY)).toBe(countWords('The lamp at the top was dark.\n\nThe wind had found the broken pane.'));
    expect(countWords(LINE)).toBe(0);
    expect(countWords(`a\r\r${LINE}\r\rb`)).toBe(2);
    // A typed line of that shape, or one inside a sentence, is the writer's text and counts.
    expect(countWords(`\\${LINE}`)).toBeGreaterThan(0);
    expect(countWords(`Before ${LINE}`)).toBeGreaterThan(1);
  });
});
