import { describe, expect, it } from 'vitest';
import { docToMd, mdToDoc } from '../editor/markdown';
import {
  isPictureLine,
  parsePictureLine,
  pictureLinesIn,
  pictureExtOfBytes,
  pictureSizeOfBytes,
  pictureText,
  pictureTextForClaude,
  usesPicture,
  writePictureLine,
  type PictureLine,
} from './pictures';

const ID = 'abcdefghij12';
const ID2 = 'zzzzzzzzzzz9';

describe('the picture line (preflight F3)', () => {
  it('reads the two shapes: without and with a caption', () => {
    expect(parsePictureLine(`![A heron](images/${ID}.jpg)`)).toEqual({ description: 'A heron', id: ID, ext: 'jpg' });
    expect(parsePictureLine(`![A heron](images/${ID}.png "At dawn")`)).toEqual({ description: 'A heron', id: ID, ext: 'png', caption: 'At dawn' });
    expect(parsePictureLine(`![](images/${ID}.jpg)`)).toEqual({ description: '', id: ID, ext: 'jpg' });
  });

  it('takes the last ](images/… on the line, so ], ) and " need no escape', () => {
    expect(parsePictureLine(`![a ] b ) c " d](images/${ID}.jpg "e ] f ) g " h")`)).toEqual({
      description: 'a ] b ) c " d',
      id: ID,
      ext: 'jpg',
      caption: 'e ] f ) g " h',
    });
    expect(parsePictureLine(`![x](images/${ID2}.jpg)](images/${ID}.png)`)).toEqual({ description: `x](images/${ID2}.jpg)`, id: ID, ext: 'png' });
  });

  it('reads backslash escapes as the editor does', () => {
    expect(parsePictureLine(`![a \\* b \\_ c \\\\ d](images/${ID}.jpg "\\*e\\*")`)).toEqual({ description: 'a * b _ c \\ d', id: ID, ext: 'jpg', caption: '*e*' });
  });

  it('anything not exactly that shape is not a picture', () => {
    for (const line of [
      `![d](https://example.com/x.jpg)`,
      `![d](images/${ID}.webp)`,
      `![d](images/${ID}.gif)`,
      `![d](images/ABCDEFGHIJ12.jpg)`,
      `![d](images/abc.jpg)`,
      `![d](images/sub/${ID}.jpg)`,
      `![d](trash/${ID}.jpg)`,
      `![d](../images/${ID}.jpg)`,
      ` ![d](images/${ID}.jpg)`,
      `![d](images/${ID}.jpg) `,
      `Before ![d](images/${ID}.jpg)`,
      `![d](images/${ID}.jpg) after`,
      `\\![d](images/${ID}.jpg)`,
      `[d](images/${ID}.jpg)`,
      `![d](images/${ID}.jpg 'c')`,
      `![d](images/${ID}.jpg "c"`,
      `![d\nx](images/${ID}.jpg)`,
    ]) {
      expect(parsePictureLine(line), line).toBeNull();
      expect(isPictureLine(line), line).toBe(false);
    }
  });

  it('writes a line, escaping only \\, * and _', () => {
    expect(writePictureLine({ description: 'A heron', id: ID, ext: 'jpg' })).toBe(`![A heron](images/${ID}.jpg)`);
    expect(writePictureLine({ description: 'a*b_c\\d [x] "y" #z', id: ID, ext: 'png', caption: 'c*' })).toBe(
      `![a\\*b\\_c\\\\d [x] "y" #z](images/${ID}.png "c\\*")`,
    );
    expect(writePictureLine({ description: '#first', id: ID, ext: 'jpg' })).toBe(`![#first](images/${ID}.jpg)`);
  });

  it('writes the description and caption on one line, trimmed; an empty caption is left out', () => {
    expect(writePictureLine({ description: '  two\nlines\r\nhere\t ', id: ID, ext: 'jpg', caption: '   ' })).toBe(`![two lines here](images/${ID}.jpg)`);
  });

  it('refuses an id or extension that is not a picture’s', () => {
    expect(() => writePictureLine({ description: '', id: 'ABC', ext: 'jpg' })).toThrow();
    expect(() => writePictureLine({ description: '', id: ID, ext: 'webp' as never })).toThrow();
  });

  it('a caption holding ](images/<id>.<ext> " cannot steal the line: written so it reads back', () => {
    const p: PictureLine = { description: 'd', id: ID, ext: 'jpg', caption: `zz](images/${ID2}.png "y` };
    const line = writePictureLine(p);
    expect(parsePictureLine(line)).toEqual({ ...p, caption: `zz] (images/${ID2}.png "y` });
  });

  it('round trips, and survives the editor as deployed before pictures, for any description and caption', () => {
    const alphabet = ['a', 'Z', ' ', '\\', '*', '_', '[', ']', '(', ')', '"', '#', '!', '`', '~', 'é', '😀', ':', 'images/', `](images/${ID2}.jpg`, ' "', '")', '**', '__'];
    let seed = 7;
    const rand = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % n;
    };
    const text = () => Array.from({ length: rand(12) }, () => alphabet[rand(alphabet.length)]).join('');
    for (let i = 0; i < 2000; i++) {
      const p: PictureLine = { description: text(), id: ID, ext: i % 2 ? 'jpg' : 'png', ...(i % 3 ? { caption: text() } : {}) };
      const line = writePictureLine(p);
      const back = parsePictureLine(line);
      expect(back, line).not.toBeNull();
      expect(writePictureLine(back!), line).toBe(line);
      expect(docToMd(mdToDoc(line)), line).toBe(line);
    }
  });

  it('a line separator in a description or caption (U+2028, U+2029, U+0085, CR, LF) is a line break: one space, and the line still reads', () => {
    const breaks = ['\u2028', '\u2029', '\u0085', '\r', '\n', '\r\n'];
    for (const br of breaks) {
      expect(pictureText(`a ${br} b`), JSON.stringify(br)).toBe('a b');
      const line = writePictureLine({ description: `a${br}b`, id: ID, ext: 'jpg', caption: `c${br}${br}d` });
      expect(line).toBe(`![a b](images/${ID}.jpg "c d")`);
      expect(parsePictureLine(line)).toEqual({ description: 'a b', id: ID, ext: 'jpg', caption: 'c d' });
    }
    const alphabet = ['a', ' ', '\\', '*', ']', '"', ...breaks, `](images/${ID2}.jpg`];
    let seed = 11;
    const rand = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % n;
    };
    const text = () => Array.from({ length: rand(10) }, () => alphabet[rand(alphabet.length)]).join('');
    for (let i = 0; i < 2000; i++) {
      const line = writePictureLine({ description: text(), id: ID, ext: 'png', ...(i % 3 ? { caption: text() } : {}) });
      const back = parsePictureLine(line);
      expect(back, JSON.stringify(line)).not.toBeNull();
      expect(writePictureLine(back!), JSON.stringify(line)).toBe(line);
      expect(docToMd(mdToDoc(line)), JSON.stringify(line)).toBe(line);
      expect(pictureTextForClaude(line), JSON.stringify(line)).not.toContain(ID);
    }
  });
});

