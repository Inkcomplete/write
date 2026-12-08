// The one model of a finished book (step 9, preflight F3, F4, F16, F18): what the e-book (epub.ts)
// and the printed book (print.ts) are both made from, so that their chapters and front and back
// pages are the same (constraint 9). Neither renderer walks the binder; this file does not either:
// it takes buildManuscript's blocks (marked withIds) and cuts them at chapter starts, looking up
// only where each block's scene or folder sits in the binder.
//
// A chapter (a file in the e-book, a new page in print, an entry in the contents) starts at (F4):
// 1. every heading of depth 1;
// 2. a heading of depth 2 whose folder is an act, a part or a chapter (sections do not);
// 3. the first block, and the first block after a chapter's folder ends, when it is not one of
//    the above: a run of top-level scenes, the text of a top-level folder that prints no heading,
//    or a part's text after its last chapter;
// 4. only in a book with no folders at all and with scene titles on: every scene title.
// Ids: `ch-<folder id>`; for a run of scenes `ch-<id of its first scene>` (made a valid, unique XML
// id when the binder's id is not an app id).
//
// Front and back pages are plain text from the book's details (detailsOf), never Markdown (F18).
// No clock and no random value here: the same book gives the same model.
//
// Novels only: buildManuscript refuses a screenplay, and so does this (F35).
import { buildManuscript, findFolder, LEVEL_WORD, NotANovelError, type Block, type ManuscriptInput } from './manuscript';
import { detailsOf } from '../project/details';
import { xmlSafe } from './docx';
import type { BinderNode, FolderLevel } from '../project/types';
import type { PictureExt } from '../project/paths';

export interface Chapter {
  /** `ch-<folder id>`, or `ch-<first scene id>` for a run of scenes: a valid XML id. */
  id: string;
  /** The heading's text; null when the chapter has none (a run of scenes). */
  title: string | null;
  /** For the contents: the title, else the first words (within 40 characters, with …), else the book's title. Never empty. */
  label: string;
  /** 2 for a chapter inside a part (listed under it in the contents). */
  depth: 1 | 2;
  /** `part` for a depth-1 folder whose level is act or part (epub:type part). */
  kind: 'chapter' | 'part';
  /** The chapter's blocks after its title: paragraphs, pictures, breaks, deeper headings, scene titles. */
  blocks: Block[];
}

/** A front or back page; every text is as typed (line ends as \n), never Markdown. */
export type BookPage =
  | { role: 'title'; id: 'front-title'; title: string; subtitle?: string; author?: string; publisher?: string }
  /** `isbn` is the whole line, `ISBN <as typed>`. At least one of the two is there. */
  | { role: 'copyright'; id: 'front-copyright'; notice?: string; isbn?: string }
  | { role: 'dedication'; id: 'front-dedication'; text: string }
  /** The writer's text split at blank lines; a paragraph may hold single line ends. */
  | { role: 'about'; id: 'back-about'; heading: string; paragraphs: string[] };

export interface BookParts {
  /** The book's title (the manifest's). */
  title: string;
  /** The book's language when chosen, else the export's fallback (F15). */
  language: string;
  /** Whether `language` is the book's own (the screens say which language was used when not). */
  languageChosen: boolean;
  /** The heading of the contents page, in the book's language (F16). */
  contentsHeading: string;
  /** Title page, copyright page (when set), dedication (when set). The contents page follows them; the renderer places it. */
  front: BookPage[];
  chapters: Chapter[];
  /** The author's page, when set. */
  back: BookPage[];
  /** The pictures the chapters use, each once, in order of first use. The cover is not here (the caller's choice). */
  pictures: { id: string; ext: PictureExt }[];
}

export interface BookOptions {
  sceneTitles: boolean;
  /** One part of the book (a folder id), as for Word (F34); the same front and back pages. */
  chapterId?: string;
  /** The language to use when the book has none: the browser's (`navigator.language`); `en` when not a language code. */
  fallbackLanguage: string;
}

/** An entry of the contents, nested one level for chapters inside a part. */
export interface ContentsEntry {
  id: string;
  label: string;
  children: ContentsEntry[];
}

