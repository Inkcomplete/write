// A hand-written PDF writer (step 5, Task 6): pages of positioned text in the four standard Courier
// faces, nothing embedded, nothing else. It knows nothing of screenplays; exportPdf.ts lays the
// script's pages on it. PDF 1.4, US Letter, WinAnsiEncoding (a character outside it is written as
// "?", see winAnsiByte). Positions are in points from the top-left of the page.

export type PdfFont = 'Courier' | 'Courier-Bold' | 'Courier-Oblique' | 'Courier-BoldOblique';

export interface PdfText {
  /** Points from the left edge of the page to the start of the text. */
  x: number;
  /** Points from the top of the page to the baseline. */
  y: number;
  text: string;
  font?: PdfFont;
  /** Drawn as a line just under the text (Courier is 0.6 em wide, so its length is known). */
  underline?: boolean;
}

export interface PdfPage {
  texts: PdfText[];
}

export const PAGE_WIDTH_PT = 612;
export const PAGE_HEIGHT_PT = 792;
export const FONT_SIZE = 12;
/** Courier's advance is 600/1000 em. */
export const CHAR_WIDTH = 7.2;

const FONTS: readonly PdfFont[] = ['Courier', 'Courier-Bold', 'Courier-Oblique', 'Courier-BoldOblique'];
/** WinAnsi 0x80–0x9F; the other bytes 0x20–0x7E and 0xA0–0xFF are ASCII and Latin-1. 0 = no character. */
const WIN_1252_HIGH = [
  0x20ac, 0, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160, 0x2039, 0x0152, 0, 0x017d, 0,
  0, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0, 0x017e, 0x0178,
];

/** The WinAnsi byte of a character (code point), or null when the typeface has no such character. */
export function winAnsiByte(cp: number): number | null {
  if ((cp >= 0x20 && cp <= 0x7e) || (cp >= 0xa0 && cp <= 0xff)) return cp;
  const i = WIN_1252_HIGH.indexOf(cp);
  return i >= 0 && cp !== 0 ? 0x80 + i : null;
}

const encoder = new TextEncoder();
const ascii = (s: string) => encoder.encode(s);

/** A number as PDF text: at most two decimals, none when whole. */
const num = (n: number) => String(Math.round(n * 100) / 100);

/** The bytes of a string as a PDF literal string, `?` for what WinAnsi lacks, a tab as a space. */
function literal(text: string): number[] {
  const out: number[] = [0x28];
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    const b = cp === 0x09 ? 0x20 : (winAnsiByte(cp) ?? 0x3f);
    if (b === 0x28 || b === 0x29 || b === 0x5c) out.push(0x5c);
    out.push(b);
  }
  out.push(0x29);
  return out;
}

/** A text string in UTF-16BE with a byte order mark, as hex (any character, in any reader). */
function textString(s: string): string {
  let hex = 'FEFF';
  for (let i = 0; i < s.length; i++) hex += s.charCodeAt(i).toString(16).padStart(4, '0').toUpperCase();
  return `<${hex}>`;
}

/** The content stream of a page. */
function content(texts: readonly PdfText[]): Uint8Array {
  const chunks: number[] = [...ascii('0.6 w\n')];
  for (const t of texts) {
    const y = PAGE_HEIGHT_PT - t.y;
    const font = FONTS.indexOf(t.font ?? 'Courier') + 1;
    chunks.push(...ascii(`BT /F${font} ${FONT_SIZE} Tf 1 0 0 1 ${num(t.x)} ${num(y)} Tm `), ...literal(t.text), ...ascii(' Tj ET\n'));
    const length = [...t.text].length;
    if (t.underline && length > 0) {
      const line = num(y - 1.5);
      chunks.push(...ascii(`${num(t.x)} ${line} m ${num(t.x + length * CHAR_WIDTH)} ${line} l S\n`));
    }
  }
  return Uint8Array.from(chunks);
}

/** The PDF file: one page per entry of `pages`. `author` is left out of /Info when absent. */
export function buildPdf(pages: readonly PdfPage[], info: { title: string; author?: string }): Uint8Array {
  // Objects: 1 catalog, 2 page tree, 3–6 the fonts, 7 info, then a page and its content stream per page.
  const objects: Uint8Array[] = [];
  const text = (n: number, body: string) => (objects[n - 1] = ascii(`${n} 0 obj\n${body}\nendobj\n`));
  const pageObj = (i: number) => 8 + i * 2;
  text(1, '<< /Type /Catalog /Pages 2 0 R >>');
  text(2, `<< /Type /Pages /Kids [${pages.map((_, i) => `${pageObj(i)} 0 R`).join(' ')}] /Count ${pages.length} >>`);
  FONTS.forEach((f, i) => text(3 + i, `<< /Type /Font /Subtype /Type1 /BaseFont /${f} /Encoding /WinAnsiEncoding >>`));
  text(7, `<< /Title ${textString(info.title)}${info.author ? ` /Author ${textString(info.author)}` : ''} >>`);
  const resources = '<< /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R /F4 6 0 R >> >>';
  pages.forEach((p, i) => {
    const n = pageObj(i);
    text(n, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH_PT} ${PAGE_HEIGHT_PT}] /Resources ${resources} /Contents ${n + 1} 0 R >>`);
    const body = content(p.texts);
    objects[n] = Uint8Array.from([
      ...ascii(`${n + 1} 0 obj\n<< /Length ${body.length}>>\nstream\n`),
      ...body,
      ...ascii('\nendstream\nendobj\n'),
    ]);
  });

  const header = Uint8Array.from([...ascii('%PDF-1.4\n%'), 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]);
  const parts: Uint8Array[] = [header];
  const offsets: number[] = [];
  let at = header.length;
  for (const o of objects) {
    offsets.push(at);
    parts.push(o);
    at += o.length;
  }
  const entry = (offset: number, gen: string, flag: string) => `${String(offset).padStart(10, '0')} ${gen} ${flag} \n`;
  const xref =
    `xref\n0 ${objects.length + 1}\n` +
    entry(0, '65535', 'f') +
    offsets.map((o) => entry(o, '00000', 'n')).join('') +
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 7 0 R >>\nstartxref\n${at}\n%%EOF\n`;
  parts.push(ascii(xref));
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let pos = 0;
  for (const p of parts) {
    out.set(p, pos);
    pos += p.length;
  }
  return out;
}
