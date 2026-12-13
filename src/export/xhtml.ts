// The book model as XHTML (step 9, preflight F17): the body markup the e-book (one file per page
// and chapter) and the print document (all of them in one document) both use, so the two show the
// same chapters and pages (constraint 9). String building with one escaping function, xmlEscape
// from docx.ts (no DOM serialisation, so the output is the same in every browser):
// - every text and attribute value is escaped; characters XML cannot carry are removed; no named
//   entity but the five of XML (a non-breaking space is written as the character);
// - void elements are closed (`<br/>`, `<hr/>`, `<img/>`), so every output is well-formed XML;
// - italic is `<i>`, bold `<b>`, strike-through `<s>`, underline `<u>` (the writer's marks are
//   typographic, as in Word; `<s>` and `<u>` inside `<i>` and `<b>`); a line end inside
//   a run is `<br/>`, a tab stays a tab: the stylesheets set `white-space: pre-wrap` on paragraphs
//   so every space the writer typed is kept;
// - list items (paragraph blocks with `list`) are nested `<ul>` / `<ol>` with one `<li>` per item, a
//   sub-list inside its parent item, by `level` and `list` (plan 2026-12-12-text-formatting, Task 5):
//   two lists that meet stay two, each numbered from 1; no white space inside a list, as the item text
//   keeps its spaces (`white-space: pre-wrap` on `li`);
// - a scene break is `<hr class="scene-break"/>` in print (the element's own role; the stars are
//   styling, or nothing with Plain scene breaks). In the e-book it is real text with the same role,
//   `<p class="scene-break" role="separator">* * *</p>`: a reader that ignores the stylesheet (or
//   generated content) still shows the break, and a screen reader meets a separator, not three stars;
// - one heading at `headingBase` per chapter (its title); deeper headings and scene titles follow
//   one level at a time, never skipping a level downward; one that shows nothing is left out; a chapter without a title has no heading
//   and its section is labelled with its contents label;
// - pictures are `<figure><img/><figcaption/></figure>`, with the line's description as `alt`
//   (empty, with role presentation, for decoration) and no figcaption without a caption; a picture
//   whose bytes are not here is left out whole;
// - `epub:type` (and the ARIA `doc-` role where one exists) only when asked: the e-book.
import { xmlEscape } from './docx';
import { shows, type BookPage, type Chapter, type ContentsEntry } from './book';
import type { Block, Inline } from './manuscript';
import type { PictureExt } from '../project/paths';

export interface RenderContext {
  /**
   * Where a picture's bytes are (`images/<id>.<ext>` in the e-book, a `blob:` URL in print) and its
   * size in pixels when known; null when they are not on this device: the picture is left out whole.
   */
  picture(id: string, ext: PictureExt): { href: string; width?: number; height?: number } | null;
  /** The level of a chapter's or page's own heading (1 in the e-book; print may nest). */
  headingBase: 1 | 2;
  /** `epub:type` and ARIA roles on sections (the e-book); wrapDocument must then be given `epubTypes` too. */
  epubTypes: boolean;
  /** The scene break as text in the page (the e-book), not an empty rule the stylesheet draws on (print). */
  sceneBreakText?: boolean;
}

const esc = xmlEscape;

/** Plain text: escaped, line ends as `<br/>` (a carriage return is removed, as in Word: xmlSafe). */
function lines(text: string): string {
  return text.split('\n').map(esc).join('<br/>');
}

function run(r: Inline): string {
  let html = lines(r.text);
  if (!html) return '';
  if (r.underline) html = `<u>${html}</u>`;
  if (r.strike) html = `<s>${html}</s>`;
  if (r.italic) html = `<i>${html}</i>`;
  if (r.bold) html = `<b>${html}</b>`;
  return html;
}

