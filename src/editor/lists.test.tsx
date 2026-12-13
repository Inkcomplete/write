import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import type { Editor, JSONContent } from '@tiptap/core';
import type { Node as PmNode } from '@tiptap/pm/model';
import { TextSelection } from '@tiptap/pm/state';
import SceneEditor from './SceneEditor';
import { docToMd, mdToDoc } from './markdown';
import { MAX_LEVEL } from './lists';
import { plainTextOfMarkdown } from '../notes/anchor';

afterEach(cleanup);

const editorOf = (el: HTMLElement): Editor => (el as HTMLElement & { editor: Editor }).editor;

async function setup(body: string) {
  const onChange = vi.fn();
  render(<SceneEditor body={body} onChange={onChange} />);
  const boxes = await screen.findAllByRole('textbox');
  const box = boxes[boxes.length - 1]!;
  return { onChange, box, editor: editorOf(box) };
}

/** The position just after the text `text` (its first occurrence) in the document. */
function after(editor: Editor, text: string): number {
  let at = -1;
  editor.state.doc.descendants((node, pos) => {
    if (at < 0 && node.isText && node.text!.includes(text)) at = pos + node.text!.indexOf(text) + text.length;
  });
  if (at < 0) throw new Error(`no "${text}"`);
  return at;
}

function caret(editor: Editor, pos: number, to = pos) {
  act(() => {
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, pos, to)));
  });
}

function key(editor: Editor, k: string, init: KeyboardEventInit = {}): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init });
  act(() => {
    editor.view.dom.dispatchEvent(event);
  });
  return event;
}

const type = (editor: Editor, text: string) =>
  act(() => {
    editor.commands.insertContent(text);
  });

const lastBody = (onChange: ReturnType<typeof vi.fn>) => onChange.mock.lastCall?.[0] as string | undefined;

function paste(editor: Editor, html: string) {
  act(() => {
    editor.view.pasteHTML(html, new Event('paste') as ClipboardEvent); // jsdom has no ClipboardEvent
  });
}

