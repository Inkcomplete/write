// Text formatting (Task 4): bold, italic, underline, strike through, bullet list and numbered list,
// as six quiet toggles in the row above the text of a scene, a sketchpad or a story bible entry.
// They never keep the focus or the selection: a click leaves both in the text, and a press from
// the keyboard puts the focus back there.
import { useEffect, useReducer, type JSX, type ReactNode } from 'react';
import type { Editor } from '@tiptap/core';
import { isMac } from './NotesMargin';

export type Format = 'bold' | 'italic' | 'underline' | 'strike' | 'bulletList' | 'orderedList';

const FORMATS: readonly Format[] = ['bold', 'italic', 'underline', 'strike', 'bulletList', 'orderedList'];

const NAMES: Record<Format, [name: string, keys: string]> = {
  bold: ['Bold', 'B'],
  italic: ['Italic', 'I'],
  underline: ['Underline', 'U'],
  strike: ['Strike through', 'Shift+X'],
  bulletList: ['Bullet list', 'Shift+8'],
  orderedList: ['Numbered list', 'Shift+7'],
};

/** Name and tooltip of each button, e.g. `Bold (Ctrl+B)`; `Cmd` on a Mac. */
export function formatLabels(): Record<Format, string> {
  const mod = isMac() ? 'Cmd' : 'Ctrl';
  const labels = {} as Record<Format, string>;
  for (const f of FORMATS) labels[f] = `${NAMES[f][0]} (${mod}+${NAMES[f][1]})`;
  return labels;
}

function toggle(editor: Editor, format: Format): void {
  const chain = editor.chain().focus();
  switch (format) {
    case 'bold':
      chain.toggleBold().run();
      return;
    case 'italic':
      chain.toggleItalic().run();
      return;
    case 'underline':
      chain.toggleUnderline().run();
      return;
    case 'strike':
      chain.toggleStrike().run();
      return;
    case 'bulletList':
      chain.toggleBulletList().run();
      return;
    case 'orderedList':
      chain.toggleOrderedList().run();
      return;
  }
}

/** The kind of the list the caret is nearest inside, if any: a numbered list in a bullet item is a numbered list. */
function innermostList(editor: Editor): 'bulletList' | 'orderedList' | null {
  const { $from } = editor.state.selection;
  for (let d = $from.depth; d > 0; d--) {
    const name = $from.node(d).type.name;
    if (name === 'bulletList' || name === 'orderedList') return name;
  }
  return null;
}

/** Whether the format's command can act on the selection now (a picture chosen alone takes no list). */
function canRun(editor: Editor, format: Format): boolean {
  const can = editor.can();
  switch (format) {
    case 'bold':
      return can.toggleBold();
    case 'italic':
      return can.toggleItalic();
    case 'underline':
      return can.toggleUnderline();
    case 'strike':
      return can.toggleStrike();
    case 'bulletList':
      return can.toggleBulletList();
    case 'orderedList':
      return can.toggleOrderedList();
  }
}

function isOn(editor: Editor | null, format: Format): boolean {
  if (!editor) return false;
  if (format === 'bulletList' || format === 'orderedList') return innermostList(editor) === format;
  return editor.isActive(format);
}

const svg = (children: ReactNode) => (
  <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">
    {children}
  </svg>
);

const FACES: Record<Format, ReactNode> = {
  bold: <b>B</b>,
  italic: <i>I</i>,
  underline: <u>U</u>,
  strike: <s>S</s>,
  bulletList: svg(
    <>
      <circle cx="2.5" cy="4" r="1.4" fill="currentColor" />
      <circle cx="2.5" cy="8" r="1.4" fill="currentColor" />
      <circle cx="2.5" cy="12" r="1.4" fill="currentColor" />
      <path d="M6 4h9M6 8h9M6 12h9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </>,
  ),
  orderedList: svg(
    <>
      <text x="0" y="5.5" fontSize="5.5" fontFamily="inherit" fill="currentColor">1</text>
      <text x="0" y="9.7" fontSize="5.5" fontFamily="inherit" fill="currentColor">2</text>
      <text x="0" y="13.9" fontSize="5.5" fontFamily="inherit" fill="currentColor">3</text>
      <path d="M6 4h9M6 8h9M6 12h9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </>,
  ),
};

export default function FormatTools({ editor }: { editor: Editor | null }): JSX.Element {
  // The pressed state follows the caret: read again after every change of the text or the selection.
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!editor) return;
    editor.on('transaction', refresh);
    refresh();
    return () => {
      editor.off('transaction', refresh);
    };
  }, [editor]);
  const labels = formatLabels();
  const usable = editor !== null && !editor.isDestroyed;
  return (
    <span role="group" aria-label="Text formatting" className="format-tools">
      {FORMATS.map((f) => {
        const keys = NAMES[f][1];
        return (
          <button
            key={f}
            type="button"
            className={`format-button format-${f}`}
            aria-label={labels[f]}
            title={labels[f]}
            aria-keyshortcuts={`Control+${keys} Meta+${keys}`}
            aria-pressed={usable && isOn(editor, f) ? 'true' : 'false'}
            // Read again on every transaction, as the pressed state is.
            disabled={!usable || !canRun(editor, f)}
            // A mouse press must not take the focus or the selection from the text.
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              if (editor && !editor.isDestroyed) toggle(editor, f);
            }}
          >
            {FACES[f]}
          </button>
        );
      })}
    </span>
  );
}
