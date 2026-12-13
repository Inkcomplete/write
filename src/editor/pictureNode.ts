// A picture in the text (step 7, plan Task 5; preflight F3, F21, F23, F29). The node is a block atom:
// it holds no text, so notes, word counts and fixes never see it (src/notes/anchor.ts gives it no
// plain text). Its Markdown is the picture line of src/project/pictures.ts (src/editor/markdown.ts).
//
// Nothing remote is ever loaded: the node's only HTML reading rule is its own element
// (`figure[data-picture]`); a pasted or dropped `<img>` matches nothing and is dropped. The picture
// shown is the bytes from this book's store, through a `blob:` URL that is revoked when the node
// view goes. Image files pasted or dropped go to the host (`onFile`), which runs the intake and asks
// for a description; nothing is inserted until then.
import { Node, mergeAttributes, type CommandProps } from '@tiptap/core';
import { Plugin, PluginKey, Selection, type EditorState, type Transaction } from '@tiptap/pm/state';
import { gapCursor } from '@tiptap/pm/gapcursor';
import type { Node as PMNode } from '@tiptap/pm/model';
import type { NodeView } from '@tiptap/pm/view';
import { isAppId } from '../project/ids';
import { repointPictureLine, type PictureFile } from '../project/pictures';
import type { PictureExt } from '../project/paths';
import type { PictureAttrs } from './markdown';

/** What this device has for a picture of the book. */
export type PictureState =
  /** Its bytes are here; `key` (their digest) is the same while the bytes are. */
  | { kind: 'here'; blob: Blob; key?: string }
  /** In the book's list, its bytes not on this device (yet). */
  | { kind: 'away' }
  /** In the book's trash (Replace picture… and Move to trash leave it there). */
  | { kind: 'in-trash' }
  /** Not in the book's list nor its trash (deleted for good, or a line from elsewhere). */
  | { kind: 'not-in-book' };

/** Where the editor's pictures come from: the book's store, for the open book. */
export interface PictureSource {
  load(id: string, ext: PictureExt): Promise<PictureState>;
  /** A sentence about this picture's trouble reaching the storage, or null. */
  problem(id: string, ext: PictureExt): string | null;
  /**
   * Calls back with 'pictures' when the book's pictures may have changed, with 'problems' when the
   * pictures' trouble reaching the storage may have; returns the unsubscribe.
   */
  subscribe(onChange: (what: 'pictures' | 'problems') => void): () => void;
}

export interface PictureOptions {
  source: PictureSource | null;
  /** An image file pasted or dropped (`at`: the drop's position, null for a paste). */
  onFile: ((file: File, at: number | null) => void) | null;
}

export const NOT_HERE = 'Picture not on this device yet.';
export const NOT_IN_BOOK = 'This picture is not in the book.';
export const IN_TRASH = 'This picture is in the trash. Restore it from the Trash screen.';

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    picture: {
      /** Inserts a picture at the caret, after the selected words' block, or after the block at `at`; with a paragraph after it if it would end the text. */
      insertPicture: (attrs: Omit<PictureAttrs, 'line'>, at?: number | null) => ReturnType;
      /**
       * Changes the description and caption of one use of a picture (that use only, F18), found by
       * the picture's id and which of its uses it is, never by a position kept from before: a text
       * rebuilt meanwhile could have another picture there (4+5 M4). Changes nothing, and fails,
       * when that use is not in the text any more.
       */
      updatePicture: (at: PictureAt, change: Pick<PictureAttrs, 'description' | 'caption'>) => ReturnType;
    };
  }
}

/** One use of a picture in a text: its id, and how many uses of the same picture come before it. */
export interface PictureAt {
  id: string;
  nth: number;
}

