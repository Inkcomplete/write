// A screenplay as a PDF (step 5, Task 6). The pages are exactly those of layoutScript (the same
// layout the screen's page counts read), printed in 12 pt Courier on US Letter with the left text
// edge at 1.5 in and the first row 1 in from the top; a title page comes first and is neither
// numbered nor counted. Nothing is embedded: a character the standard typeface lacks prints as "?"
// and is reported in `unprintable` so the writer can be told before downloading (D5).
import type { Script } from './fountain';
import { layoutScript, PAGE_WIDTH, wrapRows, type PlacedLine } from './layout';
import { buildPdf, CHAR_WIDTH, PAGE_HEIGHT_PT, PAGE_WIDTH_PT, winAnsiByte, type PdfFont, type PdfPage, type PdfText } from './pdf';
import type { Manifest } from '../project/types';
import { authorOf } from '../project/manifest';

/** Left text edge, in points (1.5 in). */
export const LEFT_EDGE = 108;
/** Top of the first row, in points from the top of the page (1 in). */
export const TOP_EDGE = 72;
/** A row is 12 pt; Courier's baseline sits at 0.8 of it. */
export const ROW_HEIGHT = 12;
const BASELINE = 9.6;
/** The page number is two rows above the first row, right-aligned to the right text edge. */
const NUMBER_BASELINE = TOP_EDGE - 2 * ROW_HEIGHT + BASELINE;
const RIGHT_EDGE = LEFT_EDGE + PAGE_WIDTH * CHAR_WIDTH;

export interface Unprintable {
  char: string;
  count: number;
}

const fontOf = (bold: boolean | undefined, italic: boolean | undefined): PdfFont =>
  bold ? (italic ? 'Courier-BoldOblique' : 'Courier-Bold') : italic ? 'Courier-Oblique' : 'Courier';

/** The texts of one row: one per run (bold, italic and underline each make a run), the whole row when plain. */
function rowTexts(line: PlacedLine, row: number): PdfText[] {
  const y = TOP_EDGE + row * ROW_HEIGHT + BASELINE;
  const runs = line.runs ?? [{ text: line.text }];
  const out: PdfText[] = [];
  let col = line.col;
  for (const run of runs) {
    const length = [...run.text].length;
    if (length > 0) {
      const t: PdfText = { x: LEFT_EDGE + col * CHAR_WIDTH, y, text: run.text, font: fontOf(line.bold || run.bold, run.italic) };
      if (run.underline) t.underline = true;
      out.push(t);
    }
    col += length;
  }
  return out;
}

/** The title page: the title in capitals centred a third of the way down, then `Written by` and the author when set. */
function titlePage(title: string, author: string | undefined): PdfPage {
  const texts: PdfText[] = [];
  let y = PAGE_HEIGHT_PT / 3;
  const centred = (text: string) => {
    for (const row of wrapRows([{ text }], PAGE_WIDTH)) {
      if (row.text !== '') texts.push({ x: PAGE_WIDTH_PT / 2 - ([...row.text].length * CHAR_WIDTH) / 2, y, text: row.text });
      y += ROW_HEIGHT;
    }
    y -= ROW_HEIGHT;
  };
  if (title.trim() !== '') {
    centred(title.normalize('NFC').toUpperCase());
    y += 3 * ROW_HEIGHT;
  }
  const name = author?.trim().normalize('NFC');
  if (name) {
    centred('Written by');
    y += 2 * ROW_HEIGHT;
    centred(name);
  }
  return { texts };
}

/** The characters of the texts the typeface lacks, in the order they first appear, with how many times each occurs. */
function unprintableIn(pages: readonly PdfPage[]): Unprintable[] {
  const counts = new Map<string, number>();
  for (const page of pages)
    for (const { text } of page.texts)
      for (const char of text) if (char !== '\t' && winAnsiByte(char.codePointAt(0)!) === null) counts.set(char, (counts.get(char) ?? 0) + 1);
  return [...counts].map(([char, count]) => ({ char, count }));
}

/**
 * The PDF of a screenplay. `scripts` are the parsed scene files of the book's scenes, in book order
 * (the caller leaves note pages out: bookScenes). The title page is first, then one PDF page for each
 * page of `layoutScript(scripts)`.
 */
export function exportPdf(
  manifest: Pick<Manifest, 'title' | 'author'>,
  scripts: readonly Script[],
): { bytes: Uint8Array; unprintable: Unprintable[] } {
  const { pages } = layoutScript(scripts);
  const printed: PdfPage[] = [
    titlePage(manifest.title, authorOf(manifest)),
    ...pages.map((page): PdfPage => {
      const texts: PdfText[] = [];
      if (page.number >= 2) {
        const text = `${page.number}.`;
        texts.push({ x: RIGHT_EDGE - text.length * CHAR_WIDTH, y: NUMBER_BASELINE, text });
      }
      page.lines.forEach((line, row) => {
        if (line) texts.push(...rowTexts(line, row));
      });
      return { texts };
    }),
  ];
  const author = authorOf(manifest)?.trim();
  const info = author ? { title: manifest.title, author } : { title: manifest.title };
  return { bytes: buildPdf(printed, info), unprintable: unprintableIn(printed) };
}