/** `epub:type` and its role: only in the e-book, and the role only where ARIA has one. */
function types(ctx: Pick<RenderContext, 'epubTypes'>, epubType: string, role?: string): string {
  if (!ctx.epubTypes) return '';
  return ` epub:type="${epubType}"${role ? ` role="${role}"` : ''}`;
}

/** Whether a picture line is decoration only (F13): no description, or one of spaces. The one rule for the page, the package and the checklist. */
export function isDecoration(b: Pick<Extract<Block, { kind: 'picture' }>, 'description'>): boolean {
  return b.description.trim() === '';
}

function picture(b: Extract<Block, { kind: 'picture' }>, ctx: RenderContext): string {
  const where = ctx.picture(b.id, b.ext);
  if (!where) return '';
  const alt = isDecoration(b) ? 'alt="" role="presentation"' : `alt="${esc(b.description)}"`;
  const size = where.width !== undefined && where.height !== undefined ? ` width="${where.width}" height="${where.height}"` : '';
  const caption = b.caption ? `<figcaption>${lines(b.caption)}</figcaption>` : '';
  return `<figure><img src="${esc(where.href)}" ${alt}${size}/>${caption}</figure>\n`;
}

type Para = Extract<Block, { kind: 'para' }>;

/**
 * Writes list items as nested lists. `item` opens the lists it needs (one level at most deeper than
 * the open ones, so an item deeper than that is put one level in and nothing is lost) and closes
 * the deeper ones; `close` ends every open list. A new list starts where the kind or the list
 * changes at a level. The keys are per scene: `list` numbers the lists of one scene.
 */
function listWriter() {
  const open: { key: string; tag: 'ol' | 'ul' }[] = [];
  const closeTo = (depth: number) => {
    let html = '';
    while (open.length > depth) html += `</li></${open.pop()!.tag}>`;
    return html;
  };
  return {
    item(b: Para): string {
      const info = b.list!;
      const level = Math.min(info.level, open.length);
      const key = `${b.scene ?? ''}\u0000${info.list}`;
      const tag = info.ordered ? 'ol' : 'ul';
      let html = closeTo(level + 1);
      const at = open[level];
      if (at && at.key === key) html += '</li><li>';
      else {
        if (at) html += closeTo(level) + (level === 0 ? '\n' : '');
        open.push({ key, tag });
        html += `<${tag}><li>`;
      }
      return html + b.runs.map(run).join('');
    },
    close: () => (open.length ? `${closeTo(0)}\n` : ''),
  };
}

/** A chapter as a section: its title as the heading at headingBase, then its blocks. */
export function renderChapter(chapter: Chapter, ctx: RenderContext): string {
  const base = ctx.headingBase;
  const titled = chapter.title !== null && chapter.title.trim() !== '';
  const label = titled ? '' : ` aria-label="${esc(chapter.label)}"`;
  const role = chapter.kind === 'part' ? types(ctx, 'part', 'doc-part') : types(ctx, 'chapter', 'doc-chapter');
  let html = `<section id="${esc(chapter.id)}" class="${chapter.kind}"${role}${label}>\n`;
  if (titled) html += `<h${base}>${lines(chapter.title!)}</h${base}>\n`;
  /** The last heading level in this section (the title's, or the one it would have). */
  let last: number = base;
  const lists = listWriter();
  for (const b of chapter.blocks) {
    if (b.kind === 'para' && b.list) {
      html += lists.item(b);
      continue;
    }
    html += lists.close();
    switch (b.kind) {
      case 'heading':
      case 'sceneTitle': {
        // Nothing to show (only invisible characters, or ones XML cannot carry): no empty heading (T3 review m8).
        if (!shows(b.text)) break;
        const wanted = base + Math.max(1, b.depth - chapter.depth);
        const level = Math.min(wanted, last + 1, 6);
        last = level;
        html += `<h${level}>${lines(b.text)}</h${level}>\n`;
        break;
      }
      case 'para':
        html += `<p${b.first ? ' class="first"' : ''}>${b.runs.map(run).join('')}</p>\n`;
        break;
      case 'break':
        html += ctx.sceneBreakText ? '<p class="scene-break" role="separator">* * *</p>\n' : '<hr class="scene-break"/>\n';
        break;
      case 'picture':
        html += picture(b, ctx);
        break;
      case 'title':
        break; // never in a chapter (the title page stands in)
    }
  }
  return `${html}${lists.close()}</section>\n`;
}

