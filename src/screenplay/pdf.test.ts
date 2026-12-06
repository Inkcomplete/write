import { describe, expect, it } from 'vitest';
import { buildPdf, winAnsiByte, type PdfPage } from './pdf';
import { latin1, parsePdf, shown } from './testing/pdfParse';

const page = (...texts: PdfPage['texts']): PdfPage => ({ texts });

describe('buildPdf', () => {
  it('starts with %PDF-1.4, ends with %%EOF, and every xref offset and stream length is right', () => {
    const bytes = buildPdf([page({ x: 108, y: 81.6, text: 'Hello' }), page({ x: 108, y: 81.6, text: 'World' })], { title: 'T' });
    const raw = latin1(bytes);
    expect(raw.startsWith('%PDF-1.4\n')).toBe(true);
    expect(raw.trimEnd().endsWith('%%EOF')).toBe(true);
    const p = parsePdf(bytes);
    expect(p.streams).toHaveLength(2);
    expect(raw).toMatch(/\/Type \/Pages\b/);
    expect(raw).toContain('/Count 2');
    expect(raw).toContain('/MediaBox [0 0 612 792]');
  });

  it('declares the four Courier fonts with WinAnsiEncoding', () => {
    const raw = latin1(buildPdf([page()], { title: 'T' }));
    for (const f of ['Courier', 'Courier-Bold', 'Courier-Oblique', 'Courier-BoldOblique']) expect(raw).toContain(`/BaseFont /${f}`);
    expect(raw.match(/\/Encoding \/WinAnsiEncoding/g)).toHaveLength(4);
  });

  it('puts text at its position, measured from the top of the page', () => {
    const p = parsePdf(buildPdf([page({ x: 108, y: 81.6, text: 'Hello' })], { title: 'T' }));
    expect(shown(p.streams[0]!)).toEqual([{ font: 'F1', x: 108, y: 710.4, text: 'Hello' }]);
  });

  it('escapes ( ) and \\ in text', () => {
    const p = parsePdf(buildPdf([page({ x: 0, y: 10, text: 'a (b) c\\d' })], { title: 'T' }));
    expect(p.streams[0]).toContain('(a \\(b\\) c\\\\d) Tj');
    expect(shown(p.streams[0]!)[0]!.text).toBe('a (b) c\\d');
  });

  it('writes WinAnsi characters as their single bytes', () => {
    const text = 'å ä ö é “ ” – —';
    const bytes = buildPdf([page({ x: 0, y: 10, text })], { title: 'T' });
    const s = latin1(bytes);
    const want = [0xe5, 0x20, 0xe4, 0x20, 0xf6, 0x20, 0xe9, 0x20, 0x93, 0x20, 0x94, 0x20, 0x96, 0x20, 0x97];
    expect(s).toContain(String.fromCharCode(...want));
    expect(winAnsiByte('€'.codePointAt(0)!)).toBe(0x80);
    expect(winAnsiByte('’'.codePointAt(0)!)).toBe(0x92);
  });

  it('a character outside WinAnsi is written as ?, one for each code point', () => {
    expect(winAnsiByte(0x263a)).toBeNull();
    expect(winAnsiByte(0x1f600)).toBeNull();
    const p = parsePdf(buildPdf([page({ x: 0, y: 10, text: 'a☺b😀c' })], { title: 'T' }));
    expect(shown(p.streams[0]!)[0]!.text).toBe('a?b?c');
  });

  it('a tab is a space', () => {
    const p = parsePdf(buildPdf([page({ x: 0, y: 10, text: 'a\tb' })], { title: 'T' }));
    expect(shown(p.streams[0]!)[0]!.text).toBe('a b');
  });

  it('picks the font of each text, and draws an underline as a line under the text', () => {
    const p = parsePdf(
      buildPdf(
        [
          page(
            { x: 0, y: 10, text: 'plain' },
            { x: 0, y: 22, text: 'bold', font: 'Courier-Bold' },
            { x: 0, y: 34, text: 'slant', font: 'Courier-Oblique' },
            { x: 0, y: 46, text: 'both', font: 'Courier-BoldOblique' },
            { x: 72, y: 58, text: 'under', underline: true },
          ),
        ],
        { title: 'T' },
      ),
    );
    expect(shown(p.streams[0]!).map((s) => [s.text, s.font])).toEqual([
      ['plain', 'F1'],
      ['bold', 'F2'],
      ['slant', 'F3'],
      ['both', 'F4'],
      ['under', 'F1'],
    ]);
    // 5 characters at 7.2 pt: from x 72 to 108, a little below the baseline
    expect(p.streams[0]).toMatch(/72 732\.5 m 108 732\.5 l S/);
    expect(p.streams[0]!.match(/ l S/g)).toHaveLength(1);
    const fonts = (n: number) => /\/F1 (\d+) 0 R \/F2 (\d+) 0 R \/F3 (\d+) 0 R \/F4 (\d+) 0 R/.exec(latin1(buildPdf([page()], { title: 'T' })))![n]!;
    expect(fonts(1)).not.toBe(fonts(2));
  });

  it('/Info carries Title and Author (and no Author when none is given)', () => {
    const hex = (s: string) => `<FEFF${[...s].map((c) => c.charCodeAt(0).toString(16).padStart(4, '0').toUpperCase()).join('')}>`;
    const withAuthor = latin1(buildPdf([page()], { title: 'Harbour Lights – Å', author: 'Mara Quill' }));
    expect(withAuthor).toContain(`/Title ${hex('Harbour Lights – Å')}`);
    expect(withAuthor).toContain(`/Author ${hex('Mara Quill')}`);
    expect(withAuthor).toMatch(/\/Info \d+ 0 R/);
    expect(latin1(buildPdf([page()], { title: 'T' }))).not.toContain('/Author');
  });

  it('writes a page with no text, and no pages at all, as a valid file', () => {
    parsePdf(buildPdf([page()], { title: 'T' }));
    expect(parsePdf(buildPdf([], { title: 'T' })).streams).toHaveLength(0);
  });
});