/** The use of a picture at `pos` in `doc`, or null when no picture is there. */
export function pictureAt(doc: PMNode, pos: number): PictureAt | null {
  const node = doc.nodeAt(pos);
  if (!node || node.type.name !== 'picture') return null;
  const id = (node.attrs as PictureAttrs).id;
  let nth = 0;
  doc.descendants((n, p) => {
    if (p >= pos) return false;
    if (n.type.name === 'picture' && (n.attrs as PictureAttrs).id === id) nth++;
    return true;
  });
  return { id, nth };
}

/** Where the use `at` of a picture is in `doc` now, or null when it is not there any more. */
export function positionOf(doc: PMNode, at: PictureAt): number | null {
  let seen = 0;
  let found: number | null = null;
  doc.descendants((n, p) => {
    if (found !== null) return false;
    if (n.type.name === 'picture' && (n.attrs as PictureAttrs).id === at.id && seen++ === at.nth) found = p;
    return true;
  });
  return found;
}

/**
 * Replace picture… (2026-12-13): a transaction that points every use of picture `from` in the
 * text at picture `to`, each keeping its description, caption and the line it was read from (with
 * only the path changed); null when the text shows no such picture. Not added to the undo list:
 * Ctrl+Z never brings back a picture that went to the trash.
 */
export function repointPictureNodes(state: EditorState, from: PictureFile, to: PictureFile): Transaction | null {
  const tr = state.tr;
  state.doc.descendants((n, pos) => {
    const a = n.attrs as PictureAttrs;
    if (n.type.name !== 'picture' || a.id !== from.id || a.ext !== from.ext) return true;
    tr.setNodeMarkup(pos, undefined, { ...a, id: to.id, ext: to.ext, line: a.line ? repointPictureLine(a.line, from, to) : null });
    return false;
  });
  return tr.docChanged ? tr.setMeta('addToHistory', false) : null;
}

const ext = (v: unknown): PictureExt | null => (v === 'jpg' || v === 'png' ? v : null);

