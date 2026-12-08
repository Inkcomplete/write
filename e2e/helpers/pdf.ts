// Reads the few facts the print tests need from a PDF that Chromium made (step 9, preflight F9),
// with no PDF library: Chromium's PDF writer (Skia) writes every dictionary in plain text and only
// the streams compressed (Flate), so a regular expression finds the objects and Node's own zlib
// opens the streams.
// - pages, in reading order (the page tree from the catalogue), each with its MediaBox in points;
// - the fonts embedded: each FontDescriptor's /FontName without its subset prefix, and whether a
//   /FontFile2 or /FontFile3 is there;
// - the text of each page: each BT…ET block of the page's content stream, its glyph codes turned
//   back into letters through the font's /ToUnicode map. Chromium draws a line of text, a running
//   head or a page number as one such block, so a block is one line of the page;
// - whether the PDF holds a link (a /Link annotation or a /URI).
// It reads Chromium's PDFs only; anything it does not understand makes it throw, never guess.
import { inflateSync } from 'node:zlib';

interface PdfObject {
  dict: string;
  stream?: Buffer;
}

export interface PdfPage {
  /** Width and height in points (1/72 in), from the page's MediaBox. */
  width: number;
  height: number;
  /** The page's lines of text, in the order they are drawn. */
  lines: string[];
}

export interface PdfFacts {
  pages: PdfPage[];
  /** Every embedded font's name without its subset prefix, such as `Literata-Italic`. */
  fonts: string[];
  /** Whether every font descriptor carries an embedded font file. */
  allEmbedded: boolean;
  /** Whether any link (a /Link annotation or a /URI action) is in the file. */
  hasLinks: boolean;
}

function objects(pdf: Buffer): Map<number, PdfObject> {
  const text = pdf.toString('latin1');
  const out = new Map<number, PdfObject>();
  const head = /(\d+) 0 obj\s*/g;
  let m: RegExpExecArray | null;
  while ((m = head.exec(text))) {
    const start = m.index + m[0].length;
    const streamAt = text.indexOf('stream', start);
    const endAt = text.indexOf('endobj', start);
    if (endAt < 0) throw new Error(`object ${m[1]} has no endobj`);
    if (streamAt >= 0 && streamAt < endAt && text.slice(streamAt - 2, streamAt).includes('>')) {
      const dict = text.slice(start, streamAt);
      const length = /\/Length (\d+)( \d+ R)?/.exec(dict);
      if (!length || length[2]) throw new Error(`object ${m[1]}: a stream whose /Length is not a plain number`);
      let dataAt = streamAt + 'stream'.length;
      if (text[dataAt] === '\r') dataAt++;
      if (text[dataAt] === '\n') dataAt++;
      const raw = pdf.subarray(dataAt, dataAt + Number(length[1]));
      const stream = /\/Filter \/FlateDecode/.test(dict) ? inflateSync(raw) : Buffer.from(raw);
      out.set(Number(m[1]), { dict, stream });
      head.lastIndex = dataAt + Number(length[1]);
    } else {
      out.set(Number(m[1]), { dict: text.slice(start, endAt) });
      head.lastIndex = endAt;
    }
  }
  return out;
}

const ref = (dict: string, key: string): number | null => {
  const m = new RegExp(`/${key} (\\d+) 0 R`).exec(dict);
  return m ? Number(m[1]) : null;
};

/** The ToUnicode map of a font: glyph code (hex, 4 digits) → text. */
function toUnicode(cmap: string): Map<string, string> {
  const map = new Map<string, string>();
  const utf16 = (hex: string) => String.fromCharCode(...(hex.match(/.{4}/g) ?? []).map((h) => parseInt(h, 16)));
  for (const block of cmap.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const [, code, dst] of block[1]!.matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g)) map.set(code!.toUpperCase().padStart(4, '0'), utf16(dst!));
  }
  for (const block of cmap.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const [, lo, hi, dst] of block[1]!.matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g)) {
      const first = parseInt(dst!, 16);
      for (let c = parseInt(lo!, 16); c <= parseInt(hi!, 16); c++) {
        map.set(c.toString(16).toUpperCase().padStart(4, '0'), String.fromCharCode(first + c - parseInt(lo!, 16)));
      }
    }
    if (/\[/.test(block[1]!)) throw new Error('a ToUnicode range given as an array is not read here');
  }
  return map;
}

