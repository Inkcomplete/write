import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import type { Node as PMNode } from '@tiptap/pm/model';
import { markEscapeFree, useFocus } from '../focus/useFocus';
import { usePrefs } from '../goals/prefs';

// Typewriter scrolling and fading (step 10, preflight F26, F30), in both editors. Installed always;
// it reads focus mode and this device's choices at run time, so switching either never remounts
// the editor. It reads and scrolls the text's scroll area (or the window), and adds one decoration:
// it never changes the text, the selection or the undo history (its one transaction carries no step and stays out of History).

const focusKey = new PluginKey('focusMode');

/** How far to scroll so that the caret line's middle sits at the middle of the visible area. */
export function centreDelta(caret: { top: number; bottom: number }, viewport: { top: number; height: number }): number {
  return Math.round((caret.top + caret.bottom) / 2 - (viewport.top + viewport.height / 2));
}

/** The block that stays bright: the top-level block holding `pos` (a paragraph, or a script line; F30). */
export function currentUnit(doc: PMNode, pos: number): { from: number; to: number } | null {
  const at = Math.max(0, Math.min(pos, doc.content.size));
  const $pos = doc.resolve(at);
  if ($pos.depth >= 1) return { from: $pos.before(1), to: $pos.after(1) };
  // Between blocks (a picture chosen as a whole): the block after, or the last one.
  const after = doc.childAfter(at);
  if (after.node) return { from: after.offset, to: after.offset + after.node.nodeSize };
  const before = doc.childBefore(at);
  return before.node ? { from: before.offset, to: before.offset + before.node.nodeSize } : null;
}

/** What is switched on now: focus mode, with each of its two editor choices. */
function choices(): { typewriter: boolean; fade: boolean } {
  const on = useFocus.getState().on;
  const prefs = usePrefs.getState().focus;
  return { typewriter: on && prefs.typewriter, fade: on && prefs.fade };
}

/**
 * The box the text scrolls in: its nearest ancestor that scrolls (the Write page's middle column on a
 * wide screen), or null for the window (a phone, where the page scrolls as one).
 */
export function scrollBox(dom: Element): HTMLElement | null {
  for (let el = dom.parentElement; el && el !== document.body && el !== document.documentElement; el = el.parentElement) {
    const y = getComputedStyle(el).overflowY;
    if ((y === 'auto' || y === 'scroll') && el.scrollHeight > el.clientHeight) return el;
  }
  return null;
}

/** Scrolls the text's scroll area (or the window) so the caret line is in the middle of what can be seen; never animated. */
export function centreCaret(view: EditorView): void {
  let caret: { top: number; bottom: number };
  try {
    caret = view.coordsAtPos(view.state.selection.head);
  } catch {
    return; // no layout to read
  }
  const box = scrollBox(view.dom);
  if (box) {
    const rect = box.getBoundingClientRect();
    const delta = centreDelta(caret, { top: rect.top + box.clientTop, height: box.clientHeight });
    if (delta !== 0) box.scrollBy({ top: delta, left: 0, behavior: 'instant' });
    return;
  }
  const visual = window.visualViewport;
  const viewport = visual ? { top: visual.offsetTop, height: visual.height } : { top: 0, height: window.innerHeight };
  const delta = centreDelta(caret, viewport);
  if (delta !== 0) window.scrollBy({ top: delta, left: 0, behavior: 'instant' });
}

export const FocusExtension = Extension.create({
  name: 'focusMode',
  // Asked last for a key: an Escape that reaches it was taken by nothing else in the editor.
  priority: 1,
  addProseMirrorPlugins() {
    // The last input: a key (or the text it typed) moves the page; a press of the mouse or a finger
    // does not, so a selection made with the mouse is never fought (F26).
    let input: 'key' | 'pointer' = 'pointer';
    let composing = false;
    const key = () => {
      input = 'key';
      return false;
    };
    const pointer = () => {
      input = 'pointer';
      return false;
    };
    return [
      new Plugin({
        key: focusKey,
        props: {
          handleKeyDown(_view, event) {
            if (event.key === 'Escape' && !event.isComposing && useFocus.getState().on) markEscapeFree(event);
            return false;
          },
          decorations(state) {
            if (!choices().fade) return null;
            const unit = currentUnit(state.doc, state.selection.head);
            return unit ? DecorationSet.create(state.doc, [Decoration.node(unit.from, unit.to, { class: 'is-current' })]) : null;
          },
          attributes: (): Record<string, string> => (choices().fade ? { class: 'focus-fade' } : {}),
          handleDOMEvents: {
            keydown: key,
            // Typed, pasted or dictated text; text dragged with the mouse is the mouse's.
            beforeinput(_view, event) {
              if (!/Drop|Drag/.test((event as InputEvent).inputType)) input = 'key';
              return false;
            },
            mousedown: pointer,
            pointerdown: pointer,
            touchstart: pointer,
            compositionstart() {
              composing = true;
              return false;
            },
            compositionend(view) {
              composing = false;
              // Once ProseMirror has read the composed text.
              setTimeout(() => {
                if (!view.isDestroyed && choices().typewriter && input === 'key' && !view.composing) centreCaret(view);
              }, 30);
              return false;
            },
          },
        },
        view(view) {
          let shown = choices();
          // A change of focus mode or of a box: redraw the decorations at once, with a transaction that
          // changes nothing (no step, kept out of the undo history).
          const follow = () => {
            const now = choices();
            if (now.fade === shown.fade && now.typewriter === shown.typewriter) return;
            const started = now.typewriter && !shown.typewriter;
            shown = now;
            if (view.isDestroyed) return;
            view.dispatch(view.state.tr.setMeta(focusKey, now).setMeta('addToHistory', false));
            // Coming in: the caret line to the middle once the page has been laid out again.
            if (started) requestAnimationFrame(() => !view.isDestroyed && choices().typewriter && centreCaret(view));
          };
          const stopFocus = useFocus.subscribe(follow);
          const stopPrefs = usePrefs.subscribe(follow);
          return {
            update(v, prev) {
              if (v.state.doc === prev.doc && v.state.selection.eq(prev.selection)) return;
              if (!choices().typewriter || input !== 'key' || composing || v.composing) return;
              // A selection made or stretched with the keyboard (Ctrl+A, Shift+arrows) is not typing:
              // its far end is not brought to the middle, so selecting everything does not jump to the end.
              if (v.state.doc === prev.doc && !v.state.selection.empty) return;
              centreCaret(v);
            },
            destroy() {
              stopFocus();
              stopPrefs();
            },
          };
        },
      }),
    ];
  },
});
