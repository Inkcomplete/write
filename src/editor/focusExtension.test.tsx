// Step 10, T6 (preflight F26, F30, N11): typewriter scrolling and fading, in both editors. The
// extension reads and scrolls; it never changes the text, the selection or the undo history.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Editor as TiptapEditor, Extension, type Editor } from '@tiptap/core';
import Document from '@tiptap/extension-document';
import Paragraph from '@tiptap/extension-paragraph';
import Text from '@tiptap/extension-text';
import { AllSelection, TextSelection } from '@tiptap/pm/state';
import { undoDepth } from '@tiptap/pm/history';
import SceneEditor from './SceneEditor';
import ScriptEditor from './ScriptEditor';
import { FocusExtension, centreDelta, currentUnit } from './focusExtension';
import { docText } from './scriptLines';
import { escapeIsFree, useFocus } from '../focus/useFocus';
import { DEFAULT_FOCUS, setFocusPrefs, usePrefs } from '../goals/prefs';

const editorOf = (el: HTMLElement): Editor => (el as HTMLElement & { editor: Editor }).editor;

let scrollBy: ReturnType<typeof vi.fn>;
/** The extension's scrolls (ProseMirror's own scroll-into-view calls `scrollBy(x, y)`). */
const centred = () => scrollBy.mock.calls.filter((c) => typeof c[0] === 'object').map((c) => c[0] as ScrollToOptions);

beforeEach(() => {
  localStorage.clear();
  usePrefs.getState().reread();
  useFocus.setState({ on: false });
  scrollBy = vi.fn();
  window.scrollBy = scrollBy as unknown as typeof window.scrollBy;
});

afterEach(() => {
  cleanup();
  useFocus.setState({ on: false });
  localStorage.clear();
  usePrefs.getState().reread();
  vi.useRealTimers();
});

describe('centreDelta', () => {
  const window = { top: 0, height: 800 };
  it('scrolls down when the caret line is below the middle', () => {
    expect(centreDelta({ top: 600, bottom: 620 }, window)).toBe(210);
  });
  it('does nothing when the caret line is at the middle', () => {
    expect(centreDelta({ top: 390, bottom: 410 }, window)).toBe(0);
  });
  it('scrolls up when the caret line is above the middle', () => {
    expect(centreDelta({ top: 100, bottom: 120 }, window)).toBe(-290);
  });
  it('centres in the visible part when an on-screen keyboard makes it smaller', () => {
    // a 300 px high visual viewport, scrolled 100 px into the layout viewport
    expect(centreDelta({ top: 240, bottom: 260 }, { top: 100, height: 300 })).toBe(0);
    expect(centreDelta({ top: 600, bottom: 620 }, { top: 100, height: 300 })).toBe(360);
  });
});

const kinds = [
  {
    name: 'SceneEditor',
    mount: (body: string, onChange = vi.fn()) => render(<SceneEditor body={body} onChange={onChange} />),
    body: 'First paragraph.\n\nSecond paragraph.\n\nThird paragraph.',
    text: (e: Editor) => e.getText(),
  },
  {
    name: 'ScriptEditor',
    mount: (body: string, onChange = vi.fn()) => render(<ScriptEditor body={body} onChange={onChange} />),
    body: 'INT. FERRY - NIGHT\n\nThe crossing took longer.\n\nMARA\nWe are late.\n',
    text: (e: Editor) => docText(e.state.doc),
  },
];

