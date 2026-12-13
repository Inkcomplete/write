// Rule the World's Import a document (Task 8; spec "Import a document"; plan D9 as revised in Task
// 11): Import a manuscript's readers, keeping every heading level. Lists are real lists, struck and
// underlined text is `~~…~~` and `<u>…</u>`, exactly as Import a manuscript reads them, and a
// `.txt` file never makes a list. Beyond the heading levels, a break makes nothing, and in Markdown
// each line of a table, and of fenced code (escaped, so no `#` in it makes a heading), is a
// paragraph of its own, with a table's rule line left out.
import mammoth from 'mammoth/mammoth.browser';
import { escapeInline } from '../editor/markdown';
import { STYLE_MAP, countDropped, readHtml, type Dropped } from './importDocx';
import { readMarkdown, readText } from './importMarkdown';
import type { Block, ReadBlock } from './splitManuscript';

export type RichBlock = { kind: 'h'; level: 1 | 2 | 3 | 4 | 5 | 6; text: string } | { kind: 'p'; text: string } | Extract<Block, { kind: 'list' }>;

/** Read blocks with the breaks taken out. */
const rich = (blocks: readonly ReadBlock[]): RichBlock[] => blocks.filter((b): b is RichBlock => b.kind !== 'break');

const TABLE_LINE = /^\|.*\|$/;
/** The line under a Markdown table's head: `| --- | :---: |`. */
const TABLE_RULE = /^\|(\s*:?-+:?\s*\|)+$/;
/** A code fence: three or more backticks or tildes, and what follows them (a language name, a title). */
const FENCE = /^(`{3,}|~{3,})(.*)$/;

/** A line kept as typed: escaped as the editor escapes text, `~` and `<` too, so it makes no mark, heading or marker. */
const asTyped = (line: string) => escapeInline(line).replace(/[~<]/g, '\\$&');

/**
 * Markdown with each table line and each line of fenced code made a paragraph of its own (blank
 * lines around it): a fenced line escaped, the fences left out (the text after an opening one kept
 * as a paragraph), a table's rule line left out.
 */
function linesApart(md: string): string {
  const out: string[] = [];
  let fence: string | null = null;
  const apart = (line: string) => out.push('', line, '');
  for (const raw of md.replace(/^﻿/, '').replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trim();
    const fenced = FENCE.exec(line);
    // Backticks with another backtick after them on the line (```inline``` code) open no fence.
    const mark: string | undefined = fence === null && fenced?.[1]?.[0] === '`' && fenced[2]!.includes('`') ? undefined : fenced?.[1];
    const closing = fence !== null && mark !== undefined && mark[0] === fence[0] && mark.length >= fence.length && fenced![2]!.trim() === '';
    if (closing || (fence === null && mark !== undefined)) {
      out.push('');
      if (fence === null && fenced![2]!.trim() !== '') apart(asTyped(fenced![2]!.trim()));
      fence = fence === null ? mark! : null;
    } else if (fence !== null) {
      if (line === '') out.push('');
      else apart(asTyped(line));
    } else if (TABLE_LINE.test(line)) {
      if (TABLE_RULE.test(line)) out.push('');
      else apart(line);
    } else out.push(raw);
  }
  return out.join('\n');
}

/** Reads Markdown as markdownToBlocks does, keeping every heading level. */
export function markdownToRichBlocks(md: string): RichBlock[] {
  return rich(readMarkdown(linesApart(md)));
}

/** Reads a plain-text file as textToBlocks does, keeping every heading level; never a list. */
export function textToRichBlocks(text: string): RichBlock[] {
  return rich(readText(text));
}

/** Walks mammoth's HTML as htmlToBlocks does, keeping every heading level. */
export function htmlToRichBlocks(html: string): RichBlock[] {
  return rich(readHtml(html));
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
    html = (await mammoth.convertToHtml(input, { styleMap: STYLE_MAP })).value;
  } catch (e) {
    console.error(e);
    throw new Error(NOT_A_DOCX);
  }
  return { blocks: htmlToRichBlocks(html), dropped };
}