describe('picture lines in a text', () => {
  const body = [
    'A first paragraph.',
    '',
    `![A heron](images/${ID}.jpg "At dawn")`,
    '',
    `![](images/${ID2}.png)`,
    '',
    'Text right before',
    `![not alone](images/${ID}.jpg)`,
    '',
    `\\![typed](images/${ID}.jpg)`,
  ].join('\n');

  it('finds only lines alone in their paragraph', () => {
    expect(pictureLinesIn(body)).toEqual([
      { description: 'A heron', id: ID, ext: 'jpg', caption: 'At dawn' },
      { description: '', id: ID2, ext: 'png' },
    ]);
    expect(pictureLinesIn(`![x](images/${ID}.jpg)\r\n\r\nend`)).toEqual([{ description: 'x', id: ID, ext: 'jpg' }]);
  });

  it('tells whether a text uses a picture (its id and extension)', () => {
    expect(usesPicture(body, ID, 'jpg')).toBe(true);
    expect(usesPicture(body, ID, 'png')).toBe(false);
    expect(usesPicture(body, ID2, 'png')).toBe(true);
    expect(usesPicture('no pictures', ID, 'jpg')).toBe(false);
  });

  it('gives Claude [picture: <description>] or [picture] in place of each picture line, and nothing else changes', () => {
    expect(pictureTextForClaude(body)).toBe(
      [
        'A first paragraph.',
        '',
        '[picture: A heron]',
        '',
        '[picture]',
        '',
        'Text right before',
        `![not alone](images/${ID}.jpg)`,
        '',
        `\\![typed](images/${ID}.jpg)`,
      ].join('\n'),
    );
    expect(pictureTextForClaude(`![a \\* b](images/${ID}.jpg "secret caption")`)).toBe('[picture: a * b]');
    expect(pictureTextForClaude('Plain text\n\nstays.')).toBe('Plain text\n\nstays.');
  });
});

describe('what bytes are', () => {
  it('tells JPEG and PNG by their first bytes, and nothing else', () => {
    expect(pictureExtOfBytes(new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0]))).toBe('jpg');
    expect(pictureExtOfBytes(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))).toBe('png');
    for (const b of [[], [0xff, 0xd8], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a], [0x52, 0x49, 0x46, 0x46], [0x47, 0x49, 0x46, 0x38]]) {
      expect(pictureExtOfBytes(new Uint8Array(b))).toBeNull();
    }
  });
});

