// Lists in the prose editor (docs/superpowers/specs/2026-12-12-text-formatting-design.md): TipTap's
// bullet and numbered lists, with their typing shortcuts switched off (typing `- ` or `1. ` at the
// start of a paragraph stays text), and an item that holds one paragraph and then any lists inside it.
//
// The editor only ever holds what the stored form can say, so what is on screen is what is saved
// and what a reload shows: at most three levels, every numbered list counted from 1, and never two
// lists of the same kind directly after each other inside one item (the stored form cannot tell them
// apart there, so they are joined). At the top level each list has its own marker line, so two that
// meet stay two. `ListShape` puts any change right, paste included.
import { Extension, type Editor } from '@tiptap/core';
import { BulletList, ListItem, ListKeymap, OrderedList } from '@tiptap/extension-list';
import { Fragment, NodeRange, type Node as PmNode, type NodeType } from '@tiptap/pm/model';
import { EditorState, Plugin, PluginKey, TextSelection, type Transaction } from '@tiptap/pm/state';
import type { Step } from '@tiptap/pm/transform';
import { liftListItem, sinkListItem } from '@tiptap/pm/schema-list';
import { textblocks } from './textblocks';

/** The deepest list level the stored form holds (0, 1, 2: three levels). */
export const MAX_LEVEL = 2;

const NoTypingBulletList = BulletList.extend({
  addInputRules() {
    return [];
  },
  addCommands() {
    return { toggleBulletList: () => ({ tr, dispatch }) => toggleListOn(tr, 'bulletList', !!dispatch) };
  },
});