const CONTENTS: Record<string, string> = {
  en: 'Contents',
  sv: 'Innehåll',
  nb: 'Innhold',
  nn: 'Innhald',
  da: 'Indhold',
  fi: 'Sisällys',
  de: 'Inhalt',
  fr: 'Table des matières',
  es: 'Índice',
  it: 'Indice',
  pt: 'Índice',
  nl: 'Inhoud',
  pl: 'Spis treści',
};

/** The contents page's heading for a language code, by its first subtag (F16); `Contents` for any language not in the table. */
export function contentsHeading(language: string): string {
  const primary = language.split('-')[0]!.toLowerCase();
  return Object.hasOwn(CONTENTS, primary) ? CONTENTS[primary]! : 'Contents';
}

/** The contents: depth-2 chapters under the depth-1 chapter before them (at the top when none is). */
export function contentsOf(book: Pick<BookParts, 'chapters'>): ContentsEntry[] {
  const out: ContentsEntry[] = [];
  for (const c of book.chapters) {
    const entry: ContentsEntry = { id: c.id, label: c.label, children: [] };
    const parent = c.depth === 2 ? out[out.length - 1] : undefined;
    (parent ? parent.children : out).push(entry);
  }
  return out;
}

const LABEL_MAX = 40;


/** Whether text shows anything in XML: more than characters XML cannot carry, format characters and spaces. */
export function shows(text: string): boolean {
  return xmlSafe(text).replace(/\p{Cf}/gu, '').trim() !== '';
}

/** Text cut at a word end within 40 characters, with … when cut; a single long word is cut at 40. */
function firstWords(text: string): string {
  const words = text.replace(/\s+/g, ' ').trim();
  const chars = [...words];
  if (chars.length <= LABEL_MAX) return words;
  const head = chars.slice(0, LABEL_MAX + 1).join('');
  const end = head.lastIndexOf(' ');
  const cut = end > 0 ? head.slice(0, end) : chars.slice(0, LABEL_MAX).join('');
  return `${cut.trimEnd()}…`;
}

/** The first words a chapter shows: its first scene title or paragraph with text. */
function labelFromBlocks(blocks: readonly Block[]): string {
  for (const b of blocks) {
    const text = b.kind === 'para' ? b.runs.map((r) => r.text).join('') : b.kind === 'sceneTitle' || b.kind === 'heading' ? b.text : '';
    if (shows(text)) return firstWords(text);
  }
  return '';
}

const STARTS_AT_DEPTH_2: ReadonlySet<FolderLevel> = new Set<FolderLevel>(['act', 'part', 'chapter']);


interface Place {
  /** The chapter-starting folder a node is in (itself for one), or '' for a top-level scene. */
  owner: string;
  /** The owner's depth (0 for ''). */
  ownerDepth: number;
  /** The top-level folder a node is in (itself for one), or '' for a top-level scene. */
  top: string;
}

/**
 * Where each scene and folder sits: the nearest folder that starts a chapter (any depth-1 folder;
 * a depth-2 act, part or chapter). Walked over the same nodes, at the same depths, as buildManuscript.
 */
function placesOf(roots: readonly BinderNode[]): Map<string, Place> {
  const places = new Map<string, Place>();
  const walk = (nodes: readonly BinderNode[], depth: number, place: Place) => {
    for (const n of nodes) {
      if (n.type === 'scene') {
        places.set(n.id, place);
        continue;
      }
      const starts = depth === 1 || (depth === 2 && n.level !== undefined && STARTS_AT_DEPTH_2.has(n.level));
      const own = starts ? { owner: n.id, ownerDepth: depth, top: depth === 1 ? n.id : place.top } : place;
      places.set(n.id, own);
      walk(n.children, depth + 1, own);
    }
  };
  walk(roots, 1, { owner: '', ownerDepth: 0, top: '' });
  return places;
}

/** The binder id a block comes from (its scene, or its folder for a heading); none for a break. */
function nodeOf(b: Block): string | undefined {
  switch (b.kind) {
    case 'heading':
      return b.id;
    case 'sceneTitle':
    case 'para':
    case 'picture':
      return b.scene;
    default:
      return undefined;
  }
}

