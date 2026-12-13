import mammoth from 'mammoth/mammoth.browser';
import { unzipSync, strFromU8 } from 'fflate';
import { docToMd, LIST_START, type ListLevel } from '../editor/markdown';
import { manuscriptBlocks, type Block, type ReadBlock } from './splitManuscript';

export interface Dropped {
  comments: number;
  trackedChanges: number;
  footnotes: number;
  images: number;
}

// Mammoth leaves underline out unless it is mapped; strike-through it writes as <s> itself.
export const STYLE_MAP = ["p[style-name='Title'] => h1:fresh", 'u => u'];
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

type MarkType = 'bold' | 'italic' | 'strike' | 'underline';
type TextNode = { type: 'text'; text: string; marks?: { type: MarkType }[] };

const MARK_TAGS: Record<string, MarkType> = { strong: 'bold', b: 'bold', em: 'italic', i: 'italic', s: 'strike', strike: 'strike', del: 'strike', u: 'underline' };
const MARK_ORDER: readonly MarkType[] = ['bold', 'italic', 'strike', 'underline'];

/** Inline HTML to editor text nodes; the editor's serialiser decides how to write the Markdown. */
function inlineNodes(node: Node, marks: ReadonlySet<MarkType> = new Set()): TextNode[] {
  if (node.nodeType === Node.TEXT_NODE) {
    const text = node.textContent ?? '';
    if (!text) return [];
    const on = MARK_ORDER.filter((m) => marks.has(m)).map((type) => ({ type }));
    return [on.length ? { type: 'text', text, marks: on } : { type: 'text', text }];
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return [];
  const el = node as Element;
  const tag = el.tagName.toLowerCase();
  if (tag === 'img') return [];
  if (tag === 'br') return [{ type: 'text', text: ' ' }];
  const mark = MARK_TAGS[tag];
  const inner = mark ? new Set([...marks, mark]) : marks;
  return Array.from(el.childNodes).flatMap((c) => inlineNodes(c, inner));
}

/** Inline Markdown for `nodes`, with only ordinary white space collapsed: U+00A0, U+202F and friends are deliberate (« mot », Bonjour !). */
function inline(nodes: readonly Node[]): string {
  const content = nodes.flatMap((n) => inlineNodes(n));
  return docToMd({ type: 'doc', content: [{ type: 'paragraph', content }] })
    .replace(/[ \t\r\n]+/g, ' ')
    .replace(/^ | $/g, '');
}

/**
 * Inline Markdown for a list item's `nodes`, as the editor writes an item's text (which escapes
 * less than a paragraph's: a leading `#` or `- ` cannot start anything inside an item), with
 * white space collapsed as in `inline`.
 */
function itemInline(nodes: readonly Node[]): string {
  const content = nodes.flatMap((n) => inlineNodes(n));
  const md = docToMd({ type: 'doc', content: [{ type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content }] }] }] });
  const prefix = `${LIST_START}\n\n-`;
  if (!md.startsWith(prefix)) return inline(nodes); // not expected: the paragraph form keeps every character too
  return md
    .slice(prefix.length)
    .replace(/[ \t\r\n]+/g, ' ')
    .replace(/^ | $/g, '');
}

/** A paragraph of only (non-breaking) spaces is empty. */
const isBlank = (text: string) => !/\S/.test(text);

const BLOCK_TAGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'li']);
const isList = (el: Element) => el.tagName === 'UL' || el.tagName === 'OL';

type Item = Extract<Block, { kind: 'list' }>['items'][number];

/**
 * The items of a `ul` or `ol` at `level`: each `li`'s own inline content, then its lists one level
 * deeper (a fourth level and below arrive at the third). An `li` holding several paragraphs gives
 * one item per paragraph; an empty one gives none.
 */
function listItems(list: Element, level: ListLevel, out: Item[]): void {
  const ordered = list.tagName === 'OL';
  const deeper = Math.min(level + 1, 2) as ListLevel;
  const push = (nodes: readonly Node[]) => {
    const md = itemInline(nodes);
    if (!isBlank(md)) out.push({ level, ordered, md });
  };
  for (const child of Array.from(list.children)) {
    if (isList(child)) {
      listItems(child, deeper, out); // a list directly inside a list: as if inside the item before it
      continue;
    }
    let run: Node[] = [];
    for (const node of Array.from(child.childNodes)) {
      const el = node.nodeType === Node.ELEMENT_NODE ? (node as Element) : null;
      if (el && (isList(el) || BLOCK_TAGS.has(el.tagName.toLowerCase()))) {
        push(run);
        run = [];
        if (isList(el)) listItems(el, deeper, out);
        else push([el]);
      } else run.push(node);
    }
    push(run);
  }
}

function collect(parent: Element, out: ReadBlock[]): void {
  for (const el of Array.from(parent.children)) {
    const tag = el.tagName.toLowerCase();
    if (isList(el)) {
      const items: Item[] = [];
      listItems(el, 0, items);
      if (items.length) out.push({ kind: 'list', items });
      continue;
    }
    if (!BLOCK_TAGS.has(tag)) {
      collect(el, out); // tables, quotes: read the paragraphs inside
      continue;
    }
    const text = inline([el]);
    // Every heading with its level; manuscriptBlocks keeps a deeper one than h2 as a paragraph.
    if (/^h[1-6]$/.test(tag)) out.push({ kind: 'h', level: Number(tag[1]) as 1 | 2 | 3 | 4 | 5 | 6, text });
    else if (!isBlank(text) && BREAK_TEXT.test((el.textContent ?? '').trim()) && tag === 'p') out.push({ kind: 'break', text: '' });
    else if (!isBlank(text)) out.push({ kind: 'p', text });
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
  return manuscriptBlocks(readHtml(html));
}

/** Walks mammoth's HTML as htmlToBlocks does, every heading kept with its level. */
export function readHtml(html: string): ReadBlock[] {
  const root = new DOMParser().parseFromString(html, 'text/html').body;
  removeFootnotes(root);
  const blocks: ReadBlock[] = [];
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