export function readPdf(pdf: Buffer): PdfFacts {
  if (pdf.subarray(0, 5).toString('latin1') !== '%PDF-') throw new Error('not a PDF');
  const objs = objects(pdf);
  const get = (n: number) => {
    const o = objs.get(n);
    if (!o) throw new Error(`object ${n} is missing`);
    return o;
  };
  const catalog = [...objs.values()].find((o) => /\/Type \/Catalog\b/.test(o.dict));
  if (!catalog) throw new Error('no catalogue');

  const cmaps = new Map<number, Map<string, string>>();
  const unicodeOf = (font: number) => {
    if (!cmaps.has(font)) {
      const dict = get(font).dict;
      if (!/\/Subtype \/Type0\b/.test(dict) || !/\/Encoding \/Identity-H\b/.test(dict)) throw new Error(`font ${font} is not a two-byte Identity-H font`);
      const tu = ref(dict, 'ToUnicode');
      if (tu === null) throw new Error(`font ${font} has no ToUnicode map`);
      cmaps.set(font, toUnicode(get(tu).stream!.toString('latin1')));
    }
    return cmaps.get(font)!;
  };

  const pages: PdfPage[] = [];
  const walk = (n: number, inherited: string) => {
    const { dict } = get(n);
    const box = /\/MediaBox \[([^\]]*)\]/.exec(dict)?.[1] ?? inherited;
    if (/\/Type \/Pages\b/.test(dict)) {
      const kids = /\/Kids \[([^\]]*)\]/.exec(dict)?.[1] ?? '';
      for (const [, k] of kids.matchAll(/(\d+) 0 R/g)) walk(Number(k), box);
      return;
    }
    if (!/\/Type \/Page\b/.test(dict)) throw new Error(`object ${n} in the page tree is not a page`);
    const [x0, y0, x1, y1] = box.trim().split(/\s+/).map(Number);
    const fonts = new Map<string, number>();
    const fontDict = /\/Font <<([^>]*)>>/.exec(dict)?.[1] ?? '';
    for (const [, name, num] of fontDict.matchAll(/\/(\S+) (\d+) 0 R/g)) fonts.set(name!, Number(num));
    const contents = /\/Contents \[([^\]]*)\]/.exec(dict)?.[1] ?? /\/Contents (\d+ 0 R)/.exec(dict)?.[1] ?? '';
    const lines: string[] = [];
    for (const [, c] of contents.matchAll(/(\d+) 0 R/g)) {
      const ops = get(Number(c)).stream!.toString('latin1');
      let font: number | null = null;
      let line: string | null = null;
      for (const t of ops.matchAll(/\bBT\b|\bET\b|\/(\S+) [\d.]+ Tf|<([0-9A-Fa-f]*)>\s*Tj|\[([^\]]*)\]\s*TJ|\(((?:\\.|[^\\)])*)\)\s*Tj/g)) {
        if (t[0] === 'BT') line = '';
        else if (t[0] === 'ET') {
          if (line) lines.push(line);
          line = null;
        } else if (t[1] !== undefined) {
          font = fonts.get(t[1]) ?? null;
          if (font === null) throw new Error(`a font ${t[1]} not in the page's resources`);
        } else if (t[4] !== undefined) throw new Error('a literal string in a content stream is not read here');
        else {
          const hexes = t[2] !== undefined ? [t[2]] : [...t[3]!.matchAll(/<([0-9A-Fa-f]*)>/g)].map((h) => h[1]!);
          const map = unicodeOf(font!);
          for (const hex of hexes) for (const code of hex.toUpperCase().match(/.{4}/g) ?? []) line += map.get(code) ?? '�';
        }
      }
    }
    pages.push({ width: x1! - x0!, height: y1! - y0!, lines });
  };
  const root = ref(catalog.dict, 'Pages');
  if (root === null) throw new Error('the catalogue names no page tree');
  walk(root, '');

  const descriptors = [...objs.values()].filter((o) => /\/Type \/FontDescriptor\b/.test(o.dict));
  const all = [...objs.values()].map((o) => o.dict).join('\n');
  return {
    pages,
    fonts: descriptors.map((d) => /\/FontName \/(?:[A-Z]{6}\+)?(\S+)/.exec(d.dict)?.[1] ?? '?'),
    allEmbedded: descriptors.length > 0 && descriptors.every((d) => /\/FontFile[23]? \d+ 0 R/.test(d.dict)),
    hasLinks: /\/Subtype \/Link\b|\/URI\b/.test(all),
  };
}
