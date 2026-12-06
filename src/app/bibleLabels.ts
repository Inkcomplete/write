import type { BibleType } from '../project/types';

/** How a story bible entry's type is named on a button or in the Type field. */
export const BIBLE_TYPE_LABELS: Record<BibleType, string> = {
  character: 'Character',
  place: 'Place',
  note: 'Note',
  research: 'Research',
};

/** The sub-headings of the binder's Story bible section. */
export const BIBLE_GROUP_LABELS: Record<BibleType, string> = {
  character: 'Characters',
  place: 'Places',
  note: 'Notes',
  research: 'Research',
};

/** What an entry with no title is called on screen. */
export const UNTITLED_ENTRY = 'Untitled entry';

/** The title a new entry starts with, from the type's label (not its storage name). */
export const defaultEntryTitle = (type: BibleType): string => `Untitled ${BIBLE_TYPE_LABELS[type].toLowerCase()}`;
