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
 * is empty, or (for the language) is not a well-formed language code is ignored and left in the file, as is
 * any other key. The ISBN is given as typed; check it with isIsbn before using it as an identifier.
 */
export function detailsOf(m: Pick<Manifest, 'details'>): BookDetails {
  const d = detailsRecord(m);
  const out: BookDetails = {};
  if (!d) return out;
  for (const key of DETAIL_KEYS) {
    const value = Object.hasOwn(d, key) ? d[key] : undefined;
    if (typeof value !== 'string' || value.trim() === '') continue;
    // A language in its usual case, however it was written by hand or by an earlier version.
    const read = key === 'language' ? bookLanguage(value) : value;
    if (read === null) continue;
    out[key] = read;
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

/**
 * A language tag in its canonical case (`en-GB`, `zh-Hant-TW`) when it is well-formed by BCP 47's
 * grammar (language, extended language, script, region, variants, extensions, private use), else
 * null. What goes into dc:language, xml:lang and the print document's lang must be well-formed
 * (EPUBCheck); buildBook applies it, so the e-book and print get the same language. Also for a
 * browser's own language, which may carry extensions (`en-US-u-ca-gregory`).
 */
export function languageTag(text: string): string | null {
  const tags = text.split('-');
  const out: string[] = [];
  let i = 0;
  const alpha = (s: string | undefined, min: number, max: number) => s !== undefined && s.length >= min && s.length <= max && /^[A-Za-z]+$/.test(s);
  const alnum = (s: string | undefined, min: number, max: number) => s !== undefined && s.length >= min && s.length <= max && /^[A-Za-z0-9]+$/.test(s);
  if (alpha(tags[0], 2, 3)) {
    out.push(tags[i++]!.toLowerCase());
    for (let n = 0; n < 3 && alpha(tags[i], 3, 3); n++) out.push(tags[i++]!.toLowerCase());
  } else if (alpha(tags[0], 4, 8)) out.push(tags[i++]!.toLowerCase());
  else return null;
  if (alpha(tags[i], 4, 4)) {
    const s = tags[i++]!;
    out.push(s[0]!.toUpperCase() + s.slice(1).toLowerCase());
  }
  if (alpha(tags[i], 2, 2) || (tags[i] !== undefined && /^\d{3}$/.test(tags[i]!))) out.push(tags[i++]!.toUpperCase());
  const variants = new Set<string>();
  while (alnum(tags[i], 5, 8) || (tags[i] !== undefined && /^\d[A-Za-z0-9]{3}$/.test(tags[i]!))) {
    const v = tags[i++]!.toLowerCase();
    if (variants.has(v)) return null;
    variants.add(v);
    out.push(v);
  }
  const singletons = new Set<string>();
  while (tags[i] !== undefined && /^[0-9A-WY-Za-wy-z]$/.test(tags[i]!)) {
    const s = tags[i++]!.toLowerCase();
    if (singletons.has(s) || !alnum(tags[i], 2, 8)) return null;
    singletons.add(s);
    out.push(s);
    while (alnum(tags[i], 2, 8)) out.push(tags[i++]!.toLowerCase());
  }
  if (tags[i] !== undefined && /^[xX]$/.test(tags[i]!)) {
    out.push(tags[i++]!.toLowerCase());
    if (!alnum(tags[i], 1, 8)) return null;
    while (alnum(tags[i], 1, 8)) out.push(tags[i++]!.toLowerCase());
  }
  return i === tags.length ? out.join('-') : null;
}

/**
 * A language code as the book keeps it (preflight F15; T1 review m4): well-formed, with a language
 * of two or three letters (so no word such as `English`), in its usual case (`en-GB`, `pt-BR`,
 * `zh-Hant-TW`) whatever case it was typed in. Null for anything else, such as `en-12`.
 */
export function bookLanguage(text: string): string | null {
  const tag = languageTag(text);
  return tag !== null && /^[a-z]{2,3}(-|$)/.test(tag) ? tag : null;
}

/** Whether `text` is a language code the book can keep, in any case: en-GB, sv, pt-BR. */
export function isLanguageTag(text: string): boolean {
  return bookLanguage(text) !== null;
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

/** A language's English name from the browser's own list (`ja` → Japanese), or undefined when it has none. */
function intlName(primary: string): string | undefined {
  try {
    const name = new Intl.DisplayNames(['en-GB'], { type: 'language', fallback: 'none' }).of(primary);
    return name && name.toLowerCase() !== primary ? name : undefined;
  } catch {
    return undefined; // not a code, or a browser without the list
  }
}

/**
 * A language code as shown to the writer: the name of a code of the list; for a regional form of
 * one, its language with the code (`Portuguese (pt-BR)`); for a language outside the list, its
 * English name from the browser's own list (`Japanese`, `Japanese (ja-JP)`; final review m12); a
 * code no list knows as it is.
 */
export function languageName(code: string): string {
  const lower = code.toLowerCase();
  const exact = LANGUAGES.find((l) => l.code.toLowerCase() === lower);
  if (exact) return exact.name;
  const primary = lower.split('-')[0]!;
  const language = primary === 'en' ? 'English' : (LANGUAGES.find((l) => l.code === primary)?.name ?? intlName(primary));
  if (!language) return code;
  return lower === primary ? language : `${language} (${code})`;
}

/**
 * A valid ISBN without its hyphens and spaces (preflight F36): ten characters with the ISBN-10
 * check (the last may be X) or thirteen digits that start 978 or 979 with the ISBN-13 check.
 * Undefined for anything else. The one rule for the form's warning and the e-book's identifier.
 */
export function isbnDigits(text: string): string | undefined {
  const s = text.replace(/[-\s]/g, '').toUpperCase();
  if (/^[0-9]{9}[0-9X]$/.test(s)) {
    let sum = 0;
    for (let i = 0; i < 10; i++) sum += (10 - i) * (s[i] === 'X' ? 10 : Number(s[i]));
    return sum % 11 === 0 ? s : undefined;
  }
  // Every ISBN-13 starts 978 or 979; other thirteen digits with a right check digit are a product's barcode.
  if (/^97[89][0-9]{10}$/.test(s)) {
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