describe('list keys', () => {
  it('Ctrl+Shift+8 and Ctrl+Shift+7 make and unmake a list', async () => {
    const { editor, onChange } = await setup('one');
    caret(editor, 2);
    expect(key(editor, '8', { ctrlKey: true, shiftKey: true, keyCode: 56 }).defaultPrevented).toBe(true);
    expect(lastBody(onChange)).toBe('<!-- list -->\n\n- one');
    key(editor, '8', { ctrlKey: true, shiftKey: true, keyCode: 56 });
    expect(lastBody(onChange)).toBe('one');
    key(editor, '7', { ctrlKey: true, shiftKey: true, keyCode: 55 });
    expect(lastBody(onChange)).toBe('<!-- list -->\n\n1. one');
  });

  it('Enter makes the next item; Enter on an empty item leaves the list; Shift+Enter does what Enter does', async () => {
    for (const shiftKey of [false, true]) {
      cleanup();
      const { editor, onChange } = await setup('<!-- list -->\n\n- a');
      caret(editor, after(editor, 'a'));
      expect(key(editor, 'Enter', { shiftKey }).defaultPrevented).toBe(true);
      type(editor, 'b');
      expect(lastBody(onChange)).toBe('<!-- list -->\n\n- a\n\n- b');
      key(editor, 'Enter', { shiftKey });
      key(editor, 'Enter', { shiftKey });
      type(editor, 'c');
      expect(lastBody(onChange)).toBe('<!-- list -->\n\n- a\n\n- b\n\nc');
    }
  });

  it('Tab and Shift+Tab move an item in and out, to three levels and no further', async () => {
    const { editor, onChange } = await setup('<!-- list -->\n\n- a\n\n- b');
    caret(editor, after(editor, 'b'));
    expect(key(editor, 'Tab').defaultPrevented).toBe(true);
    expect(lastBody(onChange)).toBe('<!-- list -->\n\n- a\n\n    - b');
    expect(key(editor, 'Tab', { shiftKey: true }).defaultPrevented).toBe(true);
    expect(lastBody(onChange)).toBe('<!-- list -->\n\n- a\n\n- b');

    // At the third level, Tab is handled and changes nothing.
    cleanup();
    const deep = await setup('<!-- list -->\n\n- a\n\n    - b\n\n        - c\n\n        - d');
    caret(deep.editor, after(deep.editor, 'd'));
    const before = deep.editor.getJSON();
    expect(key(deep.editor, 'Tab').defaultPrevented).toBe(true);
    expect(deep.editor.getJSON()).toEqual(before);
    expect(deep.onChange).not.toHaveBeenCalled();

    // Nor does it push an item's own sub-items past the third level.
    cleanup();
    const sub = await setup('<!-- list -->\n\n- a\n\n    - b\n\n    - c\n\n        - d');
    caret(sub.editor, after(sub.editor, 'c'));
    expect(key(sub.editor, 'Tab').defaultPrevented).toBe(true);
    expect(sub.onChange).not.toHaveBeenCalled();

    // On a list's first item there is nowhere to go: handled, nothing changes.
    caret(sub.editor, after(sub.editor, 'a'));
    expect(key(sub.editor, 'Tab').defaultPrevented).toBe(true);
    expect(sub.onChange).not.toHaveBeenCalled();
  });

  it('Enter on an empty item at the second or third level moves it up one level', async () => {
    const { editor, onChange } = await setup('<!-- list -->\n\n- a\n\n    - b\n\n        - c');
    caret(editor, after(editor, 'c'));
    key(editor, 'Enter');
    expect(key(editor, 'Enter').defaultPrevented).toBe(true);
    type(editor, 'd');
    expect(lastBody(onChange)).toBe('<!-- list -->\n\n- a\n\n    - b\n\n        - c\n\n    - d');
    key(editor, 'Enter');
    key(editor, 'Enter');
    type(editor, 'e');
    expect(lastBody(onChange)).toBe('<!-- list -->\n\n- a\n\n    - b\n\n        - c\n\n    - d\n\n- e');
  });

  it('a selection from an item into the paragraph after the list: Tab and Shift+Tab move the items in it', async () => {
    const { editor, onChange } = await setup('<!-- list -->\n\n- a\n\n- b\n\nAfter');
    caret(editor, after(editor, 'b') - 1, after(editor, 'Aft'));
    expect(key(editor, 'Tab').defaultPrevented).toBe(true);
    expect(lastBody(onChange)).toBe('<!-- list -->\n\n- a\n\n    - b\n\nAfter');
    // The selection is where it was: still from b into the paragraph.
    expect(editor.state.selection.$from.parent.textContent).toBe('b');
    expect(editor.state.selection.$to.parent.textContent).toBe('After');
    expect(key(editor, 'Tab', { shiftKey: true }).defaultPrevented).toBe(true);
    expect(lastBody(onChange)).toBe('<!-- list -->\n\n- a\n\n- b\n\nAfter');
  });

  it('a selection from a paragraph into a list: Tab and Shift+Tab are handled and the focus stays', async () => {
    const { editor, onChange } = await setup('Before\n\n<!-- list -->\n\n- a\n\n    - b');
    caret(editor, 2, after(editor, 'b'));
    // The list's first item has nowhere to go: nothing changes, but Tab stays in the text.
    expect(key(editor, 'Tab').defaultPrevented).toBe(true);
    expect(onChange).not.toHaveBeenCalled();
    // Shift+Tab brings the items in the selection out one level.
    expect(key(editor, 'Tab', { shiftKey: true }).defaultPrevented).toBe(true);
    expect(lastBody(onChange)).toBe('Before\n\na\n\n<!-- list -->\n\n- b');
    expect(editor.state.selection.$from.parent.textContent).toBe('Before');
  });

  it('a selection over a whole list, from the paragraph before into the one after: Tab is handled', async () => {
    const { editor, onChange } = await setup('Before\n\n<!-- list -->\n\n- a\n\n- b\n\nAfter');
    caret(editor, 2, after(editor, 'Aft'));
    expect(key(editor, 'Tab').defaultPrevented).toBe(true);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('Tab outside a list is not handled', async () => {
    const { editor, onChange } = await setup('one\n\n<!-- list -->\n\n- a');
    caret(editor, after(editor, 'one'));
    expect(key(editor, 'Tab').defaultPrevented).toBe(false);
    expect(key(editor, 'Tab', { shiftKey: true }).defaultPrevented).toBe(false);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('Ctrl+Shift+X, Ctrl+Shift+S and Ctrl+U toggle strike and underline', async () => {
    const { editor, onChange } = await setup('one');
    caret(editor, 1, 4);
    expect(key(editor, 'X', { ctrlKey: true, shiftKey: true, keyCode: 88 }).defaultPrevented).toBe(true);
    expect(lastBody(onChange)).toBe('~~one~~');
    key(editor, 'X', { ctrlKey: true, shiftKey: true, keyCode: 88 });
    expect(lastBody(onChange)).toBe('one');
    key(editor, 'S', { ctrlKey: true, shiftKey: true, keyCode: 83 });
    expect(lastBody(onChange)).toBe('~~one~~');
    key(editor, 'S', { ctrlKey: true, shiftKey: true, keyCode: 83 });
    key(editor, 'u', { ctrlKey: true, keyCode: 85 });
    expect(lastBody(onChange)).toBe('<u>one</u>');
  });

  it('Backspace at the start of an item takes it out of the list; in the paragraph after a list it joins the last item', async () => {
    const { editor, onChange } = await setup('<!-- list -->\n\n- a\n\n- b\n\nc');
    caret(editor, after(editor, 'b') - 1);
    expect(key(editor, 'Backspace').defaultPrevented).toBe(true);
    expect(lastBody(onChange)).toBe('<!-- list -->\n\n- a\n\nb\n\nc');
    caret(editor, after(editor, 'c') - 1);
    key(editor, 'Backspace');
    expect(lastBody(onChange)).toBe('<!-- list -->\n\n- a\n\nbc');
  });

  it('Delete at the end of an item that holds two lists joins the next item on and keeps every word in order (final review I2)', async () => {
    const { editor, onChange } = await setup('<!-- list -->\n\n- a\n\n    1. b\n\n        - c\n\n    - d\n\n- z');
    caret(editor, after(editor, 'a'));
    expect(key(editor, 'Delete').defaultPrevented).toBe(true);
    expect(lastBody(onChange)).toBe('<!-- list -->\n\n- ab\n\n    - c\n\n    - d\n\n- z');
  });

  it('Backspace at the start of the first sub-item lifts it one level when its item holds a second list (final review I2)', async () => {
    const { editor, onChange } = await setup('<!-- list -->\n\n- a\n\n    1. b\n\n    2. c\n\n    - d');
    caret(editor, after(editor, 'b') - 1);
    expect(key(editor, 'Backspace').defaultPrevented).toBe(true);
    expect(lastBody(onChange)).toBe('<!-- list -->\n\n- a\n\n- b\n\n    1. c\n\n    - d');
    expect(editor.state.selection.from).toBe(after(editor, 'b') - 1);
  });

  it('Delete and Backspace in seeded random lists never move a word: the text in order loses at most the one character (final review I2)', async () => {
    const RUNS = Number(process.env.LIST_KEY_RUNS ?? 1500);
    const SEED = Number(process.env.LIST_KEY_SEED ?? 1213);
    const { editor } = await setup('x');
    let a = SEED >>> 0;
    const r = () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    let word = 0;
    const para = (): JSONContent => (r() < 0.1 ? { type: 'paragraph' } : { type: 'paragraph', content: [{ type: 'text', text: `w${++word}.` }] });
    const list = (depth: number, kind = r() < 0.5 ? 'bulletList' : 'orderedList'): JSONContent => ({
      type: kind,
      content: Array.from({ length: 1 + Math.floor(r() * 3) }, (): JSONContent => {
        const lists: JSONContent[] = [];
        if (depth < 2 && r() < 0.45) {
          const first = r() < 0.5 ? 'bulletList' : 'orderedList';
          lists.push(list(depth + 1, first));
          if (r() < 0.35) lists.push(list(depth + 1, first === 'bulletList' ? 'orderedList' : 'bulletList'));
        }
        return { type: 'listItem', content: [para(), ...lists] };
      }),
    });
    const text = () => editor.state.doc.textBetween(0, editor.state.doc.content.size, '');
    for (let run = 0; run < RUNS; run++) {
      const content = Array.from({ length: 1 + Math.floor(r() * 4) }, () => (r() < 0.7 ? list(0) : para()));
      const body = docToMd({ type: 'doc', content });
      act(() => {
        editor.commands.setContent(mdToDoc(body));
      });
      // Mostly at the start or the end of a text block, where the keys change the lists.
      const blocks: { pos: number; size: number }[] = [];
      editor.state.doc.descendants((n, pos) => void (n.isTextblock && blocks.push({ pos, size: n.content.size })));
      const block = blocks[Math.floor(r() * blocks.length)]!;
      const x = r();
      const at = block.pos + 1 + (x < 0.45 ? 0 : x < 0.9 ? block.size : Math.floor(r() * (block.size + 1)));
      caret(editor, at);
      const k = r() < 0.5 ? 'Delete' : 'Backspace';
      const before = text();
      key(editor, k);
      const now = text();
      const where = `LIST_KEY_SEED=${SEED}, run ${run}: ${k} at ${at} in ${JSON.stringify(body)} gives ${JSON.stringify(docToMd(editor.getJSON()))}`;
      const oneLess = now.length === before.length - 1 && [...before].some((_, i) => before.slice(0, i) + before.slice(i + 1) === now);
      expect(now === before || oneLess, where).toBe(true);
    }
  });
});

const PIC = '![A gull](images/abcdefghijkl.jpg)';
const bullet = (editor: Editor) => key(editor, '8', { ctrlKey: true, shiftKey: true, keyCode: 56 });
const numbered = (editor: Editor) => key(editor, '7', { ctrlKey: true, shiftKey: true, keyCode: 55 });
/** Selects from the start of the text block holding `from` to the end of the one holding `to`. */
function selectBlocks(editor: Editor, from: string, to: string) {
  caret(editor, after(editor, from) - from.length, after(editor, to));
}
const undo = (editor: Editor) => key(editor, 'z', { ctrlKey: true, keyCode: 90 });

describe('the list buttons and keys on a selection of several blocks (Task 4 review, Important 1)', () => {
  it('several paragraphs become one list, one item each; again, they are paragraphs again; one undo each', async () => {
    const { editor, onChange } = await setup('Aldar\n\nBrea\n\nCai');
    selectBlocks(editor, 'Aldar', 'Cai');
    bullet(editor);
    expect(lastBody(onChange)).toBe('<!-- list -->\n\n- Aldar\n\n- Brea\n\n- Cai');
    expect(editor.state.selection.$from.parent.textContent).toBe('Aldar');
    expect(editor.state.selection.$to.parent.textContent).toBe('Cai');
    undo(editor);
    expect(lastBody(onChange)).toBe('Aldar\n\nBrea\n\nCai');
    selectBlocks(editor, 'Aldar', 'Cai');
    bullet(editor);
    bullet(editor);
    expect(lastBody(onChange)).toBe('Aldar\n\nBrea\n\nCai');
  });

  it('Ctrl+A over paragraphs, a list and a picture: one numbered list on each side of the picture', async () => {
    const { editor, onChange } = await setup(`a\n\n<!-- list -->\n\n- b\n\n    - c\n\nd\n\n${PIC}\n\ne`);
    act(() => {
      editor.commands.selectAll();
    });
    numbered(editor);
    expect(lastBody(onChange)).toBe(`<!-- list -->\n\n1. a\n\n2. b\n\n    1. c\n\n3. d\n\n${PIC}\n\n<!-- list -->\n\n1. e`);
    undo(editor);
    expect(lastBody(onChange)).toBe(`a\n\n<!-- list -->\n\n- b\n\n    - c\n\nd\n\n${PIC}\n\ne`);
  });

  it('paragraphs with a picture between them: a list on each side, the picture where it was', async () => {
    const { editor, onChange } = await setup(`a\n\n${PIC}\n\nb`);
    selectBlocks(editor, 'a', 'b');
    bullet(editor);
    expect(lastBody(onChange)).toBe(`<!-- list -->\n\n- a\n\n${PIC}\n\n<!-- list -->\n\n- b`);
  });

  it('a selection over a list of the other kind and the paragraph after it: one list of this kind', async () => {
    const { editor, onChange } = await setup('<!-- list -->\n\n1. b\n\n2. c\n\nd');
    selectBlocks(editor, 'b', 'd');
    bullet(editor);
    expect(lastBody(onChange)).toBe('<!-- list -->\n\n- b\n\n- c\n\n- d');
  });

  it('a selection from inside a list into the paragraph after it: the paragraph joins the list', async () => {
    const { editor, onChange } = await setup('<!-- list -->\n\n- a\n\n    - b\n\n        - c\n\nd');
    selectBlocks(editor, 'a', 'd');
    bullet(editor);
    expect(lastBody(onChange)).toBe('<!-- list -->\n\n- a\n\n    - b\n\n        - c\n\n- d');
  });

  it('several items turned off: each a paragraph, no word lost; the button is pressed again in the list left', async () => {
    const { editor, onChange } = await setup('<!-- list -->\n\n- a\n\n- b\n\n- c');
    selectBlocks(editor, 'a', 'b');
    bullet(editor);
    expect(lastBody(onChange)).toBe('a\n\nb\n\n<!-- list -->\n\n- c');
    undo(editor);
    expect(lastBody(onChange)).toBe('<!-- list -->\n\n- a\n\n- b\n\n- c');
  });

  it('nested items turned off with their parent: all paragraphs, in order', async () => {
    const { editor, onChange } = await setup('<!-- list -->\n\n- a\n\n    - b\n\n        - c\n\n- d');
    selectBlocks(editor, 'a', 'd');
    bullet(editor);
    expect(lastBody(onChange)).toBe('a\n\nb\n\nc\n\nd');
  });

  it('Shift+Tab over several items brings each out one level', async () => {
    const { editor, onChange } = await setup('<!-- list -->\n\n- a\n\n    - b\n\n- c\n\nAfter');
    selectBlocks(editor, 'a', 'c');
    expect(key(editor, 'Tab', { shiftKey: true }).defaultPrevented).toBe(true);
    expect(lastBody(onChange)).toBe('a\n\n<!-- list -->\n\n- b\n\nc\n\nAfter');
    undo(editor);
    expect(lastBody(onChange)).toBe('<!-- list -->\n\n- a\n\n    - b\n\n- c\n\nAfter');
    // A whole list, from the paragraph before to the one after.
    cleanup();
    const whole = await setup('Before\n\n<!-- list -->\n\n1. a\n\n2. b\n\nAfter');
    selectBlocks(whole.editor, 'Before', 'After');
    key(whole.editor, 'Tab', { shiftKey: true });
    expect(lastBody(whole.onChange)).toBe('Before\n\na\n\nb\n\nAfter');
  });

  it('Shift+Tab after Ctrl+A keeps the whole text selected', async () => {
    const { editor, onChange } = await setup('<!-- list -->\n\n- a\n\n- b');
    act(() => {
      editor.commands.selectAll();
    });
    key(editor, 'Tab', { shiftKey: true });
    expect(lastBody(onChange)).toBe('a\n\nb');
    expect(editor.state.selection.from).toBe(0);
    expect(editor.state.selection.to).toBe(editor.state.doc.content.size);
  });
});

describe('the list commands over seeded random documents and selections (Task 4 review, Important 1)', () => {
  const RUNS = Number(process.env.LIST_TOGGLE_RUNS ?? 150);
  const SEED = Number(process.env.LIST_TOGGLE_SEED ?? 1213);

  it('toggling either kind loses no word, gives a body that reads back as the editor shows it, and twice on plain paragraphs gives the body back', async () => {
    const { editor } = await setup('x');
    let a = SEED >>> 0;
    const r = () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    let word = 0;
    const w = () => `w${++word}`;
    const item = (level: number): string[] => {
      const out = [`${'    '.repeat(level)}${r() < 0.5 ? '-' : '1.'} ${w()}`];
      if (level < 2 && r() < 0.3) out.push(...item(level + 1));
      return out;
    };
    const words = (md: string) => plainTextOfMarkdown(md).split('\n').filter(Boolean).join(' ');
    for (let run = 0; run < RUNS; run++) {
      const blocks: string[] = [];
      const plain = r() < 0.3;
      for (let i = 0; i < 1 + Math.floor(r() * 5); i++) {
        const k = r();
        if (plain || k < 0.5) blocks.push(w());
        else if (k < 0.6 && blocks.length && blocks[blocks.length - 1] !== PIC) blocks.push(PIC);
        else blocks.push(['<!-- list -->', ...item(0)].join('\n\n'));
      }
      // Numbers in step: read and write once.
      const body = docToMd(mdToDoc(blocks.join('\n\n')));
      act(() => {
        editor.commands.setContent(mdToDoc(body));
      });
      const size = editor.state.doc.content.size;
      const from = Math.floor(r() * size);
      const to = Math.min(size, from + Math.floor(r() * size));
      act(() => {
        if (r() < 0.15) editor.commands.selectAll();
        else {
          const doc = editor.state.doc;
          editor.view.dispatch(editor.state.tr.setSelection(TextSelection.between(doc.resolve(from), doc.resolve(to))));
        }
      });
      const where = `LIST_TOGGLE_SEED=${SEED}, run ${run}: ${JSON.stringify(body)} ${from}-${to}`;
      const kind = r() < 0.5 ? 'toggleBulletList' : 'toggleOrderedList';
      act(() => {
        editor.commands[kind]();
      });
      const once = docToMd(editor.getJSON());
      expect(words(once), where).toBe(words(body));
      expect(docToMd(mdToDoc(once)), where).toBe(once);
      // What is saved reads back as the document the editor holds.
      expect(shape(mdToDoc(once)), where).toEqual(shape(editor.getJSON()));
      expect(lists(editor.state.doc).every((l) => l.level <= MAX_LEVEL), where).toBe(true);
      if (plain && !body.includes(PIC)) {
        act(() => {
          editor.commands[kind]();
        });
        expect(docToMd(editor.getJSON()), `${where} once: ${JSON.stringify(once)} sel ${editor.state.selection.from}-${editor.state.selection.to}`).toBe(body);
      }
    }
  });
});

/** A document without attributes (a list's `start` and `type`, a mark's), to compare what a body reads as with the editor's own. */
function shape(node: JSONContent): JSONContent {
  const out: JSONContent = { type: node.type };
  if (node.text !== undefined) out.text = node.text;
  if (node.marks?.length) out.marks = node.marks.map((m) => ({ type: m.type }));
  if (node.content?.length) out.content = node.content.map(shape);
  return out;
}

/** Every list node of the document: its kind, its level (how many items hold it) and how many items it has. */
function lists(doc: PmNode): { type: string; level: number; items: number }[] {
  const out: { type: string; level: number; items: number }[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === 'bulletList' || node.type.name === 'orderedList') {
      out.push({ type: node.type.name, level: levelAt(doc, pos), items: node.childCount });
    }
  });
  return out;
}

describe('pasted lists and the shape the editor keeps', () => {
  it('a pasted item that holds a picture: no word is lost, the list splits around the picture, a reload shows the same', async () => {
    const { editor, onChange } = await setup('');
    paste(
      editor,
      '<ul><li><p>a</p><figure data-picture data-id="abcdefghij12" data-ext="jpg" data-description="A heron"></figure><p>b</p></li><li>c</li></ul>',
    );
    const body = lastBody(onChange)!;
    expect(plainTextOfMarkdown(body).split('\n').filter(Boolean)).toEqual(['a', 'b', 'c']);
    // The picture is never inside an item.
    let inItem = false;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === 'picture' && levelAt(editor.state.doc, pos) > 0) inItem = true;
    });
    expect(inItem).toBe(false);
    expect(editor.state.doc.toJSON().content.map((n: { type: string }) => n.type)).toContain('picture');
    expect(body).toContain('![A heron](images/abcdefghij12.jpg)');
    expect(body).toBe('<!-- list -->\n\n- a\n\n![A heron](images/abcdefghij12.jpg)\n\nb\n\n<!-- list -->\n\n- c');
    // What a reload shows is what is on screen (a picture read from a file also keeps its stored line).
    const noLine = (json: unknown) => JSON.parse(JSON.stringify(json), (k, v) => (k === 'line' ? undefined : v));
    const reloaded = editor.schema.nodeFromJSON(mdToDoc(body));
    expect(noLine(reloaded.toJSON())).toEqual(noLine(editor.state.doc.toJSON()));
    expect(docToMd(reloaded.toJSON())).toBe(body);
  });

  it('a pasted list that breaks the rules loses no word', async () => {
    const { editor, onChange } = await setup('');
    paste(
      editor,
      '<ul><li><p>a</p><p>b</p><ul><li>c<ul><li>d<ul><li>e</li></ul></li></ul></li></ul></li></ul><ol start="5"><li>f</li></ol>',
    );
    const stored = lastBody(onChange)!;
    expect(plainTextOfMarkdown(stored).split('\n').filter(Boolean)).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
    for (const line of stored.split('\n')) expect(/^ */.exec(line)![0].length).toBeLessThanOrEqual(8);
    expect(stored.split('\n')).toContain('1. f');
    // What is on screen is what was stored: the deep item is already at the third level, the number at 1.
    expect(lists(editor.state.doc).every((l) => l.level <= 2)).toBe(true);
    expect(editor.view.dom.querySelector('ol')!.getAttribute('start')).toBeNull();
    expect(editor.state.doc.toJSON()).toEqual(editor.schema.nodeFromJSON(mdToDoc(stored)).toJSON());
    // A second editor with the stored body shows the same text and stores the same body.
    const first = editor.getJSON();
    cleanup();
    const again = await setup(stored);
    expect(again.editor.getJSON()).toEqual(first);
    act(() => {
      again.editor.chain().focus('end').insertContent('!').run();
    });
    expect(lastBody(again.onChange)).toBe(stored.replace(/f$/, 'f!'));
  });

  it('a change of kind below the third level shows as it will be stored', async () => {
    const { editor, onChange } = await setup('');
    paste(editor, '<ul><li>a<ul><li>b<ol><li>c<ul><li>d</li></ul></li><li>c2</li></ol></li></ul></li></ul>');
    const stored = lastBody(onChange)!;
    expect(stored).toBe('<!-- list -->\n\n- a\n\n    - b\n\n        1. c\n\n        - d\n\n        1. c2');
    // The caret stays at the end of what was pasted, in the item the clamping rebuilt.
    expect(editor.state.selection.$from.parent.textContent).toBe('c2');
    expect(editor.state.selection.$from.parentOffset).toBe(2);
    expect(editor.state.doc.toJSON()).toEqual(editor.schema.nodeFromJSON(mdToDoc(stored)).toJSON());
  });

  it('a pasted run of same-kind items below the third level continues the numbering', async () => {
    const { editor, onChange } = await setup('');
    paste(editor, '<ol><li>a<ol><li>b<ol><li>c<ol><li>d</li></ol></li><li>e</li></ol></li></ol></li></ol>');
    const stored = lastBody(onChange)!;
    expect(stored).toBe('<!-- list -->\n\n1. a\n\n    1. b\n\n        1. c\n\n        2. d\n\n        3. e');
    expect(editor.state.doc.toJSON()).toEqual(editor.schema.nodeFromJSON(mdToDoc(stored)).toJSON());
  });

  it('pasted plain-text numbered lines stay paragraphs', async () => {
    const { editor, onChange } = await setup('');
    // A paste event as the browser sends it: plain text only on the clipboard.
    const event = new Event('paste', { bubbles: true, cancelable: true });
    const data: Record<string, string> = { 'text/plain': '1. a\n2. b' };
    Object.defineProperty(event, 'clipboardData', { value: { types: Object.keys(data), getData: (t: string) => data[t] ?? '' } });
    act(() => {
      editor.view.dom.dispatchEvent(event);
    });
    expect(event.defaultPrevented).toBe(true);
    expect(editor.view.dom.querySelector('ol, ul')).toBeNull();
    expect(lastBody(onChange)).toBe('1. a\n\n2. b');
  });

  it('deleting a nested list between two numbered lists of one item leaves one list numbered through', async () => {
    const { editor, onChange } = await setup('<!-- list -->\n\n- p\n\n    1. a\n\n    - x\n\n    1. b');
    let from = -1;
    let size = 0;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === 'bulletList' && levelAt(editor.state.doc, pos) === 1) {
        from = pos;
        size = node.nodeSize;
      }
    });
    act(() => {
      editor.view.dispatch(editor.state.tr.delete(from, from + size));
    });
    expect(lastBody(onChange)).toBe('<!-- list -->\n\n- p\n\n    1. a\n\n    2. b');
    expect(lists(editor.state.doc)).toEqual([
      { type: 'bulletList', level: 0, items: 1 },
      { type: 'orderedList', level: 1, items: 2 },
    ]);
  });

  it('two numbered lists that meet at the top level stay two, each counted from 1, after an edit and a reload', async () => {
    const body = '<!-- list -->\n\n1. a\n\n2. b\n\n3. c\n\n<!-- list -->\n\n1. d\n\n2. e\n\nAfter.';
    const { editor, onChange } = await setup(body);
    expect(lists(editor.state.doc)).toEqual([
      { type: 'orderedList', level: 0, items: 3 },
      { type: 'orderedList', level: 0, items: 2 },
    ]);
    // An edit elsewhere in the scene leaves both lists as they are.
    act(() => {
      editor.chain().setTextSelection(after(editor, 'After.')).insertContent(' Then.').run();
    });
    const saved = '<!-- list -->\n\n1. a\n\n2. b\n\n3. c\n\n<!-- list -->\n\n1. d\n\n2. e\n\nAfter. Then.';
    expect(lastBody(onChange)).toBe(saved);
    expect(lists(editor.state.doc)).toEqual([
      { type: 'orderedList', level: 0, items: 3 },
      { type: 'orderedList', level: 0, items: 2 },
    ]);
    // A reload shows the same two lists.
    cleanup();
    const reloaded = await setup(saved);
    expect(reloaded.editor.state.doc.toJSON()).toEqual(editor.state.doc.toJSON());
  });

  it('two lists of one kind that come to meet at the top level stay two; undo brings the paragraph back', async () => {
    const { editor, onChange } = await setup('<!-- list -->\n\n1. a\n\nmid\n\n<!-- list -->\n\n1. b');
    const at = after(editor, 'mid');
    act(() => {
      editor.view.dispatch(editor.state.tr.delete(at - 4, at + 1));
    });
    expect(lastBody(onChange)).toBe('<!-- list -->\n\n1. a\n\n<!-- list -->\n\n1. b');
    expect(lists(editor.state.doc)).toEqual([
      { type: 'orderedList', level: 0, items: 1 },
      { type: 'orderedList', level: 0, items: 1 },
    ]);
    act(() => {
      editor.commands.undo();
    });
    expect(lastBody(onChange)).toBe('<!-- list -->\n\n1. a\n\nmid\n\n<!-- list -->\n\n1. b');
  });

  it('keeps the caret in its words when lists inside an item are joined', async () => {
    const { editor } = await setup('<!-- list -->\n\n- p\n\n    - a\n\n    1. x\n\n    - bcd');
    let from = -1;
    let size = 0;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === 'orderedList' && levelAt(editor.state.doc, pos) === 1) {
        from = pos;
        size = node.nodeSize;
      }
    });
    act(() => {
      const tr = editor.state.tr.delete(from, from + size);
      editor.view.dispatch(tr.setSelection(TextSelection.create(tr.doc, tr.mapping.map(after(editor, 'bc')))));
    });
    expect(lists(editor.state.doc)).toEqual([
      { type: 'bulletList', level: 0, items: 1 },
      { type: 'bulletList', level: 1, items: 2 },
    ]);
    const { $from } = editor.state.selection;
    expect($from.parent.textContent).toBe('bcd');
    expect($from.parentOffset).toBe(2);
  });

  it('keeps the caret in its words when a list below the third level is brought up', async () => {
    const { editor, onChange } = await setup('<!-- list -->\n\n- a\n\n    - b\n\n        - cde');
    caret(editor, after(editor, 'cd'));
    act(() => {
      const { schema } = editor.state;
      const deeper = schema.nodes.orderedList!.create(null, schema.nodes.listItem!.create(null, schema.nodes.paragraph!.create(null, schema.text('f'))));
      editor.view.dispatch(editor.state.tr.insert(after(editor, 'cde') + 1, deeper));
    });
    expect(lastBody(onChange)).toBe('<!-- list -->\n\n- a\n\n    - b\n\n        - cde\n\n        1. f');
    const { $from } = editor.state.selection;
    expect($from.parent.textContent).toBe('cde');
    expect($from.parentOffset).toBe(2);
  });
});