export const Picture = Node.create<PictureOptions>({
  name: 'picture',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: false,

  // Its keys go before the editor's own Backspace and Delete, which would remove the picture at once.
  priority: 200,

  addOptions() {
    return { source: null, onFile: null };
  },

  addKeyboardShortcuts() {
    // Backspace at the start of the text after a picture (Delete at the end of the text before
    // one) selects the picture first; the next press removes it.
    const selectBeside = (dir: -1 | 1) => () => {
      const { selection, doc } = this.editor.state;
      const $c = selection.$from;
      if (!selection.empty || !$c.parent.isTextblock) return false;
      if (dir < 0 ? $c.parentOffset !== 0 : $c.parentOffset !== $c.parent.content.size) return false;
      const at = dir < 0 ? $c.before() : $c.after();
      const beside = dir < 0 ? doc.resolve(at).nodeBefore : doc.resolve(at).nodeAfter;
      if (beside?.type.name !== this.name) return false;
      return this.editor.commands.setNodeSelection(dir < 0 ? at - beside.nodeSize : at);
    };
    return { Backspace: selectBeside(-1), Delete: selectBeside(1) };
  },

  addAttributes() {
    return {
      id: { default: '', parseHTML: (el) => el.getAttribute('data-id') ?? '', renderHTML: (a) => ({ 'data-id': a.id }) },
      ext: { default: 'jpg', parseHTML: (el) => el.getAttribute('data-ext') ?? 'jpg', renderHTML: (a) => ({ 'data-ext': a.ext }) },
      description: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-description') ?? '',
        renderHTML: (a) => ({ 'data-description': a.description }),
      },
      caption: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-caption'),
        renderHTML: (a) => (a.caption ? { 'data-caption': a.caption } : {}),
      },
      // The line the picture was read from; only the Markdown writer uses it, never copied.
      line: { default: null, rendered: false },
    };
  },

  parseHTML() {
    // Its own element only, with an app id: never an <img> (F23).
    return [{ tag: 'figure[data-picture]', getAttrs: (el) => (isAppId(el.getAttribute('data-id') ?? '') && ext(el.getAttribute('data-ext')) ? null : false) }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['figure', mergeAttributes({ 'data-picture': '' }, HTMLAttributes)];
  },

  addNodeView() {
    return ({ node }) => new PictureView(node, this.options.source);
  },

  addCommands() {
    return {
      insertPicture:
        (attrs, at = null) =>
        ({ state, tr, dispatch }: CommandProps) => {
          const node = state.schema.nodes.picture!.create({ ...attrs, line: null });
          // At the caret; with words (or a picture) selected, after the block the selection ends in,
          // so nothing selected is lost (review M1); a drop, after the block it landed on. A picture
          // is never inside a list item: with the caret in a list, after the whole list.
          const { $from } = state.selection;
          let inList = false;
          for (let d = $from.depth; d > 0; d--) inList ||= $from.node(d).type.name === 'listItem';
          const after = at ?? (inList ? $from.after(1) : state.selection.empty ? null : state.selection.to);
          if (after === null) tr.replaceSelectionWith(node);
          else {
            const $at = tr.doc.resolve(Math.max(0, Math.min(after, tr.doc.content.size)));
            tr.insert($at.depth === 0 ? $at.pos : $at.after(1), node);
          }
          let end = -1;
          tr.doc.forEach((n, pos) => {
            if (n === node) end = pos + n.nodeSize;
          });
          if (end < 0) return false;
          // The writer goes on typing after the picture; a paragraph is added when it ends the text.
          if (end >= tr.doc.content.size) tr.insert(end, state.schema.nodes.paragraph!.create());
          tr.setSelection(Selection.near(tr.doc.resolve(end)));
          if (dispatch) tr.scrollIntoView();
          return true;
        },
      updatePicture:
        (at, change) =>
        ({ tr, state }: CommandProps) => {
          const pos = positionOf(state.doc, at);
          const node = pos === null ? null : state.doc.nodeAt(pos);
          if (pos === null || !node) return false;
          tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...change, line: null });
          return true;
        },
    };
  },

  addProseMirrorPlugins() {
    const options = this.options;
    const firstImage = (files: FileList | undefined | null): File | null => {
      for (const f of Array.from(files ?? [])) if (f.type === '' || f.type.startsWith('image/')) return f;
      return null;
    };
    return [
      gapCursor(),
      new Plugin({
        key: new PluginKey('pictureFiles'),
        props: {
          handlePaste(_view, event) {
            const file = options.onFile && firstImage(event.clipboardData?.files);
            // Words pasted from a word processor or a spreadsheet often come with a picture of
            // them: the words are pasted as ever, and the picture is only a picture when the
            // clipboard holds no words (final review I1).
            if (!file || hasWords(event.clipboardData)) return false;
            options.onFile!(file, null);
            return true;
          },
          handleDrop(view, event) {
            const file = options.onFile && firstImage((event as DragEvent).dataTransfer?.files);
            if (!file) return false;
            event.preventDefault();
            const at = view.posAtCoords({ left: (event as DragEvent).clientX, top: (event as DragEvent).clientY });
            options.onFile!(file, at?.pos ?? null);
            return true;
          },
        },
      }),
    ];
  },
});

/**
 * Whether a clipboard holds words worth pasting: plain text, or HTML with text in it. The HTML is
 * only read as a string (tags, comments, styles and scripts taken out), never parsed into a
 * document, so nothing in it is ever loaded.
 */