const NoTypingOrderedList = OrderedList.extend({
  addInputRules() {
    return [];
  },
  addCommands() {
    return { toggleOrderedList: () => ({ tr, dispatch }) => toggleListOn(tr, 'orderedList', !!dispatch) };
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

/**
 * TipTap's item also brings a Delete key that hoists a nested list whose items hold lists of their
 * own; with a second list in the item it moved that list's words ahead of the hoisted ones (final
 * review I2). It is left out: `joinFirstSubItem` handles Delete there.
 */
const OneParagraphListItem = ListItem.extend({
  content: 'paragraph (bulletList | orderedList)*',
  addExtensions() {
    return [];
  },
});

/**
 * Delete at the end of an item's paragraph with a list right after it: the first item of that list
 * joins its text onto this paragraph, and what that item held, the rest of its list and this item's
 * later lists follow in the order they stood. Null anywhere else.
 */
function joinFirstSubItem(state: EditorState): Transaction | null {
  const { empty, $from: $c } = state.selection;
  const d = $c.depth - 1;
  if (!empty || d < 1 || $c.parentOffset !== $c.parent.content.size) return null;
  const item = $c.node(d);
  if (item.type.name !== 'listItem' || $c.index(d) !== 0 || item.childCount < 2) return null;
  const list = item.child(1);
  const first = list.firstChild!;
  const content: PmNode[] = [$c.parent.copy($c.parent.content.append(first.firstChild!.content))];
  first.forEach((child, _offset, i) => void (i > 0 && content.push(child)));
  if (list.childCount > 1) content.push(list.copy(list.content.cut(first.nodeSize)));
  item.forEach((child, _offset, i) => void (i > 1 && content.push(child)));
  const tr = state.tr.replaceWith($c.start(d), $c.end(d), content);
  return tr.setSelection(TextSelection.create(tr.doc, $c.pos));
}

/**
 * Backspace at the start of an item in a list inside an item that holds another list after it,
 * where ProseMirror cannot lift (final review I2): the item comes out one level, after its parent
 * item, taking along the items after it in its list and the parent's later lists, in their order.
 * Null anywhere else, and where ProseMirror's own lift works.
 */
function liftPastLaterLists(state: EditorState): Transaction | null {
  const { empty, $from: $c } = state.selection;
  const d = $c.depth - 1;
  if (!empty || d < 3 || $c.parentOffset !== 0 || $c.index(d) !== 0) return null;
  const item = $c.node(d);
  const list = $c.node(d - 1);
  const parent = $c.node(d - 2);
  if (item.type.name !== 'listItem' || parent.type.name !== 'listItem' || liftOne(state.doc, $c.before())) return null;
  const k = $c.index(d - 1);
  const j = $c.index(d - 2);
  const itemStart = $c.posAtIndex(k, d - 1) - $c.start(d - 1);
  const kept: PmNode[] = [];
  const lifted: PmNode[] = [];
  parent.forEach((child, _offset, i) => void (i < j && kept.push(child)));
  if (k > 0) kept.push(list.copy(list.content.cut(0, itemStart)));
  item.forEach((child) => void lifted.push(child));
  if (k < list.childCount - 1) lifted.push(list.copy(list.content.cut(itemStart + item.nodeSize)));
  parent.forEach((child, _offset, i) => void (i > j && lifted.push(child)));
  const keptItem = parent.copy(Fragment.from(kept));
  const tr = state.tr.replaceWith($c.before(d - 2), $c.after(d - 2), [keptItem, item.copy(Fragment.from(lifted))]);
  return tr.setSelection(TextSelection.create(tr.doc, $c.before(d - 2) + keptItem.nodeSize + 2));
}

/**
 * Backspace at the start of an item takes it out of its list (one level), and in a paragraph just
 * after a list joins it to the last item; Delete likewise forwards. Its Tab, which pulls a paragraph
 * into the list before it, is left out: outside a list Tab is not the editor's. Neither key ever
 * moves a word past another (`joinFirstSubItem`, `liftPastLaterLists`).
 */
const ListBackspace = ListKeymap.extend({
  addKeyboardShortcuts() {
    const { Tab: _tab, ...rest } = this.parent?.() ?? {};
    const first =
      (command: (state: EditorState) => Transaction | null, fallback: ((props: { editor: Editor }) => boolean) | undefined) =>
      (props: { editor: Editor }) => {
        const tr = command(props.editor.state);
        if (!tr) return fallback?.(props) ?? false;
        props.editor.view.dispatch(tr);
        return true;
      };
    return {
      ...rest,
      Delete: first(joinFirstSubItem, rest.Delete),
      'Mod-Delete': first(joinFirstSubItem, rest['Mod-Delete']),
      Backspace: first(liftPastLaterLists, rest.Backspace),
      'Mod-Backspace': first(liftPastLaterLists, rest['Mod-Backspace']),
    };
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

/**
 * The text blocks the selection of `tr` touches (the one holding the caret when it is empty), with
 * their positions. Only the selected stretch is walked: the format buttons ask on every transaction.
 */
function selectedBlocks(tr: Transaction): { node: PmNode; pos: number }[] {
  const { from, to } = tr.selection;
  const end = Math.min(Math.max(to, from + 1), tr.doc.content.size);
  const out: { node: PmNode; pos: number }[] = [];
  tr.doc.nodesBetween(from, end, (node, pos) => {
    if (!node.isTextblock) return true;
    if (pos + node.nodeSize > from && pos < end && (pos + 1 <= to || pos + node.nodeSize - 1 >= from)) out.push({ node, pos });
    return false;
  });
  return out;
}

/** The kind of the innermost list holding the text block that starts at `pos`, or null when it is no item's paragraph. */
function itemKind(doc: PmNode, pos: number): string | null {
  const $p = doc.resolve(pos);
  return $p.depth >= 2 && $p.parent.type.name === 'listItem' ? $p.node($p.depth - 1).type.name : null;
}

/**
 * Lifts the item whose paragraph starts at `pos` (in `state`) one level, as Shift+Tab does: steps on
 * a state that holds only the caret in that item, so ProseMirror moves just that one.
 */
function liftOne(doc: PmNode, pos: number): Step[] | null {
  const listItem = doc.type.schema.nodes.listItem!;
  const state = EditorState.create({ doc, selection: TextSelection.create(doc, pos + 1) });
  let steps: Step[] | null = null;
  liftListItem(listItem)(state, (t) => (steps = t.steps));
  return steps;
}

/**
 * Lifts each item whose paragraph starts at one of `positions` (in `tr.doc`), from the last to the
 * first, one level (`once`) or until it is a paragraph. One item at a time: lifting several items
 * together would join them into one item first, which an item of one paragraph cannot hold.
 */
function liftEach(tr: Transaction, positions: readonly number[], once: boolean): boolean {
  const start = tr.steps.length;
  for (const original of [...positions].sort((x, y) => y - x)) {
    for (let guard = 0; guard < 4; guard++) {
      const pos = tr.mapping.slice(start).map(original);
      if (!itemKind(tr.doc, pos)) break;
      const steps = liftOne(tr.doc, pos);
      if (!steps) break;
      steps.forEach((step) => tr.step(step));
      if (once) break;
    }
  }
  return tr.steps.length > start;
}

/**
 * The bullet and numbered list buttons and keys (`kind`), block by block. If every text block the
 * selection touches is already an item of a `kind` list (its nearest list), each comes out of its
 * lists and is a paragraph again. Otherwise each top-level paragraph in the selection becomes an
 * item of a `kind` list, each list of the other kind in the selection (nested ones too) becomes a
 * `kind` list, and new items join the `kind` lists beside them in the selection into one; pictures
 * stay where they are, between lists. One transaction (one undo step); the selection keeps its
 * words. `ListShape` then puts the result in the stored form's shape. False when nothing can change.
 */
function toggleListOn(tr: Transaction, kind: 'bulletList' | 'orderedList', dispatch: boolean): boolean {
  const schema = tr.doc.type.schema;
  const type = schema.nodes[kind]!;
  const listItem = schema.nodes.listItem!;
  const blocks = selectedBlocks(tr);
  if (blocks.length === 0) return false;
  const sel = tr.selection;
  if (blocks.every((b) => itemKind(tr.doc, b.pos) === kind)) {
    if (!dispatch) return true;
    const before = tr.steps.length;
    if (!liftEach(tr, blocks.map((b) => b.pos), false)) return false;
    tr.setSelection(sel.map(tr.doc, tr.mapping.slice(before)));
    return true;
  }
  // The top-level nodes and the lists (at any depth) the selection touches, in the document before any change.
  const { from, to } = sel;
  const paragraphs: number[] = [];
  const others: number[] = [];
  tr.doc.nodesBetween(from, Math.max(to, from + 1), (node, pos, parent) => {
    if (parent === tr.doc && node.type.name === 'paragraph') {
      // An empty paragraph among others is left as it is (it would be an empty item).
      if (node.content.size > 0 || blocks.length === 1) paragraphs.push(pos);
      return false;
    }
    if (isList(node) && node.type !== type) others.push(pos);
    return !node.isTextblock;
  });
  if (paragraphs.length === 0 && others.length === 0) return false;
  if (!dispatch) return true;
  const start = tr.steps.length;
  const map = (pos: number) => tr.mapping.slice(start).map(pos);
  for (const pos of others) tr.setNodeMarkup(map(pos), type);
  for (const pos of paragraphs) {
    const at = map(pos);
    const node = tr.doc.nodeAt(at)!;
    tr.wrap(new NodeRange(tr.doc.resolve(at), tr.doc.resolve(at + node.nodeSize), 0), [{ type }, { type: listItem }]);
  }
  // Join the lists of this kind that now meet in the selection, when one of a pair is new.
  const lo = map(from);
  const hi = map(Math.max(to, from + 1));
  /** Whether a top-level list was made here from a selected paragraph (one of its items' paragraphs was one). */
  const fresh = (at: { node: PmNode; pos: number }) =>
    paragraphs.some((p) => {
      const was = tr.mapping.slice(start).map(p, 1);
      return was > at.pos && was < at.pos + at.node.nodeSize;
    });
  for (let guard = 0; guard < 10_000; guard++) {
    let joined = false;
    let prev: { node: PmNode; pos: number } | null = null;
    tr.doc.forEach((node, offset) => {
      if (joined) return;
      const here = { node, pos: offset };
      if (prev && prev.node.type === type && node.type === type && prev.pos < hi && offset + node.nodeSize > lo && (fresh(prev) || fresh(here))) {
        tr.join(offset);
        joined = true;
      }
      prev = here;
    });
    if (!joined) break;
  }
  tr.setSelection(sel.map(tr.doc, tr.mapping.slice(start)));
  return true;
}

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
  // The selection as it was, mapped (an AllSelection stays one; review minor 1).
  return out.setSelection(sel.map(out.doc, out.mapping));
}

/** Shift+Tab on the list part of the selection: each item in it one level out, from the last to the first. Null when none can move. */
function liftPart(state: EditorState, part: { from: number; to: number }): Transaction | null {
  const items = textblocks(state.doc).filter(({ node, pos }) => pos + node.nodeSize > part.from && pos < part.to && itemKind(state.doc, pos));
  const tr = state.tr;
  if (!liftEach(tr, items.map((b) => b.pos), true)) return null;
  return tr.setSelection(state.selection.map(tr.doc, tr.mapping));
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
        const next = liftPart(editor.state, part);
        if (next) editor.view.dispatch(next);
        return true;
      },
      'Mod-Shift-x': ({ editor }) => editor.commands.toggleStrike(),
    };
  },
});
