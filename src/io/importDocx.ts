import mammoth from 'mammoth/mammoth.browser';
import { unzipSync, strFromU8 } from 'fflate';
import { escapeInline } from '../editor/markdown';
import type { Block } from './splitManuscript';

export interface Dropped {
  comments: number;
  trackedChanges: number;
  footnotes: number;
  images: number;
}

const STYLE_MAP = ["p[style-name='Title'] => h1:fresh"];
const BREAK_TEXT = /^(\*\*\*|\* \* \*|#)$/;

const count = (xml: string, re: RegExp) => xml.match(re)?.length ?? 0;

function countDropped(data: ArrayBuffer): Dropped {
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

function inline(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return escapeInline(node.textContent ?? '');
  if (node.nodeType !== Node.ELEMENT_NODE) return '';
  const el = node as Element;
  const tag = el.tagName.toLowerCase();
  if (tag === 'img') return '';
  if (tag === 'br') return ' ';
  const inner = Array.from(el.childNodes).map(inline).join('');
  const mark = tag === 'em' || tag === 'i' ? '*' : tag === 'strong' || tag === 'b' ? '**' : '';
  if (!mark) return inner;
  // Whitespace at the edge of a run stays outside the marks so the Markdown still parses.
  const [, lead, core, trail] = /^(\s*)([\s\S]*?)(\s*)$/.exec(inner)!;
  return core ? `${lead}${mark}${core}${mark}${trail}` : inner;
}

const BLOCK_TAGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'li']);

function collect(parent: Element, out: Block[]): void {
  for (const el of Array.from(parent.children)) {
    const tag = el.tagName.toLowerCase();
    if (!BLOCK_TAGS.has(tag)) {
      collect(el, out); // lists, tables, quotes: read the paragraphs inside
      continue;
    }
    const text = inline(el).replace(/\s+/g, ' ').trim();
    if (tag === 'h1' || tag === 'h2') out.push({ kind: tag, text });
    else if (text && BREAK_TEXT.test((el.textContent ?? '').trim()) && tag === 'p') out.push({ kind: 'break', text: '' });
    else if (text) out.push({ kind: 'p', text });
  }
}

/** Mammoth renders footnotes as a trailing list plus superscript links; neither belongs in the prose. */
function removeFootnotes(root: Element): void {
  for (const a of Array.from(root.querySelectorAll('a[href^="#footnote-ref-"], a[href^="#footnote-"]'))) {
    (a.closest('sup') ?? a).remove();
  }
  for (const li of Array.from(root.querySelectorAll('li[id^="footnote-"]'))) {
    const list = li.parentElement;
    li.remove();
    if (list && !list.children.length) list.remove();
  }
}

export async function docxToBlocks(data: ArrayBuffer): Promise<{ blocks: Block[]; dropped: Dropped }> {
  const dropped = countDropped(data);
  // JSZip (inside mammoth) recognises ArrayBuffers by realm-bound instanceof, which fails for buffers
  // created in another realm (jsdom tests); a Uint8Array view is accepted everywhere.
  const input = { arrayBuffer: new Uint8Array(data) as unknown as ArrayBuffer };
  const { value } = await mammoth.convertToHtml(input, { styleMap: STYLE_MAP });
  const root = new DOMParser().parseFromString(value, 'text/html').body;
  removeFootnotes(root);
  const blocks: Block[] = [];
  collect(root, blocks);
  return { blocks, dropped };
}
