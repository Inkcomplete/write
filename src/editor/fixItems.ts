// The fixes in the text: underlined, listed in the panel, and followed through every transaction.
//
// A fix is tracked by its whole word: everything between the spaces around it, so with the
// punctuation touching it. After every change the tracked range is widened to the nearest spaces
// again and compared as a whole:
// - equal to the fixed word: still applied (underlined, Undo offered);
// - equal to the original word: the fix was undone (Ctrl/Cmd+Z, or typed back): it leaves the
//   list and is not offered again in that place. A redo brings the row back;
// - the word deleted (its range collapsed): the row leaves the list;
// - anything else: the text has changed since the fix. The row stays, says so, and offers nothing.
//   If only letters were added next to the word, removing them makes the fix whole again; once
//   any part of the word itself was deleted, the row stays changed (only undo/redo can restore it).
import { Plugin, PluginKey, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import type { Node as PmNode } from '@tiptap/pm/model';
import type { FixKind } from '../assistant/assistantStore';
import { widen, type CharOp } from './fixGuard';

export interface Item {
  id: string;
  /** The tracked range: the fixed word (applied) or the original word (suggested), while unchanged. */
  from: number;
  to: number;
  before: string;
  after: string;
  kind: FixKind;
  status: 'applied' | 'suggested';
  /** The text there is no longer the word this fix is about. */
  changed: boolean;
  /** Part of the word was deleted since the fix: it stays changed whatever is typed there. */
  broken?: boolean;
}

export interface ItemsState {
  items: Item[];
  /** Applied fixes the last transaction undid, with `from`–`to` holding the original word again. */
  undone: Item[];
  /** Applied fixes undone with Ctrl/Cmd+Z, kept so a redo can bring their rows back. */
  gone: Item[];
  decorations: DecorationSet;
}

export interface ItemsMeta {
  add?: Item[];
  remove?: string[];
  /** A suggestion accepted: its new range, in the transaction's resulting document. */
  accept?: { id: string; from: number; to: number };
}

export const itemsKey = new PluginKey<ItemsState>('inkcompleteFixItems');
/** Marks a transaction made by the fix plugin to put a fix in (not typing). */
export const ownKey = new PluginKey('inkcompleteFixOwn');

/** The whole word (between spaces) at from–to, if both ends lie in one paragraph (a list item's included). */
export function wordAt(doc: PmNode, from: number, to: number): { from: number; to: number; text: string } | null {
  if (from > to || from < 0 || to > doc.content.size) return null;
  const $a = doc.resolve(from);
  const $b = doc.resolve(to);
  if (!$a.parent.isTextblock || !$a.sameParent($b)) return null;
  const start = $a.start();
  const text = $a.parent.textContent;
  const w = widen(text, from - start, to - start);
  return { from: start + w.start, to: start + w.end, text: text.slice(w.start, w.end) };
}

/** The key prosemirror-history puts on its undo and redo transactions. */
const HISTORY_META = 'history$';
const MAX_GONE = 50;

/** Maps it.from–it.to through tr, noting whether any of the range itself was deleted. */
function mapRange(it: Item, tr: Transaction): { from: number; to: number; deleted: boolean } {
  let { from, to } = it;
  let deleted = false;
  for (const map of tr.mapping.maps) {
    map.forEach((oldStart, oldEnd) => {
      if (oldEnd > oldStart && oldStart < to && oldEnd > from) deleted = true;
    });
    from = map.map(from, 1);
    to = map.map(to, -1);
  }
  return { from, to, deleted };
}

type Followed = { item: Item; fate: 'kept' | 'undone' | 'deleted' };

function follow(it: Item, tr: Transaction, doc: PmNode, meta: ItemsMeta | undefined): Followed {
  const mapped = mapRange(it, tr);
  if (mapped.from >= mapped.to) return { item: it, fate: 'deleted' };
  const history = tr.getMeta(HISTORY_META) !== undefined;
  let next: Item = { ...it, from: mapped.from, to: mapped.to };
  if (mapped.deleted && !history) next.broken = true;
  if (history) next.broken = false;
  if (meta?.accept?.id === it.id) next = { ...next, from: meta.accept.from, to: meta.accept.to, status: 'applied', broken: false };
  const word = wordAt(doc, next.from, next.to);
  const expected = next.status === 'applied' ? next.after : next.before;
  if (word?.text === expected && !next.broken) return { item: { ...next, from: word.from, to: word.to, changed: false }, fate: 'kept' };
  if (next.status === 'applied' && word?.text === next.before && (!next.broken || history)) {
    return { item: { ...next, from: word.from, to: word.to }, fate: 'undone' };
  }
  // Keep the mapped range: if letters were only added beside the word, removing them makes it whole again.
  return { item: { ...next, changed: true }, fate: 'kept' };
}

/** Holds the fixes in the text, and runs `start` with the editor view once it exists. */
export function itemsPlugin(start: (view: EditorView) => { destroy(): void }): Plugin<ItemsState> {
  return new Plugin<ItemsState>({
    key: itemsKey,
    view: start,
    state: {
      init: () => ({ items: [], undone: [], gone: [], decorations: DecorationSet.empty }),
      apply(tr, prev, _old, state) {
        const meta = tr.getMeta(itemsKey) as ItemsMeta | undefined;
        if (!tr.docChanged && !meta) return prev.undone.length ? { ...prev, undone: [] } : prev;
        const items: Item[] = [];
        const undone: Item[] = [];
        let gone: Item[] = [];
        for (const it of prev.items) {
          if (meta?.remove?.includes(it.id)) continue;
          const { item, fate } = follow(it, tr, state.doc, meta);
          if (fate === 'undone') undone.push(item);
          else if (fate === 'kept') items.push(item);
        }
        // Rows of fixes undone before: a redo (a history transaction) that puts the fixed word
        // back brings the row back.
        const history = tr.getMeta(HISTORY_META) !== undefined;
        for (const it of prev.gone) {
          const mapped = mapRange(it, tr);
          if (mapped.from >= mapped.to) continue;
          const word = wordAt(state.doc, mapped.from, mapped.to);
          if (history && word?.text === it.after) {
            items.push({ ...it, from: word.from, to: word.to, changed: false, broken: false });
          } else gone.push({ ...it, from: mapped.from, to: mapped.to });
        }
        gone = [...gone, ...undone].slice(-MAX_GONE);
        items.push(...(meta?.add ?? []));
        const decorations = DecorationSet.create(
          state.doc,
          items
            .filter((i) => !i.changed && i.from < i.to)
            .map((i) => Decoration.inline(i.from, i.to, { class: i.status === 'applied' ? 'fix-applied' : 'fix-suggested' })),
        );
        return { items, undone, gone, decorations };
      },
    },
    props: {
      decorations: (state) => itemsKey.getState(state)?.decorations,
    },
  });
}

/**
 * Applies character edits at `base` (the document position of offset 0), last first. A replaced
 * character keeps its own marks; an inserted one takes the marks of the character before it.
 */
export function applyOps(tr: Transaction, base: number, ops: CharOp[]): void {
  const schema = tr.doc.type.schema;
  for (const op of [...ops].reverse()) {
    const pos = base + op.at;
    if (op.remove) {
      const marks = tr.doc.nodeAt(pos)?.marks ?? [];
      if (op.insert) tr.replaceWith(pos, pos + 1, schema.text(op.insert, marks));
      else tr.delete(pos, pos + 1);
    } else {
      const marks = (op.at > 0 ? tr.doc.nodeAt(pos - 1) : tr.doc.nodeAt(pos))?.marks ?? [];
      tr.insert(pos, schema.text(op.insert, marks));
    }
  }
}
