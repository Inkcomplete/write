// Lists in the prose editor (docs/superpowers/specs/2026-12-12-text-formatting-design.md): TipTap's
// bullet and numbered lists, with their typing shortcuts switched off (typing `- ` or `1. ` at the
// start of a paragraph stays text), and an item that holds one paragraph and then any lists inside it.
//
// The editor only ever holds what the stored form can say, so what is on screen is what is saved
// and what a reload shows: at most three levels, every numbered list counted from 1, and never two
// lists of the same kind directly after each other inside one item (the stored form cannot tell them
// apart there, so they are joined). At the top level each list has its own marker line, so two that
// meet stay two. `ListShape` puts any change right, paste included.
import { Extension } from '@tiptap/core';
import { BulletList, ListItem, ListKeymap, OrderedList } from '@tiptap/extension-list';
import type { Node as PmNode, NodeType } from '@tiptap/pm/model';
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state';
import { liftListItem, sinkListItem } from '@tiptap/pm/schema-list';
import { textblocks } from './textblocks';

/** The deepest list level the stored form holds (0, 1, 2: three levels). */
export const MAX_LEVEL = 2;

const NoTypingBulletList = BulletList.extend({
  addInputRules() {
    return [];
  },
});

const NoTypingOrderedList = OrderedList.extend({
  addInputRules() {
    return [];
  },
  // Every numbered list counts from 1 in digits, as it is stored: a pasted `start` or `type` is not kept.
  addAttributes() {
    return {
      start: { default: 1, parseHTML: () => 1 },
      type: { default: null, parseHTML: () => null },
    };
  },
  // TipTap's own paste handler turns plain-text `1. a` lines into a list; pasted plain text stays
  // paragraphs here, as typed `1. ` does.
  addProseMirrorPlugins() {
    return [];
  },
});

const OneParagraphListItem = ListItem.extend({
  content: 'paragraph (bulletList | orderedList)*',
});

/**
 * Backspace at the start of an item takes it out of its list (one level), and in a paragraph just
 * after a list joins it to the last item; Delete likewise forwards. Its Tab, which pulls a paragraph
 * into the list before it, is left out: outside a list Tab is not the editor's.
 */
const ListBackspace = ListKeymap.extend({
  addKeyboardShortcuts() {
    const { Tab: _tab, ...rest } = this.parent?.() ?? {};
    return rest;
  },
}).configure({ listTypes: [{ itemName: 'listItem', wrapperNames: ['bulletList', 'orderedList'] }] });

const isList = (node: PmNode) => node.type.name === 'bulletList' || node.type.name === 'orderedList';

/** The deepest list level in the document; -1 with no list. */
function deepestLevel(node: PmNode, level = 0): number {
  let deepest = -1;
  node.forEach((child) => {
    if (isList(child)) {
      deepest = Math.max(deepest, level);
      child.forEach((item) => (deepest = Math.max(deepest, deepestLevel(item, level + 1))));
    }
  });
  return deepest;
}

type Fix = { kind: 'join'; pos: number } | { kind: 'number'; pos: number } | { kind: 'flatten'; from: number; to: number; lists: PmNode[] };

/** The lists of one item at the deepest level, with every list below them brought up to it in reading order. */
function flattened(lists: readonly PmNode[]): PmNode[] {
  const run: { type: NodeType; item: PmNode }[] = [];
  const walk = (list: PmNode) =>
    list.forEach((item) => {
      run.push({ type: list.type, item: item.copy(item.content.cut(0, item.firstChild!.nodeSize)) });
      item.forEach((child) => {
        if (isList(child)) walk(child);
      });
    });
  lists.forEach(walk);
  const out: PmNode[] = [];
  let start = 0;
  for (let i = 1; i <= run.length; i++) {
    if (i < run.length && run[i]!.type === run[start]!.type) continue;
    out.push(run[start]!.type.create(null, run.slice(start, i).map((r) => r.item)));
    start = i;
  }
  return out;
}

/** The first thing in `node` (content starting at `start`, holding lists at `level`) the stored form could not say. */
function firstFix(node: PmNode, start: number, level: number): Fix | null {
  let found: Fix | null = null;
  let prev: PmNode | null = null;
  const lists: PmNode[] = [];
  let listsFrom = -1;
  node.forEach((child, offset) => {
    if (found) return;
    const pos = start + offset;
    if (isList(child)) {
      // Inside an item two lists of one kind would be stored as one: they are joined. At the top
      // level each list has its own marker line, so two that meet stay two (a writer's own lists).
      if (level > 0 && prev && prev.type === child.type) return void (found = { kind: 'join', pos });
      if (child.type.name === 'orderedList' && (child.attrs.start !== 1 || child.attrs.type !== null)) return void (found = { kind: 'number', pos });
      if (listsFrom < 0) listsFrom = pos;
      lists.push(child);
      child.forEach((item, itemOffset) => {
        if (found) return;
        if (level < MAX_LEVEL) found = firstFix(item, pos + 1 + itemOffset + 1, level + 1);
      });
    }
    prev = child;
  });
  if (found || level !== MAX_LEVEL) return found;
  // At the deepest level an item holds only its paragraph: anything below it comes up to this level.
  const tooDeep = lists.some((list) => {
    let deeper = false;
    list.forEach((item) => (deeper ||= item.childCount > 1));
    return deeper;
  });
  return tooDeep ? { kind: 'flatten', from: listsFrom, to: start + node.content.size, lists: flattened(lists) } : null;
}

/** Where the caret's ends are, as (text block, offset), to put them back after a block is rebuilt. */
function textPlace(doc: PmNode, pos: number): { index: number; offset: number } | null {
  const blocks = textblocks(doc);
  for (let i = 0; i < blocks.length; i++) {
    const { node, pos: at } = blocks[i]!;
    if (pos > at && pos <= at + node.nodeSize - 1) return { index: i, offset: pos - at - 1 };
  }
  return null;
}