/**
 * Text as part of an XML id and a file name: letters a–z and digits are kept (an app's own ids);
 * every other character, a capital letter too, becomes `_<hex code>_`, so two different texts
 * never give the same part, not even to a reader that ignores case in file names (T3 review m3),
 * and none holds `-` (left free for the numbers that tell repeated ids apart).
 */
function xmlIdPart(text: string): string {
  return text.replace(/[^a-z0-9]/gu, (c) => `_${c.codePointAt(0)!.toString(16)}_`);
}

function chaptersOf(blocks: readonly Block[], roots: readonly BinderNode[], opts: BookOptions, bookTitle: string): Chapter[] {
  const places = placesOf(roots);
  const folderless = !roots.some((n) => n.type === 'folder');
  const chapters: Chapter[] = [];
  let current: Chapter | null = null;
  let currentOwner: string | null = null;
  const seenOwners = new Set<string>();
  /** The folder level of a chapter that starts at a folder's heading. */
  const levels = new Map<Chapter, FolderLevel>();

  /** The top-level folder whose own chapter (its heading, or its first scenes) is the last depth-1 chapter; null when that one is no folder's own. */
  let openTop: string | null = null;
  let currentTop = '';
  const start = (c: Omit<Chapter, 'label' | 'blocks'>, owner: string, top: string): Chapter => {
    // A chapter inside a top-level folder that started no chapter of its own (it prints no heading)
    // has no chapter to be listed under: it stands at the top of the contents (T2 review M2).
    const depth: 1 | 2 = c.depth === 2 && openTop !== top ? 1 : c.depth;
    if (depth === 1) openTop = owner !== '' && owner === top ? top : null;
    const chapter: Chapter = { ...c, depth, label: '', blocks: [] };
    chapters.push(chapter);
    currentOwner = owner;
    currentTop = top;
    seenOwners.add(owner);
    return chapter;
  };

  /** A break waits for the block after it: it goes into that block's chapter, and never opens one. */
  let pendingBreak: Block | null = null;
  for (const b of blocks) {
    if (b.kind === 'break') {
      pendingBreak = b;
      continue;
    }
    const breakBefore = pendingBreak;
    pendingBreak = null;
    if (b.kind === 'title') continue; // never asked for (titleBlock: false); the title page stands in
    if (b.kind === 'heading' && b.id !== undefined) {
      const place = places.get(b.id);
      if (place?.owner === b.id) {
        // Rules 1 and 2: a folder that starts a chapter.
        const kind = b.depth === 1 && (b.level === 'act' || b.level === 'part') ? 'part' : 'chapter';
        current = start({ id: `ch-${b.id}`, title: b.text, depth: b.depth === 1 ? 1 : 2, kind }, b.id, place.top);
        if (b.level) levels.set(current, b.level);
        continue;
      }
    }
    if (folderless && opts.sceneTitles && b.kind === 'sceneTitle' && b.scene !== undefined) {
      // Rule 4: a book without folders, scene titles on.
      current = start({ id: `ch-${b.scene}`, title: b.text, depth: 1, kind: 'chapter' }, '', '');
      continue;
    }
    const node = nodeOf(b);
    const place = node === undefined ? undefined : places.get(node);
    const owner: string = place?.owner ?? currentOwner ?? '';
    if (current === null || owner !== currentOwner) {
      // Rule 3: a run that belongs to no chapter started yet.
      const firstOfFolder = owner !== '' && !seenOwners.has(owner);
      const ownerDepth = place?.ownerDepth ?? 0;
      const depth: 1 | 2 = owner === '' || (firstOfFolder && ownerDepth === 1) ? 1 : 2;
      current = start({ id: `ch-${firstOfFolder ? owner : node}`, title: null, depth, kind: 'chapter' }, owner, place?.top ?? currentTop);
    } else if (breakBefore) current.blocks.push(breakBefore);
    current.blocks.push(b);
  }
  // A title with nothing to show (only characters XML cannot carry, or invisible ones) would give an
  // empty heading and contents entry (review M1): it becomes the level word and the chapter's number.
  chapters.forEach((c, i) => {
    if (c.title !== null && !shows(c.title)) c.title = `${LEVEL_WORD[levels.get(c) ?? 'chapter']} ${i + 1}`;
  });
  for (const c of chapters) c.label = c.title !== null && shows(c.title) ? c.title : labelFromBlocks(c.blocks) || bookTitle;
  // Ids from the binder are an app's twelve letters and digits, but a hand-edited book may hold any
  // text, or one id twice (review M5): make each a valid XML id (an NCName), unique, the same in
  // every build.
  const used = new Set<string>();
  for (const c of chapters) {
    const safe = `ch-${xmlIdPart(c.id.slice('ch-'.length))}`;
    let id = safe;
    for (let n = 2; used.has(id); n++) id = `${safe}-${n}`;
    used.add(id);
    c.id = id;
  }
  return chapters;
}