function hasWords(data: DataTransfer | null | undefined): boolean {
  if (!data) return false;
  if (/\S/.test(data.getData('text/plain'))) return true;
  const text = data
    .getData('text/html')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(style|script|title)\b[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;|&#160;|&#xa0;/gi, ' ');
  return /\S/.test(text);
}

/** The picture as the writer sees it: the picture itself, or a framed placeholder with its description. */
class PictureView implements NodeView {
  dom: HTMLElement;
  private frame: HTMLElement;
  private caption: HTMLElement;
  private trouble: HTMLElement;
  private url: string | null = null;
  /** The key of the bytes shown, or null for a placeholder. */
  private shown: string | null = null;
  /** The trouble sentence last said on the picture. */
  private said: string | null = null;
  private node: PMNode;
  private gone = false;
  private loading = 0;
  private unsubscribe: (() => void) | null = null;

  constructor(
    node: PMNode,
    private source: PictureSource | null,
  ) {
    this.node = node;
    this.dom = document.createElement('figure');
    this.dom.className = 'picture';
    this.dom.setAttribute('data-picture', '');
    this.dom.contentEditable = 'false';
    this.frame = document.createElement('div');
    this.frame.className = 'picture-frame';
    this.caption = document.createElement('figcaption');
    this.trouble = document.createElement('p');
    this.trouble.className = 'picture-trouble';
    this.dom.append(this.frame, this.caption, this.trouble);
    // Reloaded only when the book's pictures changed or this picture's own trouble did (review I1).
    this.unsubscribe =
      source?.subscribe((what) => {
        if (what === 'pictures' || this.source?.problem(this.attrs.id, this.attrs.ext) !== this.said) void this.load();
      }) ?? null;
    this.texts();
    void this.load();
  }

  private get attrs() {
    return this.node.attrs as PictureAttrs;
  }

  private texts() {
    const { caption } = this.attrs;
    this.caption.textContent = caption ?? '';
    this.caption.hidden = !caption;
    const trouble = this.source?.problem(this.attrs.id, this.attrs.ext) ?? null;
    this.said = trouble;
    this.trouble.textContent = trouble ?? '';
    this.trouble.hidden = !trouble;
    const img = this.frame.querySelector('img');
    if (img) img.alt = this.attrs.description;
    const said = this.frame.querySelector('.picture-description');
    if (said) said.textContent = this.attrs.description;
  }

  private async load() {
    const ticket = ++this.loading;
    const { id, ext } = this.attrs;
    let state: PictureState = { kind: 'away' };
    if (this.source) {
      try {
        state = await this.source.load(id, ext);
      } catch {
        state = { kind: 'away' };
      }
    }
    if (this.gone || ticket !== this.loading) return;
    this.show(state);
    this.texts();
  }

  private show(state: PictureState) {
    // The same bytes again: the picture shown stays, so the text around it does not move (review I1).
    if (state.kind === 'here' && state.key !== undefined && state.key === this.shown && this.frame.querySelector('img')) return;
    this.revoke();
    this.shown = state.kind === 'here' ? (state.key ?? null) : null;
    this.frame.replaceChildren();
    this.dom.classList.toggle('missing', state.kind !== 'here');
    if (state.kind === 'here') {
      this.url = URL.createObjectURL(state.blob);
      const img = document.createElement('img');
      img.src = this.url;
      img.alt = this.attrs.description;
      img.draggable = false;
      this.frame.append(img);
      return;
    }
    // A placeholder: the description, and why the picture is not shown (F29). The line is kept.
    const said = document.createElement('p');
    said.className = 'picture-description';
    const why = document.createElement('p');
    why.className = 'picture-why';
    why.textContent = state.kind === 'away' ? NOT_HERE : state.kind === 'in-trash' ? IN_TRASH : NOT_IN_BOOK;
    this.frame.append(said, why);
  }

  private revoke() {
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = null;
  }

  update(node: PMNode): boolean {
    if (node.type !== this.node.type) return false;
    const before = this.attrs;
    this.node = node;
    if (before.id !== node.attrs.id || before.ext !== node.attrs.ext) void this.load();
    this.texts();
    return true;
  }

  selectNode() {
    this.dom.classList.add('selected');
  }

  deselectNode() {
    this.dom.classList.remove('selected');
  }

  stopEvent() {
    return false;
  }

  ignoreMutation() {
    return true;
  }

  destroy() {
    this.gone = true;
    this.unsubscribe?.();
    this.revoke();
  }
}
