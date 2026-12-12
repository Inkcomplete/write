// The sentences of Wordict (step 10, preflight section F), in one place so the left column and the
// page say the same thing. Numbers as the rest of the app writes them (en-US grouping), with a
// typographic minus for a day that took out more than it put in (`−35 words today`).
import { formatDay, plural } from './format';
import { daysBetween, type Day } from '../goals/days';
import type { Pace, Summary } from '../goals/progress';

/** `1,234`, or `−35` with a real minus sign. */
export const num = (n: number): string => (n < 0 ? `−${(-n).toLocaleString('en-US')}` : n.toLocaleString('en-US'));

/** `1 word`, `1,234 words`, `−35 words`. */
export const words = (n: number): string => `${num(n)} ${n === 1 ? 'word' : 'words'}`;

/** The left column's line under `Wordict · progress` (no full stop): `<n> words today`, `<n> of <goal> words today`, `Goal met today`. */
export function todayLine(today: number, daily: number | undefined): string {
  if (daily === undefined) return `${words(today)} today`;
  return today >= daily ? 'Goal met today' : `${num(today)} of ${num(daily)} words today`;
}

/** The page's `Today` sentence: the same as the left column's, as a sentence. */
export const todaySentence = (today: number, daily: number | undefined): string => `${todayLine(today, daily)}.`;

export const streakSentence = (n: number): string => `Streak: ${plural(n, 'day')}.`;

/** `HH:MM`, 24-hour, in this device's time. */
export function clockTime(iso: string): string {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export const sessionSentence = (n: number, startIso: string): string => `This session: ${words(n)} since ${clockTime(startIso)}.`;

/** `This book`: the total against the target, or the total alone. */
export function bookSentence(total: number, target: number | undefined): string {
  return target === undefined ? `${words(total)}. No target set.` : `${num(total)} of ${num(target)} words · ${percent(total, target)}%`;
}

/** Rounded down; it may pass 100. */
export const percent = (total: number, target: number): number => Math.max(0, Math.floor((total / target) * 100));

export function deadlineSentence(deadline: Day, today: Day): string {
  const left = daysBetween(today, deadline);
  if (left === 0) return 'The deadline is today.';
  if (left < 0) return 'The deadline has passed.';
  return `Deadline: ${formatDay(deadline)} · ${plural(left, 'day')} left.`;
}

/** The pace line, or nothing (no deadline, or the deadline has passed). */
export function paceSentence(p: Pace): string | null {
  if (p.kind === 'on') return `To finish on time, write about ${num(p.perDay)} words a day.`;
  if (p.kind === 'reached') return 'You have reached your target.';
  return null;
}

/** The sentence over the chart: over the days since counting began when that is fewer than the range (F19). */
export function summarySentence(s: Summary, range: number, daily: number | undefined): string {
  const main = s.sinceStart
    ? `${words(s.sum)} in the ${plural(s.known, 'day')} since counting began, about ${num(s.average)} a day.`
    : `${words(s.sum)} in the last ${range} days, about ${num(s.average)} a day.`;
  return daily === undefined ? main : `${main} ${num(s.metDays)} of those days reached today’s daily goal.`;
}

export const NOTHING_COUNTED = 'Nothing counted yet. Words you write from now on are counted here.';

export const blockedSentence = (device: string | null): string =>
  `The word count from this device could not be read, so new words are not being counted. The file is stats/${device ?? '<id>'}.json in the book’s folder.`;

/** `What these numbers are`, in order; the day counting began only when there is one. */
export function aboutSentences(first: Day | null): string[] {
  return [
    'Words are counted as you type in a scene on this device: words added, and words taken out.',
    'Each device keeps its own count in the book’s “stats” folder, and this page adds them together. A device that has not synced yet is missing from the sums.',
    'Pasted text counts as written. The app cannot tell where words came from.',
    'Not counted: sketchpads, Sideworld, imports, changes that arrive from another device, a version restored from History, find and replace, and anything Claude wrote.',
    'Days follow the clock of the device you typed on.',
    ...(first ? [`Counting began on ${formatDay(first)}. Earlier days are unknown, not zero.`] : []),
    'The counts are in the book’s files, and in your own storage if the book is kept there. They are never sent to Claude or to anyone else.',
  ];
}
