import type { Block } from './splitManuscript';

const BREAK = /^(\*\*\*|\* \* \*|---|___|#)$/;
const HEADING = /^(#{1,6})[ \t]+(.*)$/;

/** Reads Markdown into blocks. Paragraph text is passed through as inline Markdown. */
export function markdownToBlocks(md: string): Block[] {
  const blocks: Block[] = [];
  let lines: string[] = [];
  const endParagraph = () => {
    if (lines.length) blocks.push({ kind: 'p', text: lines.join(' ') });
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