describe.each(kinds)('$name with the focus extension', ({ mount, body, text }) => {
  async function setup() {
    const onChange = vi.fn();
    mount(body, onChange);
    const box = await screen.findByRole('textbox', { name: 'Scene text' });
    const editor = editorOf(box);
    vi.spyOn(editor.view, 'coordsAtPos').mockReturnValue({ top: 700, bottom: 720, left: 0, right: 0 });
    Object.defineProperty(window, 'innerHeight', { value: 800, configurable: true });
    return { box, editor, onChange };
  }
  const focusOn = (prefs: Partial<typeof DEFAULT_FOCUS> = {}) =>
    act(() => {
      setFocusPrefs({ ...DEFAULT_FOCUS, ...prefs });
      useFocus.setState({ on: true });
    });
  /** A key press, then what it did to the text (as an editor's key handler would). */
  const key = (_editor: Editor, box: HTMLElement, k: string, change: () => void) =>
    act(() => {
      fireEvent.keyDown(box, { key: k });
      change();
    });
  const lastParagraph = (editor: Editor) => editor.state.doc.content.size - 1;

  it('currentUnit is the top-level block holding the caret (a paragraph, or a script line)', async () => {
    const { editor } = await setup();
    const doc = editor.state.doc;
    let pos = 0;
    doc.forEach((_node, offset, i) => {
      if (i === 1) pos = offset + 2;
    });
    const unit = currentUnit(doc, pos)!;
    const second = doc.child(1);
    expect(doc.nodeAt(unit.from)).toBe(second);
    expect(unit.to - unit.from).toBe(second.nodeSize);
  });

  it('scrolls the line being typed to the middle after typing, Enter, Backspace, paste and arrow keys', async () => {
    const { editor, box } = await setup();
    focusOn();
    act(() => {
      editor.commands.setTextSelection(lastParagraph(editor));
    });
    const after = (k: string, change: () => void) => {
      scrollBy.mockClear();
      key(editor, box, k, change);
      expect(centred(), k).not.toHaveLength(0);
    };
    after('a', () => editor.view.dispatch(editor.state.tr.insertText('a')));
    expect(centred().at(-1)).toEqual({ top: 310, left: 0, behavior: 'instant' });
    after('Enter', () => editor.view.dispatch(editor.state.tr.split(editor.state.selection.from)));
    after('Backspace', () => editor.view.dispatch(editor.state.tr.delete(editor.state.selection.from - 1, editor.state.selection.from)));
    after('v', () => editor.view.dispatch(editor.state.tr.insertText('pasted')));
    after('ArrowUp', () => editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, 3))));
  });

  it('scrolls the column the text scrolls in (the Write page on a wide screen), not the window', async () => {
    const { editor, box } = await setup();
    // The middle column: a scroll area 400 px high, 100 px from the top of the window.
    const column = box.closest('.scene-text')!.parentElement!;
    column.style.overflowY = 'auto';
    Object.defineProperty(column, 'scrollHeight', { value: 3000, configurable: true });
    Object.defineProperty(column, 'clientHeight', { value: 400, configurable: true });
    column.getBoundingClientRect = () => DOMRect.fromRect({ x: 0, y: 100, width: 600, height: 400 });
    const columnScroll = vi.fn();
    column.scrollBy = columnScroll as unknown as typeof column.scrollBy;
    focusOn();
    act(() => {
      editor.commands.setTextSelection(lastParagraph(editor));
    });
    scrollBy.mockClear();
    key(editor, box, 'a', () => editor.view.dispatch(editor.state.tr.insertText('a')));
    // The caret line's middle (710) to the column's middle (100 + 200).
    expect(columnScroll).toHaveBeenLastCalledWith({ top: 410, left: 0, behavior: 'instant' });
    expect(centred()).toHaveLength(0);
  });

  it('does not scroll after a mouse selection, until the next key', async () => {
    const { editor, box } = await setup();
    focusOn();
    scrollBy.mockClear();
    act(() => {
      fireEvent.mouseDown(box);
      editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, 2, 8)));
      editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, 2, 12)));
    });
    expect(centred()).toHaveLength(0);
    key(editor, box, 'ArrowRight', () => editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, 12))));
    expect(centred()).not.toHaveLength(0);
  });

  it('does not jump to the end when everything is selected with the keyboard (Ctrl+A), nor while a selection is stretched', async () => {
    const { editor, box } = await setup();
    focusOn();
    act(() => {
      editor.commands.setTextSelection(3);
    });
    scrollBy.mockClear();
    key(editor, box, 'a', () => editor.view.dispatch(editor.state.tr.setSelection(new AllSelection(editor.state.doc))));
    expect(centred()).toHaveLength(0);
    key(editor, box, 'ArrowRight', () => editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, 2, 9))));
    expect(centred()).toHaveLength(0);
    // Typing over the selection changes the text: the line typed goes to the middle as ever.
    key(editor, box, 'x', () => editor.view.dispatch(editor.state.tr.insertText('x')));
    expect(centred()).not.toHaveLength(0);
  });

  it('does not scroll while a composition is under way, and scrolls once it ends', async () => {
    const { editor, box } = await setup();
    focusOn();
    act(() => {
      fireEvent.keyDown(box, { key: 'k' });
      fireEvent.compositionStart(box);
    });
    scrollBy.mockClear();
    act(() => {
      editor.view.dispatch(editor.state.tr.insertText('か'));
    });
    expect(centred()).toHaveLength(0);
    act(() => {
      fireEvent.compositionEnd(box);
    });
    await waitFor(() => expect(centred()).not.toHaveLength(0));
  });

  it('does nothing outside focus mode, or with the line-in-the-middle box off', async () => {
    const { editor, box } = await setup();
    key(editor, box, 'a', () => editor.view.dispatch(editor.state.tr.insertText('a')));
    focusOn({ typewriter: false });
    key(editor, box, 'b', () => editor.view.dispatch(editor.state.tr.insertText('b')));
    expect(centred()).toHaveLength(0);
  });

  it('fades every block but the one holding the caret, only in focus mode with fading on', async () => {
    const { editor, box } = await setup();
    const current = () => box.querySelectorAll('.is-current');
    expect(current()).toHaveLength(0);
    expect(box).not.toHaveClass('focus-fade');
    focusOn({ fade: false });
    expect(current()).toHaveLength(0);
    focusOn({ fade: true });
    expect(box).toHaveClass('focus-fade');
    expect(current()).toHaveLength(1);
    act(() => {
      editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, lastParagraph(editor))));
    });
    expect(current()).toHaveLength(1);
    expect(current()[0]).toBe(box.lastElementChild);
    act(() => useFocus.setState({ on: false }));
    expect(current()).toHaveLength(0);
    expect(box).not.toHaveClass('focus-fade');
  });

  it('changing the choices updates the open editor without remounting it, and never touches the text or its undo history', async () => {
    const { editor, box, onChange } = await setup();
    const before = text(editor);
    const depth = undoDepth(editor.state);
    const selection = editor.state.selection;
    focusOn({ fade: true });
    act(() => setFocusPrefs({ ...DEFAULT_FOCUS, fade: false }));
    act(() => setFocusPrefs({ ...DEFAULT_FOCUS, fade: true, typewriter: false }));
    act(() => useFocus.setState({ on: false }));
    expect(editorOf(screen.getByRole('textbox', { name: 'Scene text' }))).toBe(editor);
    expect(screen.getByRole('textbox', { name: 'Scene text' })).toBe(box);
    expect(text(editor)).toBe(before);
    expect(undoDepth(editor.state)).toBe(depth);
    expect(editor.state.selection.eq(selection)).toBe(true);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('typing in focus mode is undone exactly as outside it', async () => {
    const { editor, box } = await setup();
    const before = text(editor);
    focusOn({ fade: true });
    key(editor, box, 'a', () => editor.view.dispatch(editor.state.tr.insertText('abc')));
    expect(undoDepth(editor.state)).toBe(1);
    act(() => {
      editor.commands.undo();
    });
    expect(text(editor)).toBe(before);
  });
});

