// Rule the World's Import a document (Task 8; spec "Import a document"): readers that keep what the
// manuscript readers flatten. Every heading level comes back with its level; a list item is a
// paragraph of its own, written `- item` or `1. item` (nested ones with their indent dropped);
// struck-through text is `~~…~~`; a table's lines (Markdown) or cells (Word) are paragraphs; a
// break makes nothing. Plan D9: the card editor shows these as typed text. The manuscript readers
// (importMarkdown.ts, importDocx.ts) are not changed by this file; it shares their internals.
import mammoth from 'mammoth/mammoth.browser';
import { docToMd, escapeInline } from '../editor/markdown';
import { STYLE_MAP, countDropped, removeFootnotes, type Dropped } from './importDocx';

export type RichBlock = { kind: 'h'; level: 1 | 2 | 3 | 4 | 5 | 6; text: string } | { kind: 'p'; text: string };

const BREAK = /^(\*\*\*|\* \* \*|---|___|#)$/;
const HEADING = /^(#{1,6})[ \t]+(.*)$/;
const BULLET = /^[-*+][ \t]+(.*)$/;
const NUMBERED = /^(\d{1,9})[.)][ \t]+(.*)$/;
const TABLE_LINE = /^\|.*\|$/;
/** The line under a Markdown table's head: `| --- | :---: |`. */
const TABLE_RULE = /^\|(\s*:?-+:?\s*\|)+$/;

/** A code fence: three or more backticks or tildes, and what follows them (a language name, a title). */
const FENCE = /^(`{3,}|~{3,})(.*)$/;

const level = (n: number) => n as 1 | 2 | 3 | 4 | 5 | 6;

/** Reads Markdown into rich blocks. Paragraph text is passed through as inline Markdown, as markdownToBlocks passes it. */
export function markdownToRichBlocks(md: string): RichBlock[] {
  const blocks: RichBlock[] = [];
  let lines: string[] = [];
  let fence: string | null = null;
  const endParagraph = () => {
    if (lines.length) blocks.push({ kind: 'p', text: lines.join(' ') });
    lines = [];
  };
  for (const raw of md.replace(/^﻿/, '').replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trim();
    // A fenced code block: its fences are left out (the text after an opening one is a paragraph
    // of its own), and each of its lines is a paragraph of text exactly as typed: escaped, so no
    // # makes a heading and no * or _ makes italic or bold.
    const fenced = FENCE.exec(line);
    const fenceMark = fenced?.[1];
    const closing = fence !== null && fenceMark !== undefined && fenceMark[0] === fence[0] && fenceMark.length >= fence.length && fenced![2]!.trim() === '';
    if (closing || (fence === null && fenceMark !== undefined)) {
      endParagraph();
      if (fence === null && fenced![2]!.trim() !== '') blocks.push({ kind: 'p', text: escapeInline(fenced![2]!.trim()) });
      fence = fence === null ? fenceMark! : null;
      continue;
    }
    if (fence !== null) {
      endParagraph();
      if (line !== '') blocks.push({ kind: 'p', text: escapeInline(line) });
      continue;
    }
    const heading = HEADING.exec(line);
    const bullet = BREAK.test(line) ? null : BULLET.exec(line);
    const numbered = NUMBERED.exec(line);
    if (line === '' || BREAK.test(line)) endParagraph();
    else if (heading) {
      endParagraph();
      blocks.push({ kind: 'h', level: level(heading[1]!.length), text: heading[2]!.trim() });
    } else if (bullet || numbered) {
      // An item starts a paragraph of its own; a line under it with no blank line between goes on it.
      endParagraph();
      lines.push(bullet ? `- ${bullet[1]!.trim()}` : `${numbered![1]}. ${numbered![2]!.trim()}`);
    } else if (TABLE_LINE.test(line)) {
      endParagraph();
      if (!TABLE_RULE.test(line)) blocks.push({ kind: 'p', text: line });
    } else lines.push(line);
  }
  endParagraph();
  return blocks;
}

/** Reads a plain-text file as textToBlocks does: with no blank lines at all, one paragraph per line; otherwise as Markdown. */
export function textToRichBlocks(text: string): RichBlock[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const hasBlankLine = lines.some((l, i) => l.trim() === '' && i > 0 && i < lines.length - 1);
  return markdownToRichBlocks(hasBlankLine ? text : lines.join('\n\n'));
}

type Mark = { type: 'bold' | 'italic' };
type TextNode = { type: 'text'; text: string; marks?: Mark[] };

/** Inline HTML to editor text nodes, as importDocx reads it, with struck-through text between `~~` (never escaped by the serialiser). */
function inlineNodes(node: Node, bold = false, italic = false): TextNode[] {
  const marks = [...(bold ? [{ type: 'bold' as const }] : []), ...(italic ? [{ type: 'italic' as const }] : [])];
  const text = (t: string): TextNode => (marks.length ? { type: 'text', text: t, marks } : { type: 'text', text: t });
  if (node.nodeType === Node.TEXT_NODE) return node.textContent ? [text(node.textContent)] : [];
  if (node.nodeType !== Node.ELEMENT_NODE) return [];
  const el = node as Element;
  const tag = el.tagName.toLowerCase();
  if (tag === 'img') return [];
  if (tag === 'br') return [{ type: 'text', text: ' ' }];
  const b = bold || tag === 'strong' || tag === 'b';
  const i = italic || tag === 'em' || tag === 'i';
  const inner = Array.from(el.childNodes).flatMap((c) => inlineNodes(c, b, i));
  if ((tag === 's' || tag === 'del' || tag === 'strike') && inner.some((n) => /\S/.test(n.text))) return [text('~~'), ...inner, text('~~')];
  return inner;
}

/** An element's inline Markdown, its white space made single as importDocx makes it. */
function inline(el: Element): string {
  return docToMd({ type: 'doc', content: [{ type: 'paragraph', content: inlineNodes(el) }] })
    .replace(/[ \t\r\n]+/g, ' ')
    .replace(/^ | $/g, '');
}

const HEADINGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
const isList = (el: Element) => ['ul', 'ol'].includes(el.tagName.toLowerCase());

function push(out: RichBlock[], text: string): void {
  if (/\S/.test(text)) out.push({ kind: 'p', text });
}

/** A list's items, nested lists after the item they are in; `1.`, `2.` … in an ordered list. */
function collectList(list: Element, out: RichBlock[]): void {
  const ordered = list.tagName.toLowerCase() === 'ol';
  let n = 0;
  for (const li of Array.from(list.children)) {
    if (li.tagName.toLowerCase() !== 'li') continue;
    n++;
    const own = li.cloneNode(true) as Element;
    for (const nested of Array.from(own.querySelectorAll('ul, ol'))) nested.remove();
    const text = inline(own);
    if (/\S/.test(text)) push(out, `${ordered ? `${n}.` : '-'} ${text}`);
    for (const nested of Array.from(li.querySelectorAll('ul, ol'))) if (nested.parentElement?.closest('ul, ol') === list) collectList(nested, out);
  }
}

function collect(parent: Element, out: RichBlock[]): void {
  for (const el of Array.from(parent.children)) {
    const tag = el.tagName.toLowerCase();
    if (HEADINGS.has(tag)) out.push({ kind: 'h', level: level(Number(tag[1])), text: inline(el) });
    else if (isList(el)) collectList(el, out);
    else if (tag === 'p') push(out, inline(el));
    else collect(el, out); // tables (a cell's paragraphs), quotes: read the paragraphs inside
  }
}

/** Walks mammoth's HTML into rich blocks. */
export function htmlToRichBlocks(html: string): RichBlock[] {
  const root = new DOMParser().parseFromString(html, 'text/html').body;
  removeFootnotes(root);
  const blocks: RichBlock[] = [];
  collect(root, blocks);
  return blocks;
}

/** What docxToBlocks says of a file it cannot read. */
export const NOT_A_DOCX = 'This file is not a valid .docx document.';

/** Reads a Word file; pictures, comments, tracked changes and footnotes are left out and counted. Rejects with NOT_A_DOCX when it cannot be read. */
export async function docxToRichBlocks(data: ArrayBuffer): Promise<{ blocks: RichBlock[]; dropped: Dropped }> {
  const dropped = countDropped(data);
  // As in docxToBlocks: a Uint8Array view is accepted in every realm.
  const input = { arrayBuffer: new Uint8Array(data) as unknown as ArrayBuffer };
  let html: string;
  try {
    html = (await mammoth.convertToHtml(input, { styleMap: [...STYLE_MAP, 'strike => s'] })).value;
  } catch (e) {
    console.error(e);
    throw new Error(NOT_A_DOCX);
  }
  return { blocks: htmlToRichBlocks(html), dropped };
}