/** Puts the document's lists in the shape the stored form holds, in `tr`; false when they already are. */
export function shapeLists(tr: Transaction): boolean {
  let changed = false;
  for (let guard = 0; guard < 10_000; guard++) {
    const fix = firstFix(tr.doc, 0, 0);
    if (!fix) break;
    changed = true;
    if (fix.kind === 'join') tr.join(fix.pos);
    else if (fix.kind === 'number') tr.setNodeMarkup(fix.pos, undefined, { start: 1, type: null });
    else {
      // The rebuilt lists hold the same text blocks in the same order: the caret keeps its words.
      const { anchor, head } = tr.selection;
      const inside = (p: number) => p >= fix.from && p <= fix.to;
      const places = inside(anchor) || inside(head) ? [textPlace(tr.doc, anchor), textPlace(tr.doc, head)] : null;
      tr.replaceWith(fix.from, fix.to, fix.lists);
      if (places && places[0] && places[1]) {
        const blocks = textblocks(tr.doc);
        const back = (p: { index: number; offset: number }) => blocks[p.index]!.pos + 1 + p.offset;
        tr.setSelection(TextSelection.create(tr.doc, back(places[0]), back(places[1])));
      }
    }
  }
  return changed;
}

/** After any change (typing, paste, delete, undo), the lists are put in the stored form's shape. */
const ListShape = Extension.create({
  name: 'listShape',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('inkcompleteListShape'),
        appendTransaction(trs, _old, state: EditorState) {
          if (!trs.some((tr) => tr.docChanged)) return null;
          const tr = state.tr;
          return shapeLists(tr) ? tr : null;
        },
      }),
    ];
  },
});

/** The configured list extensions, for the prose editor's extension list. */
export const ListNodes = [NoTypingBulletList, NoTypingOrderedList, OneParagraphListItem, ListBackspace, ListShape];

/** The outermost list holding `pos`, as its position and node; null outside a list. */
function outerList(doc: PmNode, pos: number): { pos: number; node: PmNode } | null {
  const $p = doc.resolve(pos);
  for (let d = 1; d <= $p.depth; d++) if (isList($p.node(d))) return { pos: $p.before(d), node: $p.node(d) };
  return null;
}

/**
 * The part of the selection that is in a list, for Tab and Shift+Tab: the whole selection when it
 * starts and ends in one list; else cut to the text of the list it starts or ends in, or of the
 * first list it covers. Null when no part of the selection is in a list.
 */
function listPart(state: EditorState): { from: number; to: number } | null {
  const { from, to } = state.selection;
  const doc = state.doc;
  const start = outerList(doc, from);
  const end = outerList(doc, to);
  if (start && end && start.pos === end.pos) return { from, to };
  let list = start ?? end;
  if (!list) {
    doc.nodesBetween(from, to, (node, pos) => {
      if (!list && isList(node)) list = { pos, node };
      return !list && !node.isTextblock;
    });
  }
  if (!list) return null;
  const { pos, node } = list as { pos: number; node: PmNode };
  const blocks = textblocks(doc).filter((b) => b.pos > pos && b.pos < pos + node.nodeSize);
  const first = blocks[0]!;
  const last = blocks[blocks.length - 1]!;
  return {
    from: start && start.pos === pos ? from : first.pos + 1,
    to: start && start.pos === pos ? last.pos + last.node.nodeSize - 1 : end && end.pos === pos ? to : last.pos + last.node.nodeSize - 1,
  };
}

/**
 * Runs `command` (sink or lift) on the list part of the selection; the selection is then put back
 * where it was. Returns the transaction, or null when the command could do nothing.
 */
function onListPart(
  state: EditorState,
  part: { from: number; to: number },
  command: (state: EditorState, dispatch: (tr: Transaction) => void) => boolean,
): Transaction | null {
  const sel = state.selection;
  const same = part.from === sel.from && part.to === sel.to;
  const working = same ? state : state.apply(state.tr.setSelection(TextSelection.create(state.doc, part.from, part.to)));
  let made: Transaction | null = null;
  command(working, (tr) => (made = tr));
  if (!made) return null;
  if (same) return made;
  const out = state.tr;
  for (const step of (made as Transaction).steps) out.step(step);
  return out.setSelection(TextSelection.create(out.doc, out.mapping.map(sel.anchor), out.mapping.map(sel.head)));
}

/**
 * Tab and Shift+Tab in a list: the item goes one level in or out. In a list they are always the
 * editor's (at the third level, or on a list's first item, Tab does nothing but the focus stays in
 * the text); outside a list they are not touched. A selection that is only partly in a list moves
 * the items in that part, and keeps the focus in the text. Ctrl/Cmd+Shift+X strikes through. Default priority,
 * so a Continue suggestion on screen (150) takes Tab first.
 */
export const ListKeys = Extension.create({
  name: 'listKeys',
  addKeyboardShortcuts() {
    return {
      Tab: ({ editor }) => {
        const part = listPart(editor.state);
        if (!part) return false;
        const next = onListPart(editor.state, part, sinkListItem(editor.schema.nodes.listItem!));
        if (next && deepestLevel(next.doc) <= MAX_LEVEL) editor.view.dispatch(next);
        return true;
      },
      'Shift-Tab': ({ editor }) => {
        const part = listPart(editor.state);
        if (!part) return false;
        const next = onListPart(editor.state, part, liftListItem(editor.schema.nodes.listItem!));
        if (next) editor.view.dispatch(next);
        return true;
      },
      'Mod-Shift-x': ({ editor }) => editor.commands.toggleStrike(),
    };
  },
});
