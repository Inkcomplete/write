import { ROWS_PER_PAGE } from '../screenplay/layout';

/** "1 word", "1,203 words". */
export const formatWords = (n: number): string => `${n.toLocaleString('en-US')} ${n === 1 ? 'word' : 'words'}`;

/** “1 scene”, “2 scenes”: the one place a count gets its plural. */
export const plural = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

/** A screenplay's length: “1 page”, “12 pages”. */
export const formatPages = (n: number): string => plural(n, 'page');

/** A screenplay scene's or group's length from its laid-out rows: “under 1 page”, else rows ÷ 55 to the nearest page. */
export const formatScenePages = (rows: number): string => (rows < ROWS_PER_PAGE ? 'under 1 page' : formatPages(Math.round(rows / ROWS_PER_PAGE)));

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** A note's date in the writer's time zone: “6 Dec 2026” (preflight F32), with fixed English month names whatever the browser; nothing for a date that cannot be read. */
export function formatNoteDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

/** `340 kB`, `8.4 MB`: decimal units, as the storage counts them. */
export function formatSize(bytes: number): string {
  if (bytes === 0) return '0 kB';
  if (bytes < 1_000_000) return `${Math.max(1, Math.round(bytes / 1000))} kB`;
  return `${(bytes / 1_000_000).toFixed(1)} MB`;
}
