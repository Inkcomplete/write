import type { Block } from './splitManuscript';

const BREAK = /^(\*\*\*|\* \* \*|---|___|#)$/;
const HEADING = /^(#{1,6})[ \t]+(.*)$/;

/**
 * `<s>…</s>` (strike-through as HTML; the Markdown export writes it where a GFM reader would not
 * read `~~`) as the editor's `~~…~~`. An escaped `\<s>` stays text.
 */
function strikeTags(text: string): string {
  if (!text.includes('<s>')) return text;
  // Where the unescaped tags are (a backslash escapes the character after it).
  const tags: { at: number; open: boolean }[] = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\\') i++;
    else if (text.startsWith('<s>', i)) tags.push({ at: i, open: true });
    else if (text.startsWith('</s>', i)) tags.push({ at: i, open: false });
  }
  let out = '';
  let from = 0;
  for (let k = 0; k + 1 < tags.length; k++) {
    const [a, b] = [tags[k]!, tags[k + 1]!];
    // An opening tag before a character that is not a space, a closing one after one.
    if (!a.open || b.open || /[ \t]/.test(text[a.at + 3] ?? ' ') || /[ \t]/.test(text[b.at - 1]!) || b.at === a.at + 3) continue;
    out += `${text.slice(from, a.at)}~~${text.slice(a.at + 3, b.at)}~~`;
    from = b.at + 4;
    k++;
  }
  return out + text.slice(from);
}

/** Reads Markdown into blocks. Paragraph text is passed through as inline Markdown, `<s>` read as `~~`. */
export function markdownToBlocks(md: string): Block[] {
  const blocks: Block[] = [];
  let lines: string[] = [];
  const endParagraph = () => {
    if (lines.length) blocks.push({ kind: 'p', text: strikeTags(lines.join(' ')) });
    lines = [];
  };
  for (const raw of md.replace(/^﻿/, '').replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trim();
    const heading = HEADING.exec(line);
    if (line === '') endParagraph();
    else if (BREAK.test(line)) {
      endParagraph();
      blocks.push({ kind: 'break', text: '' });
    } else if (heading) {
      endParagraph();
      const level = heading[1].length;
      // Deeper headings than ## have no structural meaning here: keep their text.
      blocks.push({ kind: level === 1 ? 'h1' : level === 2 ? 'h2' : 'p', text: heading[2].trim() });
    } else lines.push(line);
  }
  endParagraph();
  return blocks;
}

/**
 * Reads a plain-text file. Text with no blank lines at all is one paragraph per
 * line (as many editors save it); otherwise it reads as Markdown.
 */
export function textToBlocks(text: string): Block[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const hasBlankLine = lines.some((l, i) => l.trim() === '' && i > 0 && i < lines.length - 1);
  return markdownToBlocks(hasBlankLine ? text : lines.join('\n\n'));
}
