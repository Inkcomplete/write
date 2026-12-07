import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseFountain } from './fountain';
import { layoutScript } from './layout';
import { exportPdf } from './exportPdf';
import { parsePdf, shown } from './testing/pdfParse';

const sample = readFileSync(join('src/screenplay/fixtures', 'sample.fountain'), 'utf8');
const scripts = (...texts: string[]) => texts.map(parseFountain);

/** A page's rows rebuilt from the content stream: row index → the line with its columns (spaces for the indent). */
function rowsOfStream(stream: string): Map<number, string> {
  const rows = new Map<number, string>();
  for (const s of shown(stream).sort((a, b) => a.x - b.x)) {
    const row = Math.round((792 - s.y - 72 - 9.6) / 12);
    if (row < 0) continue; // the page number
    const col = Math.round((s.x - 108) / 7.2);
    const line = rows.get(row) ?? '';
    rows.set(row, line.padEnd(col) + s.text);
  }
  return rows;
}

const FONT_NAMES: Record<string, string> = { F1: 'Courier', F2: 'Courier-Bold', F3: 'Courier-Oblique', F4: 'Courier-BoldOblique' };

describe('exportPdf', () => {
  it('has the layout’s pages plus a title page, and prints page 1 of the layout on PDF page 2 exactly', () => {
    const list = scripts(sample);
    const layout = layoutScript(list);
    expect(layout.pages.length).toBeGreaterThan(0);
    const { bytes, unprintable } = exportPdf({ title: 'Harbour Lights' }, list);
    const pdf = parsePdf(bytes);
    expect(pdf.streams).toHaveLength(layout.pages.length + 1);
    expect(unprintable).toEqual([]);
    layout.pages.forEach((page, p) => {
      const want = new Map<number, string>();
      page.lines.forEach((l, r) => l && want.set(r, ' '.repeat(l.col) + l.text));
      expect(rowsOfStream(pdf.streams[p + 1]!)).toEqual(want);
    });
  });

  it('a long script breaks where the layout does, and numbers pages from page 2 of the script, top right', () => {
    const long = Array.from({ length: 130 }, (_, i) => `Row ${i + 1}.`).join('\n');
    const list = scripts(long);
    const layout = layoutScript(list);
    expect(layout.pages).toHaveLength(3);
    const pdf = parsePdf(exportPdf({ title: 'T' }, list).bytes);
    expect(pdf.streams).toHaveLength(4);
    const numbers = pdf.streams.map((s) => shown(s).filter((t) => /^\d+\.$/.test(t.text)));
    expect(numbers[0]).toEqual([]); // the title page
    expect(numbers[1]).toEqual([]); // page 1 carries no number
    expect(numbers[2]!.map((t) => t.text)).toEqual(['2.']);
    expect(numbers[3]!.map((t) => t.text)).toEqual(['3.']);
    // right-aligned to the right text edge (108 + 61 × 7.2 = 547.2), above the first row (72 pt)
    expect(numbers[2]![0]!.x + 2 * 7.2).toBeCloseTo(547.2, 5);
    expect(792 - numbers[2]![0]!.y).toBeLessThan(72);
  });

  it('a forced page break (===) is a page break in the PDF, as on screen', () => {
    const list = scripts('One.\n\n===\n\nTwo.');
    expect(parsePdf(exportPdf({ title: 'T' }, list).bytes).streams).toHaveLength(3);
  });

  it('places text from 108 pt, the first row 72 pt down, 12 pt per row and 7.2 pt per character', () => {
    const pdf = parsePdf(exportPdf({ title: 'T' }, scripts('INT. DOCK - NIGHT\n\nMARA\nHello.')).bytes);
    const t = shown(pdf.streams[1]!);
    expect(t[0]).toMatchObject({ x: 108, y: 792 - 81.6, text: 'INT. DOCK - NIGHT' });
    const mara = t.find((s) => s.text === 'MARA')!;
    expect(mara.x).toBeCloseTo(108 + 22 * 7.2, 5);
    expect(792 - mara.y).toBeCloseTo(72 + 9.6 + 2 * 12, 5); // the heading on row 0, a blank row, the name on row 2
  });

  it('scene headings are Courier-Bold; emphasis picks its face; underline is drawn', () => {
    const pdf = parsePdf(exportPdf({ title: 'T' }, scripts('INT. DOCK - NIGHT\n\nShe *ran*, **shouted**, ***fell***, _hid_ and left.')).bytes);
    const t = shown(pdf.streams[1]!).map((s) => [s.text, FONT_NAMES[s.font]]);
    expect(t[0]).toEqual(['INT. DOCK - NIGHT', 'Courier-Bold']);
    expect(t.slice(1)).toEqual([
      ['She ', 'Courier'],
      ['ran', 'Courier-Oblique'],
      [', ', 'Courier'],
      ['shouted', 'Courier-Bold'],
      [', ', 'Courier'],
      ['fell', 'Courier-BoldOblique'],
      [', ', 'Courier'],
      ['hid', 'Courier'],
      [' and left.', 'Courier'],
    ]);
    expect(pdf.streams[1]!.match(/ l S/g)).toHaveLength(1);
  });

  it('a bold scene heading with emphasis inside stays bold', () => {
    const pdf = parsePdf(exportPdf({ title: 'T' }, scripts('INT. *DOCK* - NIGHT')).bytes);
    expect(shown(pdf.streams[1]!).map((s) => FONT_NAMES[s.font])).toEqual(['Courier-Bold', 'Courier-BoldOblique', 'Courier-Bold']);
  });

  it('the title page: title in capitals, Written by and the author only when an author is set', () => {
    const withAuthor = parsePdf(exportPdf({ title: 'Harbour Lights', author: 'Mara Quill' }, scripts('One.')).bytes);
    const t = shown(withAuthor.streams[0]!);
    expect(t.map((s) => s.text)).toEqual(['HARBOUR LIGHTS', 'Written by', 'Mara Quill']);
    expect(t[0]!.x).toBeCloseTo(306 - (14 * 7.2) / 2, 5);
    expect(t[0]!.y).toBeCloseTo(792 - 264, 5); // a third of the way down
    expect(t[1]!.y).toBeLessThan(t[0]!.y);
    expect(t[2]!.y).toBeLessThan(t[1]!.y);
    const without = parsePdf(exportPdf({ title: 'Harbour Lights' }, scripts('One.')).bytes);
    expect(shown(without.streams[0]!).map((s) => s.text)).toEqual(['HARBOUR LIGHTS']);
    const blank = parsePdf(exportPdf({ title: 'Harbour Lights', author: '   ' }, scripts('One.')).bytes);
    expect(shown(blank.streams[0]!).map((s) => s.text)).toEqual(['HARBOUR LIGHTS']);
    expect(blank.raw).not.toContain('/Author');
  });

  it('a long title wraps on the title page', () => {
    const pdf = parsePdf(exportPdf({ title: 'The Very Long Story Of A Harbour And The Lights Along Its Many Piers' }, scripts('One.')).bytes);
    expect(shown(pdf.streams[0]!).length).toBeGreaterThan(1);
  });

  it('/Info carries the title and the author', () => {
    const { raw } = parsePdf(exportPdf({ title: 'Harbour Lights', author: 'Mara Quill' }, scripts('One.')).bytes);
    expect(raw).toContain('/Title <FEFF');
    expect(raw).toContain('/Author <FEFF');
  });

  it('reports each character the typeface lacks, with its count, and prints ? for it (D5)', () => {
    const { bytes, unprintable } = exportPdf({ title: 'Star ★' }, scripts('MARA\nA ☺ and a ☺ and 😀.\n\nB ★.'));
    expect(unprintable).toEqual([
      { char: '★', count: 2 }, // the title is printed in capitals on the title page, then the scene
      { char: '☺', count: 2 },
      { char: '😀', count: 1 },
    ]);
    const body = shown(parsePdf(bytes).streams[1]!).map((s) => s.text);
    expect(body).toContain('A ? and a ? and ?.');
  });

  it('prints West European text, curly quotes and dashes as they are', () => {
    const { unprintable, bytes } = exportPdf({ title: 'Å' }, scripts('Mårten sa “hej” – och åkte – på café.'));
    expect(unprintable).toEqual([]);
    expect(Array.from(bytes).includes(0xe5)).toBe(true);
  });

  // (Task 6 review M1) macOS and some imported files store "é" as "e" plus a combining accent
  it('prints a decomposed accent as its composed letter, columns and the saved text unchanged', () => {
    const body = 'Cafe\u0301 au lait.';
    const script = parseFountain(`MARA\n${body}`);
    const { unprintable, bytes } = exportPdf({ title: 'Cafe\u0301' }, [script]);
    expect(unprintable).toEqual([]);
    expect(shown(parsePdf(bytes).streams[1]!).map((s) => s.text)).toContain('Café au lait.');
    expect(layoutScript([script]).pages[0]!.lines.some((l) => l?.text === 'Café au lait.')).toBe(true);
    expect(script.lines[1]!.text).toBe(body);
  });

  it('an empty script is a title page and one empty page', () => {
    expect(parsePdf(exportPdf({ title: 'T' }, []).bytes).streams).toHaveLength(2);
  });
});
