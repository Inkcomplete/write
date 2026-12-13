import mammoth from 'mammoth/mammoth.browser';
import { unzipSync, strFromU8 } from 'fflate';
import { docToMd } from '../editor/markdown';
import type { Block } from './splitManuscript';

export interface Dropped {
  comments: number;
  trackedChanges: number;
  footnotes: number;
  images: number;
}

export const STYLE_MAP = ["p[style-name='Title'] => h1:fresh"];
const BREAK_TEXT = /^(\*\*\*|\* \* \*|#)$/;

const count = (xml: string, re: RegExp) => xml.match(re)?.length ?? 0;

export function countDropped(data: ArrayBuffer): Dropped {
  let xml: string;
  try {
    const files = unzipSync(new Uint8Array(data), { filter: (f) => f.name === 'word/document.xml' });
    const doc = files['word/document.xml'];
    if (!doc) throw new Error('missing word/document.xml');
    xml = strFromU8(doc);
  } catch {
    throw new Error('This file is not a valid .docx document.');
  }
  return {
    comments: count(xml, /<w:commentReference[\s/>]/g),
    trackedChanges: count(xml, /<w:(?:ins|del)[\s>]/g),
    footnotes: count(xml, /<w:footnoteReference[\s/>]/g),
    images: count(xml, /<w:drawing[\s>]/g),
  };
}

type TextNode = { type: 'text'; text: string; marks?: { type: 'bold' | 'italic' }[] };

/** Inline HTML to editor text nodes; the editor's serialiser decides how to write the Markdown. */
function inlineNodes(node: Node, bold = false, italic = false): TextNode[] {
  if (node.nodeType === Node.TEXT_NODE) {
    const text = node.textContent ?? '';
    if (!text) return [];
    const marks = [...(bold ? [{ type: 'bold' as const }] : []), ...(italic ? [{ type: 'italic' as const }] : [])];
    return [marks.length ? { type: 'text', text, marks } : { type: 'text', text }];
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return [];
  const el = node as Element;
  const tag = el.tagName.toLowerCase();
  if (tag === 'img') return [];
  if (tag === 'br') return [{ type: 'text', text: ' ' }];
  const b = bold || tag === 'strong' || tag === 'b';
  const i = italic || tag === 'em' || tag === 'i';
  return Array.from(el.childNodes).flatMap((c) => inlineNodes(c, b, i));
}

function inline(el: Element): string {
  return docToMd({ type: 'doc', content: [{ type: 'paragraph', content: inlineNodes(el) }] });
}

const BLOCK_TAGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'li']);

function collect(parent: Element, out: Block[]): void {
  for (const el of Array.from(parent.children)) {
    const tag = el.tagName.toLowerCase();
    if (!BLOCK_TAGS.has(tag)) {
      collect(el, out); // lists, tables, quotes: read the paragraphs inside
      continue;
    }
    // Only ordinary white space: U+00A0, U+202F and friends are deliberate (« mot », Bonjour !).
    const text = inline(el).replace(/[ \t\r\n]+/g, ' ').replace(/^ | $/g, '');
    const blank = !/\S/.test(text); // a paragraph of only (non-breaking) spaces is empty
    if (tag === 'h1' || tag === 'h2') out.push({ kind: tag, text });
    else if (!blank && BREAK_TEXT.test((el.textContent ?? '').trim()) && tag === 'p') out.push({ kind: 'break', text: '' });
    else if (!blank) out.push({ kind: 'p', text });
  }
}

/** Mammoth renders footnotes as a trailing list plus superscript links; neither belongs in the prose. */
export function removeFootnotes(root: Element): void {
  for (const a of Array.from(root.querySelectorAll('a[href^="#footnote-ref-"], a[href^="#footnote-"]'))) {
    (a.closest('sup') ?? a).remove();
  }
  for (const li of Array.from(root.querySelectorAll('li[id^="footnote-"]'))) {
    const list = li.parentElement;
    li.remove();
    if (list && !list.children.length) list.remove();
  }
}

/** Walks mammoth's HTML into blocks. Exported for tests. */
export function htmlToBlocks(html: string): Block[] {
  const root = new DOMParser().parseFromString(html, 'text/html').body;
  removeFootnotes(root);
  const blocks: Block[] = [];
  collect(root, blocks);
  return blocks;
}

export async function docxToBlocks(data: ArrayBuffer): Promise<{ blocks: Block[]; dropped: Dropped }> {
  const dropped = countDropped(data);
  // JSZip (inside mammoth) recognises ArrayBuffers by realm-bound instanceof, which fails for buffers
  // created in another realm (jsdom tests); a Uint8Array view is accepted everywhere.
  const input = { arrayBuffer: new Uint8Array(data) as unknown as ArrayBuffer };
  const { value } = await mammoth.convertToHtml(input, { styleMap: STYLE_MAP });
  return { blocks: htmlToBlocks(value), dropped };
}