/** A front or back page as a section; every text as typed, line ends kept. */
export function renderPage(page: BookPage, ctx: Pick<RenderContext, 'headingBase' | 'epubTypes'>): string {
  const h = ctx.headingBase;
  const p = (text: string, cls?: string) => `<p${cls ? ` class="${cls}"` : ''}>${lines(text)}</p>\n`;
  switch (page.role) {
    case 'title': {
      let html = `<section id="${page.id}" class="titlepage"${types(ctx, 'titlepage')}>\n<h${h} class="title">${lines(page.title)}</h${h}>\n`;
      if (page.subtitle) html += p(page.subtitle, 'subtitle');
      if (page.author) html += p(page.author, 'author');
      if (page.publisher) html += p(page.publisher, 'publisher');
      return `${html}</section>\n`;
    }
    case 'copyright':
      return `<section id="${page.id}" class="copyright"${types(ctx, 'copyright-page')}>\n${page.notice ? p(page.notice) : ''}${page.isbn ? p(page.isbn) : ''}</section>\n`;
    case 'dedication':
      return `<section id="${page.id}" class="dedication"${types(ctx, 'dedication', 'doc-dedication')}>\n${p(page.text)}</section>\n`;
    case 'about':
      return `<section id="${page.id}" class="about" aria-labelledby="${page.id}-heading">\n<h${h} id="${page.id}-heading">${lines(page.heading)}</h${h}>\n${page.paragraphs.map((t) => p(t)).join('')}</section>\n`;
  }
}

/**
 * The contents: a nav holding the heading and one list, nested one level for chapters inside a
 * part, every entry a link with text (contentsOf gives the entries; `href` where each one is).
 */
/** The contents page. Without `href` the entries are plain text (print: a srcdoc frame cannot link inside itself, T4 review I2). */
export function renderContents(heading: string, entries: readonly ContentsEntry[], ctx: { href?(id: string): string; headingBase: 1 | 2; epubTypes: boolean }): string {
  const entry = (e: ContentsEntry) => (ctx.href ? `<a href="${esc(ctx.href(e.id))}">${esc(e.label)}</a>` : `<span>${esc(e.label)}</span>`);
  const list = (items: readonly ContentsEntry[]): string =>
    `<ol>\n${items.map((e) => `<li>${entry(e)}${e.children.length ? `\n${list(e.children)}` : ''}</li>\n`).join('')}</ol>\n`;
  const h = ctx.headingBase;
  return `<nav id="toc" class="contents"${types(ctx, 'toc', 'doc-toc')} aria-labelledby="toc-heading">\n<h${h} id="toc-heading">${esc(heading)}</h${h}>\n${list(entries)}</nav>\n`;
}

/** A whole XHTML document around body markup: the XHTML namespace, `lang` and `xml:lang`, a title. */
export function wrapDocument(title: string, lang: string, bodyHtml: string, opts: { cssHref?: string; epubTypes?: boolean }): string {
  const epub = opts.epubTypes ? ' xmlns:epub="http://www.idpf.org/2007/ops"' : '';
  const css = opts.cssHref !== undefined ? `<link rel="stylesheet" type="text/css" href="${esc(opts.cssHref)}"/>\n` : '';
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE html>\n' +
    `<html xmlns="http://www.w3.org/1999/xhtml"${epub} lang="${esc(lang)}" xml:lang="${esc(lang)}">\n` +
    `<head>\n<title>${esc(title)}</title>\n${css}</head>\n<body>\n${bodyHtml}</body>\n</html>\n`
  );
}
