// The words of History and the Trash (step 8, preflight section F): why a version was kept, when,
// and how much. Pure, so the screens and their tests share one source.
import type { KeepReason } from '../history/historyDb';
import { formatSize, plural } from './format';

/** What a History list is about: its intro and its footer name it. */
export type HistoryItemKind = 'scene' | 'note-page' | 'entry' | 'card';

const KIND_WORD: Record<HistoryItemKind, string> = { scene: 'scene', 'note-page': 'sketchpad', entry: 'entry', card: 'card' };

/** `Earlier versions of this scene, kept on this device only.` (and of this sketchpad, entry, card). */
export const historyIntro = (kind: HistoryItemKind): string => `Earlier versions of this ${KIND_WORD[kind]}, kept on this device only.`;

export const NO_VERSIONS =
  'No earlier versions yet. Inkcomplete keeps one when you start changing a scene, and every ten minutes while you write.';

/** `Clear this scene’s history` (note page, entry, card likewise). */
export const clearItemLabel = (kind: HistoryItemKind): string => `Clear this ${KIND_WORD[kind]}’s history`;

/** The row's reason (section F). `import` is kept for the book's list only, which has no screen. */
export const REASON_TEXT: Record<KeepReason, string> = {
  writing: 'While you were writing',
  pull: 'Before changes arrived from another device',
  'remote-delete': 'Before it was removed on another device',
  conflict: 'Before you settled a conflict',
  assistant: 'Before Claude’s change',
  restore: 'Before you restored an older version',
  replace: 'Before find and replace',
  picture: 'Before you replaced a picture',
  import: 'Before changes arrived from another device',
};

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

/**
 * `Today 14:32`, `Yesterday 09:10`, `3 March 2027 21:05` in the writer's time zone (preflight N8):
 * the clock as the device writes it, the date in UK order with English month names. Empty for a
 * date that cannot be read.
 */
export function formatWhen(iso: string, now: Date = new Date()): string {
  const d = new Date(iso);
  if (!iso || Number.isNaN(d.getTime())) return '';
  const clock = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (sameDay(d, now)) return `Today ${clock}`;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (sameDay(d, yesterday)) return `Yesterday ${clock}`;
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()} ${clock}`;
}

/** The same, inside a sentence: `the version from today 14:32`. */
export const whenInSentence = (when: string): string => when.replace(/^(Today|Yesterday) /, (w) => w.toLowerCase());

/** `12 versions · 340 kB on this device`. */
export const versionsLine = (versions: number, bytes: number): string => `${plural(versions, 'version')} · ${formatSize(bytes)} on this device`;

/** `1 item · 2 kB`, `4 items · 8.4 MB`. */
export const itemsLine = (items: number, bytes: number): string => `${plural(items, 'item')} · ${formatSize(bytes)}`;