describe('Escape in focus mode', () => {
  // ProseMirror marks every Escape in the text as handled; the extension, asked last, marks the
  // ones nothing else in the editor took, so the page knows it may leave focus mode.
  function editorWith(takes: boolean) {
    const Taker = Extension.create({
      name: 'taker',
      priority: 150, // as a suggested continuation's keys
      addKeyboardShortcuts: () => ({ Escape: () => takes }),
    });
    const element = document.createElement('div');
    document.body.append(element);
    return new TiptapEditor({ element, extensions: [Document, Paragraph, Text, Taker, FocusExtension], content: '<p>Text</p>' });
  }
  const escape = (editor: TiptapEditor) => {
    const event = new KeyboardEvent('keydown', { key: 'Escape', keyCode: 27, bubbles: true, cancelable: true });
    editor.view.dom.dispatchEvent(event);
    return event;
  };

  it('an Escape nothing in the editor took is free, though ProseMirror marked it handled', () => {
    const editor = editorWith(false);
    act(() => useFocus.setState({ on: true }));
    const event = escape(editor);
    expect(event.defaultPrevented).toBe(true);
    expect(escapeIsFree(event)).toBe(true);
    editor.destroy();
  });

  it('an Escape something in the editor took (a suggestion dismissed) is not', () => {
    const editor = editorWith(true);
    act(() => useFocus.setState({ on: true }));
    expect(escapeIsFree(escape(editor))).toBe(false);
    editor.destroy();
  });
});