describe('pictureSizeOfBytes', () => {
  const be = (n: number, len: number) => Array.from({ length: len }, (_, i) => (n >> (8 * (len - 1 - i))) & 0xff);
  it('reads a PNG’s width and height from its header', () => {
    const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...be(13, 4), 0x49, 0x48, 0x44, 0x52, ...be(640, 4), ...be(480, 4), 8, 6, 0, 0, 0]);
    expect(pictureSizeOfBytes(png)).toEqual({ width: 640, height: 480 });
  });
  it('reads a JPEG’s from its frame header, past the segments before it', () => {
    const app0 = [0xff, 0xe0, ...be(6, 2), 1, 2, 3, 4];
    const sof = (marker: number) => [0xff, marker, ...be(11, 2), 8, ...be(300, 2), ...be(1200, 2), 1, 1, 0x11, 0];
    expect(pictureSizeOfBytes(Uint8Array.from([0xff, 0xd8, ...app0, ...sof(0xc0)]))).toEqual({ width: 1200, height: 300 });
    expect(pictureSizeOfBytes(Uint8Array.from([0xff, 0xd8, ...app0, 0xff, 0xff, ...sof(0xc2)]))).toEqual({ width: 1200, height: 300 });
    // A Huffman table (C4) is not a frame header.
    expect(pictureSizeOfBytes(Uint8Array.from([0xff, 0xd8, 0xff, 0xc4, ...be(4, 2), 9, 9, ...sof(0xc1)]))).toEqual({ width: 1200, height: 300 });
  });
  it('gives null for bytes cut short or of no stored format, never throwing', () => {
    expect(pictureSizeOfBytes(new Uint8Array(0))).toBeNull();
    expect(pictureSizeOfBytes(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0xff, 0xff]))).toBeNull();
    expect(pictureSizeOfBytes(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]))).toBeNull();
    expect(pictureSizeOfBytes(Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24]))).toBeNull();
  });
});

describe('the parser on long and odd lines (3a review M1, M2)', () => {
  // The grammar as a regular expression: the reference the parser must agree with.
  const ORACLE = /^!\[(.*)\]\(images\/([a-z0-9]{12})\.(jpg|png)(?: "(.*)")?\)$/;
  const unescape = (s: string) => s.replace(/\\([!-/:-@[-`{-~])/g, '$1');
  const oracle = (line: string): PictureLine | null => {
    const m = ORACLE.exec(line);
    if (!m) return null;
    const out: PictureLine = { description: unescape(m[1]!), id: m[2]!, ext: m[3] as 'jpg' | 'png' };
    if (m[4] !== undefined) out.caption = unescape(m[4]);
    return out;
  };

  it('reads every line exactly as the grammar does', () => {
    const pieces = ['![', '](images/', `](images/${ID}.jpg`, `](images/${ID2}.png`, `${ID}.jpg`, ' "', '"', ')', ')', 'a', ']', '[', '\\*', '\\', ' ', ' ', '\n', '\r', ' ', 'images/'];
    let seed = 7;
    const next = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
    for (let n = 0; n < 20000; n++) {
      let line = next() < 0.8 ? '![' : '';
      const len = Math.floor(next() * 8);
      for (let i = 0; i < len; i++) line += pieces[Math.floor(next() * pieces.length)];
      if (next() < 0.5) line += next() < 0.5 ? `](images/${ID}.jpg)` : `](images/${ID}.png "c${pieces[Math.floor(next() * pieces.length)]}")`;
      expect(parsePictureLine(line), JSON.stringify(line)).toEqual(oracle(line));
      expect(isPictureLine(line)).toBe(oracle(line) !== null);
    }
  });

  it('takes time in proportion to the line, however hostile', () => {
    const unit = `](images/${ID}.jpg "`;
    const small = `![${unit.repeat(500)})`;
    expect(parsePictureLine(small)).toEqual(oracle(small));
    const huge = `![${unit.repeat(40000)})`; // about 1 MB
    const start = performance.now();
    parsePictureLine(huge);
    parsePictureLine(`![${unit.repeat(40000)}x)`);
    expect(performance.now() - start).toBeLessThan(250);
  });

  it('splits lines as the editor does: a lone CR ends a line too', () => {
    const text = `a\r\r![d](images/${ID}.jpg)\r\rb`;
    expect(pictureLinesIn(text)).toEqual([{ description: 'd', id: ID, ext: 'jpg' }]);
    expect(mdToDoc(text).content?.map((n) => n.type)).toEqual(['paragraph', 'picture', 'paragraph']);
    // Claude's form keeps every other byte, line ends included.
    expect(pictureTextForClaude(text)).toBe('a\r\r[picture: d]\r\rb');
    expect(pictureTextForClaude(`x\r\n\r\n![d](images/${ID}.jpg)\r\n`)).toBe('x\r\n\r\n[picture: d]\r\n');
    expect(pictureLinesIn(`a\r![d](images/${ID}.jpg)`)).toEqual([]);
  });
});