function levelAt(doc: PmNode, pos: number): number {
  const $p = doc.resolve(pos);
  let level = 0;
  for (let d = 1; d <= $p.depth; d++) if ($p.node(d).type.name === 'listItem') level++;
  return level;
}

describe('the shape the editor keeps, over seeded random lists', () => {
  const RUNS = Number(process.env.MD_RUNS ?? 500);
  const SEED = Number(process.env.MD_SEED ?? 20261212);

  it('any lists (deep, side by side, counted from anywhere) become what a reload shows, with every word in its place and top-level lists kept apart', async () => {
    const { Document, Paragraph, Text, Bold, Italic, Strike, Underline, getSchema, EditorState, ListNodes: nodes, shapeLists } = await shapeKit();
    const schema = getSchema([Document, Paragraph, Text, Bold, Italic, Strike, Underline, ...nodes]);
    let a = SEED >>> 0;
    const r = () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    let word = 0;
    const para = () => ({ type: 'paragraph', content: [{ type: 'text', text: `w${++word}` }] });
    const list = (depth: number): Record<string, unknown> => ({
      type: r() < 0.5 ? 'bulletList' : 'orderedList',
      ...(r() < 0.3 ? { attrs: { start: 1 + Math.floor(r() * 9) } } : {}),
      content: Array.from({ length: 1 + Math.floor(r() * 3) }, () => ({
        type: 'listItem',
        content: [para(), ...(depth < 5 && r() < 0.45 ? Array.from({ length: 1 + Math.floor(r() * 3) }, () => list(depth + 1)) : [])],
      })),
    });
    for (let run = 0; run < RUNS; run++) {
      const json = { type: 'doc', content: Array.from({ length: 1 + Math.floor(r() * 5) }, () => (r() < 0.7 ? list(0) : para())) };
      const doc = schema.nodeFromJSON(json);
      const tr = EditorState.create({ schema, doc }).tr;
      shapeLists(tr);
      const shaped = tr.doc;
      const words = (d: PmNode) => {
        const out: string[] = [];
        d.descendants((n) => void (n.isText && out.push(n.text!)));
        return out;
      };
      const where = `MD_SEED=${SEED}, run ${run}: ${JSON.stringify(json)}`;
      expect(words(shaped), where).toEqual(words(doc));
      expect(lists(shaped).every((l) => l.level <= MAX_LEVEL), where).toBe(true);
      const md = docToMd(shaped.toJSON());
      // Stored exactly as the writer stores the lists as pasted: top-level lists that meet stay apart.
      expect(md, where).toBe(docToMd(doc.toJSON()));
      expect(shaped.childCount, where).toBe(doc.childCount);
      expect(schema.nodeFromJSON(mdToDoc(md)).toJSON(), where).toEqual(shaped.toJSON());
      // Already in shape: nothing more to do.
      const again = EditorState.create({ schema, doc: shaped }).tr;
      expect(shapeLists(again), where).toBe(false);
    }
  });
});

async function shapeKit() {
  const core = await import('@tiptap/core');
  const { EditorState } = await import('@tiptap/pm/state');
  const lists = await import('./lists');
  return {
    getSchema: core.getSchema,
    EditorState,
    Document: (await import('@tiptap/extension-document')).default,
    Paragraph: (await import('@tiptap/extension-paragraph')).default,
    Text: (await import('@tiptap/extension-text')).default,
    Bold: (await import('@tiptap/extension-bold')).default,
    Italic: (await import('@tiptap/extension-italic')).default,
    Strike: (await import('@tiptap/extension-strike')).default,
    Underline: (await import('@tiptap/extension-underline')).default,
    ListNodes: lists.ListNodes,
    shapeLists: lists.shapeLists,
  };
}
