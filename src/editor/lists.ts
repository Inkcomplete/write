// Lists in the prose editor (docs/superpowers/specs/2026-12-12-text-formatting-design.md): TipTap's
// bullet and numbered lists, with their typing shortcuts switched off (typing `- ` or `1. ` at the
// start of a paragraph stays text), and an item that holds one paragraph and then any lists inside it.
import { BulletList, ListItem, OrderedList } from '@tiptap/extension-list';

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
});

const OneParagraphListItem = ListItem.extend({
  content: 'paragraph (bulletList | orderedList)*',
});

/** The configured list extensions, for the prose editor's extension list. */
export const ListNodes = [NoTypingBulletList, NoTypingOrderedList, OneParagraphListItem];