/** The pages before and after the chapters, from the book's details (F18). */
function pagesOf(input: ManuscriptInput): { front: BookPage[]; back: BookPage[] } {
  const d = detailsOf(input.manifest);
  const title: BookPage = { role: 'title', id: 'front-title', title: input.manifest.title };
  if (d.subtitle) title.subtitle = d.subtitle;
  if (d.author) title.author = d.author;
  if (d.publisher) title.publisher = d.publisher;
  const front: BookPage[] = [title];
  if (d.copyright || d.isbn) {
    const page: BookPage = { role: 'copyright', id: 'front-copyright' };
    if (d.copyright) page.notice = d.copyright.trim();
    if (d.isbn) page.isbn = `ISBN ${d.isbn.trim()}`;
    front.push(page);
  }
  if (d.dedication) front.push({ role: 'dedication', id: 'front-dedication', text: d.dedication.trim() });
  const back: BookPage[] = [];
  if (d.aboutAuthor) {
    const paragraphs = d.aboutAuthor
      .replace(/\r\n?/g, '\n')
      .split(/\n[ \t]*\n/)
      .map((p) => p.trim())
      .filter((p) => p !== '');
    back.push({ role: 'about', id: 'back-about', heading: d.aboutHeading?.trim() || 'About the author', paragraphs });
  }
  return { front, back };
}

/**
 * A language tag in its canonical case (`en-GB`, `zh-Hant-TW`) when it is well-formed by BCP 47's
 * grammar (language, extended language, script, region, variants, extensions, private use), else
 * null. What goes into dc:language, xml:lang and the print document's lang must be well-formed
 * (EPUBCheck); buildBook applies it, so the e-book and print get the same language.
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
 * The book as the e-book and the print view render it. Throws NotANovelError for a screenplay, and
 * buildManuscript's error for a chapterId that is not in the book.
 */
export function buildBook(input: ManuscriptInput, opts: BookOptions): BookParts {
  if (input.manifest.kind !== 'novel') throw new NotANovelError();
  // A title with nothing to show would give an empty title page heading and document titles (M1).
  if (!shows(input.manifest.title)) input = { ...input, manifest: { ...input.manifest, title: 'Untitled' } };
  const blocks = buildManuscript(input, { sceneTitles: opts.sceneTitles, titleBlock: false, withIds: true, ...(opts.chapterId !== undefined ? { chapterId: opts.chapterId } : {}) });
  let roots: readonly BinderNode[] = input.manifest.binder;
  if (opts.chapterId !== undefined) {
    const folder = findFolder(roots, opts.chapterId);
    roots = folder ? [folder] : [];
  }
  const chapters = chaptersOf(blocks, roots, opts, input.manifest.title);

  const pictures: BookParts['pictures'] = [];
  const seen = new Set<string>();
  for (const b of blocks) {
    if (b.kind !== 'picture' || seen.has(`${b.id}.${b.ext}`)) continue;
    seen.add(`${b.id}.${b.ext}`);
    pictures.push({ id: b.id, ext: b.ext });
  }

  // The book's own language when it is a well-formed tag (one that only has the shape, such as
  // en-12, gives way as if none were chosen), else the fallback's, else en (F15; T3 review m6).
  const own = languageTag(detailsOf(input.manifest).language ?? '');
  const language = own ?? languageTag(opts.fallbackLanguage) ?? 'en';
  return {
    title: input.manifest.title,
    language,
    languageChosen: own !== null,
    contentsHeading: contentsHeading(language),
    ...pagesOf(input),
    chapters,
    pictures,
  };
}
