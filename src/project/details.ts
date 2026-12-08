// A novel's details (step 9, preflight F1, F14–F16, F36): what goes on the title page and into the
// e-book's own details. They live in project.json under `details`, written only once the writer
// fills one in; a screenplay has none (its author is the top-level `author`, see authorOf).
import type { Manifest } from './types';

/** The keys of `details` this version knows, in the order the form shows them. */
export const DETAIL_KEYS = ['subtitle', 'author', 'language', 'copyright', 'dedication', 'aboutAuthor', 'aboutHeading', 'publisher', 'isbn'] as const;
export type DetailKey = (typeof DETAIL_KEYS)[number];

/** A book's details as read: a key is there only when it holds text. */
export type BookDetails = { [K in DetailKey]?: string };

/** The details that may hold several lines; the others are one line. */
const MANY_LINES: ReadonlySet<DetailKey> = new Set<DetailKey>(['copyright', 'dedication', 'aboutAuthor']);

/** `details` when it is an object of its own keys, else undefined (absent, or a hand-edited value this version cannot read). */
export function detailsRecord(m: Pick<Manifest, 'details'>): Record<string, unknown> | undefined {
  const d = m.details;
  return typeof d === 'object' && d !== null && !Array.isArray(d) ? (d as Record<string, unknown>) : undefined;
}

/**
 * The book's details as used. The one place `Manifest.details` is read: a value that is not text,
 * is empty, or (for the language) is not a language code is ignored and left in the file, as is
 * any other key. The ISBN is given as typed; check it with isIsbn before using it as an identifier.
 */
export function detailsOf(m: Pick<Manifest, 'details'>): BookDetails {
  const d = detailsRecord(m);
  const out: BookDetails = {};
  if (!d) return out;
  for (const key of DETAIL_KEYS) {
    const value = Object.hasOwn(d, key) ? d[key] : undefined;
    if (typeof value !== 'string' || value.trim() === '') continue;
    if (key === 'language' && !isLanguageTag(value)) continue;
    out[key] = value;
  }
  return out;
}

/**
 * A detail as it is stored: trimmed; a one-line detail has any line break or tab turned into a
 * space, the others keep their line breaks (as \n). Empty means the key is not written.
 */
export function cleanDetail(key: DetailKey, value: string): string {
  return MANY_LINES.has(key) ? value.replace(/\r\n?/g, '\n').trim() : value.replace(/[\r\n\t]+/g, ' ').trim();
}

/** Whether `text` has the shape of a language code (preflight F15), such as en-GB, sv or pt-BR. */
export function isLanguageTag(text: string): boolean {
  return /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(text);
}

/** The languages the form offers by name, in its order (preflight section F). */
export const LANGUAGES: readonly { code: string; name: string }[] = [
  { code: 'en-GB', name: 'English (United Kingdom)' },
  { code: 'en-US', name: 'English (United States)' },
  { code: 'sv', name: 'Swedish' },
  { code: 'nb', name: 'Norwegian Bokmål' },
  { code: 'nn', name: 'Norwegian Nynorsk' },
  { code: 'da', name: 'Danish' },
  { code: 'fi', name: 'Finnish' },
  { code: 'de', name: 'German' },
  { code: 'fr', name: 'French' },
  { code: 'es', name: 'Spanish' },
  { code: 'it', name: 'Italian' },
  { code: 'pt', name: 'Portuguese' },
  { code: 'nl', name: 'Dutch' },
  { code: 'pl', name: 'Polish' },
];

/**
 * A language code as shown to the writer: the name of a code of the list; for a regional form of
 * one, its language with the code (`Portuguese (pt-BR)`); any other code as it is.
 */
export function languageName(code: string): string {
  const lower = code.toLowerCase();
  const exact = LANGUAGES.find((l) => l.code.toLowerCase() === lower);
  if (exact) return exact.name;
  const primary = lower.split('-')[0]!;
  const language = primary === 'en' ? 'English' : LANGUAGES.find((l) => l.code === primary)?.name;
  if (!language) return code;
  return lower === primary ? language : `${language} (${code})`;
}

/**
 * A valid ISBN without its hyphens and spaces (preflight F36): ten characters with the ISBN-10
 * check (the last may be X) or thirteen digits with the ISBN-13 check. Undefined for anything else.
 */
export function isbnDigits(text: string): string | undefined {
  const s = text.replace(/[-\s]/g, '').toUpperCase();
  if (/^[0-9]{9}[0-9X]$/.test(s)) {
    let sum = 0;
    for (let i = 0; i < 10; i++) sum += (10 - i) * (s[i] === 'X' ? 10 : Number(s[i]));
    return sum % 11 === 0 ? s : undefined;
  }
  if (/^[0-9]{13}$/.test(s)) {
    let sum = 0;
    for (let i = 0; i < 13; i++) sum += (i % 2 === 0 ? 1 : 3) * Number(s[i]);
    return sum % 10 === 0 ? s : undefined;
  }
  return undefined;
}

/** Whether `text` is an ISBN-10 or ISBN-13 with a right check digit, typed with or without hyphens. */
export function isIsbn(text: string): boolean {
  return isbnDigits(text) !== undefined;
}
