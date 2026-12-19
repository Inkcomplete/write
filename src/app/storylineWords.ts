// The storyline board's sentences (Plotris storylines): plain, saying what happened or what to do.
// Dad humour only in the empty state, one line (docs/brand/BRANDING.md).
import { plural } from './format';
import type { PlotProblem } from '../plot/ops';
import type { StorylineColour } from '../plot/types';
import { MAX_HAPPENING_TEXT, MAX_HAPPENING_TITLE, MAX_PLOT_NAME } from '../plot/types';

export const BOARD_HINT = 'Columns are where in the book things happen. Each row is a storyline. Each card is a happening.';
export const EMPTY_DRY = 'The plot thickens. Any minute now.';
export const EMPTY_DO = 'Add a column for each part of the book, and a storyline for each thread you follow, such as a character, a debt or a secret.';
export const NO_COLUMNS = 'No columns yet. Add a column for each part of the book.';
export const NO_STORYLINES = 'No storylines yet. Add one for each thread you follow.';

const n = (v: number) => v.toLocaleString('en-US');

/** Why a change was not made, as the writer reads it. */
export function problemText(p: PlotProblem | 'failed'): string {
  switch (p) {
    case 'not-found':
      return 'That is no longer on the board. It may have been removed on another device.';
    case 'title-required':
      return 'A happening needs a title.';
    case 'title-too-long':
      return `A title can be up to ${n(MAX_HAPPENING_TITLE)} characters.`;
    case 'text-too-long':
      return `A happening’s text can be up to ${n(MAX_HAPPENING_TEXT)} characters.`;
    case 'name-too-long':
      return `A name can be up to ${n(MAX_PLOT_NAME)} characters.`;
    case 'bad-colour':
      return 'That colour is not one of the storyline colours.';
    case 'last-column':
      return 'The only column cannot be removed while it holds happenings.';
    case 'no-storyline':
      return 'A happening must be on at least one storyline.';
    case 'same-happening':
      return 'A happening cannot be merged with itself.';
    case 'other-column':
      return 'Only happenings in the same column can be merged.';
    case 'bad-scene':
      return 'That scene cannot be linked.';
    default:
      return 'Could not save that change on this device. Try again.';
  }
}

/** What an edit that did not save says: the text is kept. */
export function notSavedText(p: PlotProblem | 'failed' | null): string {
  const why = p && p !== 'failed' ? ` ${problemText(p)}` : '';
  return `Not saved. Your text is still here.${why}${p === 'failed' || p === null ? ' Try again.' : ''}`;
}

export const COLOUR_NAMES: Record<StorylineColour, string> = {
  teal: 'Teal',
  amber: 'Amber',
  red: 'Red',
  blue: 'Blue',
  violet: 'Violet',
  green: 'Green',
  pink: 'Pink',
  grey: 'Grey',
};

/** “Mira”, “Mira and Tov”, “Mira, Tov and The debt”. */
export function namesList(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** The question before a column with happenings is removed, and where they go. */
export function columnRemovalNote(happenings: number, to: string): string {
  if (happenings === 0) return 'It has no happenings.';
  return `Its ${plural(happenings, 'happening')} ${happenings === 1 ? 'moves' : 'move'} to the column “${to}”.`;
}

/** What goes with a storyline that is removed, and what stays. */
export function storylineRemovalNote(goWith: number, stay: number): string {
  if (goWith === 0 && stay === 0) return 'It has no happenings.';
  const goes = goWith === 0 ? '' : goWith === 1 ? 'Its 1 happening goes with it.' : `Its ${n(goWith)} happenings go with it.`;
  const stays =
    stay === 0
      ? ''
      : stay === 1
        ? `${goWith === 0 ? 'Its' : 'Its other'} 1 happening is also on another storyline, so it stays there.`
        : `${goWith === 0 ? 'Its' : 'Its other'} ${n(stay)} happenings are also on other storylines, so they stay there.`;
  return [goes, stays].filter(Boolean).join(' ');
}