describe('--focus-faded', () => {
  const css = readFileSync(resolve(process.cwd(), 'src/app/app.css'), 'utf8');
  const darkStart = css.indexOf('@media (prefers-color-scheme: dark)');
  const light = css.slice(0, darkStart);
  const dark = css.slice(darkStart, css.indexOf('\n}\n', darkStart));
  const chosenDark = css.slice(css.indexOf(":root[data-theme='dark'] {"));
  const token = (block: string, name: string) => {
    const m = new RegExp(`--${name}:\\s*(#[0-9a-f]{6})`, 'i').exec(block);
    if (!m) throw new Error(`--${name} is missing`);
    return m[1]!;
  };
  const luminance = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  const contrast = (a: string, b: string) => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi! + 0.05) / (lo! + 0.05);
  };

  it.each([
    ['light', light],
    ['dark', dark],
    ['dark chosen on this device', chosenDark],
  ] as const)('is at least 3:1 on --surface in the %s theme, and fainter than the text', (_theme, block) => {
    const faded = token(block, 'focus-faded');
    expect(contrast(faded, token(block, 'surface'))).toBeGreaterThanOrEqual(3);
    expect(contrast(faded, token(block, 'surface'))).toBeLessThan(contrast(token(block, 'fg'), token(block, 'surface')));
  });

  it('the two dark blocks agree', () => {
    expect(token(dark, 'focus-faded')).toBe(token(chosenDark, 'focus-faded'));
  });

  it('the focus bar’s own button colours leave the sign-in warning its warning colours (final review Minor 4)', () => {
    const rule = css.split('\n').find((l) => l.startsWith('.focus-bar button.topbar-status-action'));
    expect(rule).toBeDefined();
    expect(rule).toMatch(/^\.focus-bar button\.topbar-status-action:not\(\.warn\) \{/);
  });

  it('a chosen excuse is shown by more than its colour (final review Minor 11)', () => {
    const rule = css.split('\n').find((l) => l.startsWith(".promise-choices button[aria-pressed='true']"));
    expect(rule).toMatch(/font-weight: 600/);
    expect(rule).toMatch(/box-shadow: inset/);
  });

  it('fading has a transition only when motion is welcome', () => {
    const rules = css.split('\n').filter((l) => /focus-fade/.test(l) && /transition/.test(l));
    expect(rules.length).toBeGreaterThan(0);
    for (const rule of rules) {
      const at = css.indexOf(rule);
      const media = css.lastIndexOf('@media (prefers-reduced-motion: no-preference)', at);
      expect(media, rule).toBeGreaterThan(-1);
      expect(css.slice(media, at).includes('\n}\n'), rule).toBe(false);
    }
  });
});
