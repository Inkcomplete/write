// Generates e2e/fixtures/pictures/: small picture files that carry location data and camera details,
// for the browser tests of src/project/imageIntake.ts (e2e/pictureIntake.spec.ts, preflight F6).
// Run: node scripts/make-picture-fixtures.mjs   (set PW_CHROMIUM_PATH to use a given Chromium)
//
// Every picture is 40 x 20 pixels as stored: the left half red, the right half blue (a GIF's second
// frame is all green). The plain pixels are encoded by Chromium's own canvas; this script then adds
// the metadata a camera or phone writes, so that the tests can prove none of it survives:
// - an EXIF block (big-endian TIFF) with Make, Model, ImageDescription, Orientation and a GPS
//   directory (latitude 59° 20' 12.34" N, longitude 18° 4' 56.78" E);
// - for JPEG also an XMP packet and a comment; for PNG a tEXt chunk; for GIF a comment extension.
// Each text is a marker (MARKERS below) that the tests look for in the stored bytes.
import { chromium } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32 } from 'node:zlib';

const MARKERS = ['InkLeakCameraMake', 'InkLeakCameraModel', 'InkLeakDescription', 'InkLeakXmp', 'InkLeakComment'];

const out = resolve(dirname(fileURLToPath(import.meta.url)), '../e2e/fixtures/pictures');
mkdirSync(out, { recursive: true });

// ---- EXIF ----------------------------------------------------------------------------------------

/** A big-endian TIFF block: IFD0 (Make, Model, ImageDescription, Orientation, GPS pointer) and a GPS IFD. */
function exifTiff(orientation) {
  const ascii = (s) => [...Buffer.from(`${s}\0`, 'latin1')];
  const ifd0 = [
    [0x010e, 2, ascii(MARKERS[2])],
    [0x010f, 2, ascii(MARKERS[0])],
    [0x0110, 2, ascii(MARKERS[1])],
    [0x0112, 3, [0, orientation]],
    [0x8825, 4, null], // GPS IFD pointer, filled in below
  ];
  const rational = (n, d) => [...u32(n), ...u32(d)];
  const gps = [
    [0x0000, 1, [2, 3, 0, 0]], // GPSVersionID
    [0x0001, 2, ascii('N')],
    [0x0002, 5, [...rational(59, 1), ...rational(20, 1), ...rational(1234, 100)]],
    [0x0003, 2, ascii('E')],
    [0x0004, 5, [...rational(18, 1), ...rational(4, 1), ...rational(5678, 100)]],
  ];
  const size = (t) => ({ 1: 1, 2: 1, 3: 2, 4: 4, 5: 8 })[t];
  const count = (t, v) => (v === null ? 1 : v.length / size(t));
  const bytes = [];
  const header = [0x4d, 0x4d, 0, 42, ...u32(8)];
  bytes.push(...header);
  // IFD0 at 8; its out-of-line values after it; then the GPS IFD and its values.
  const ifdLength = (entries) => 2 + entries.length * 12 + 4;
  const dataLength = (entries) => entries.reduce((n, [, t, v]) => n + (v && v.length > 4 ? v.length + (v.length % 2) : 0), 0);
  const gpsAt = 8 + ifdLength(ifd0) + dataLength(ifd0);
  const write = (entries, at) => {
    let data = at + ifdLength(entries);
    const table = [...u16(entries.length)];
    const extra = [];
    for (const [tag, type, v] of entries) {
      table.push(...u16(tag), ...u16(type), ...u32(count(type, v)));
      if (v === null) table.push(...u32(gpsAt));
      else if (v.length <= 4) table.push(...v, ...new Array(4 - v.length).fill(0));
      else {
        table.push(...u32(data));
        extra.push(...v, ...(v.length % 2 ? [0] : []));
        data += v.length + (v.length % 2);
      }
    }
    table.push(...u32(0));
    return [...table, ...extra];
  };
  bytes.push(...write(ifd0, 8));
  bytes.push(...write(gps, gpsAt));
  return Buffer.from(bytes);
}

function u16(n) {
  return [(n >> 8) & 255, n & 255];
}
function u32(n) {
  return [(n >>> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255];
}

// ---- Containers ----------------------------------------------------------------------------------

function jpegSegment(marker, payload) {
  const len = payload.length + 2;
  return Buffer.concat([Buffer.from([0xff, marker, (len >> 8) & 255, len & 255]), payload]);
}

/** A JPEG with an EXIF APP1, an XMP APP1 and a comment right after its start marker. */
function jpegWithMetadata(jpeg, orientation) {
  const exif = jpegSegment(0xe1, Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), exifTiff(orientation)]));
  const xmp = jpegSegment(
    0xe1,
    Buffer.from(`http://ns.adobe.com/xap/1.0/\0<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:Description>${MARKERS[3]}</rdf:Description></x:xmpmeta>`, 'latin1'),
  );
  const comment = jpegSegment(0xfe, Buffer.from(MARKERS[4], 'latin1'));
  return Buffer.concat([jpeg.subarray(0, 2), exif, xmp, comment, jpeg.subarray(2)]);
}

function pngChunk(type, data) {
  const typed = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(typed) >>> 0);
  return Buffer.concat([len, typed, crc]);
}

/** A PNG with an eXIf chunk and a tEXt comment after its header chunk. */
function pngWithMetadata(png) {
  const afterIhdr = 8 + 12 + 13;
  return Buffer.concat([
    png.subarray(0, afterIhdr),
    pngChunk('eXIf', exifTiff(1)),
    pngChunk('tEXt', Buffer.from(`Comment\0${MARKERS[4]}`, 'latin1')),
    png.subarray(afterIhdr),
  ]);
}

/** A WebP made extended (VP8X) so that it can carry an EXIF chunk after the picture. */
function webpWithMetadata(webp, width, height) {
  const riffChunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32LE(data.length);
    return Buffer.concat([Buffer.from(type, 'latin1'), len, data, data.length % 2 ? Buffer.from([0]) : Buffer.alloc(0)]);
  };
  let head;
  let image;
  if (webp.subarray(12, 16).toString('latin1') === 'VP8X') {
    // Already extended (Chromium adds a colour profile): mark EXIF present in its flags.
    head = Buffer.from(webp.subarray(12, 30));
    head[8] |= 0x08;
    image = webp.subarray(30);
  } else {
    const vp8x = Buffer.alloc(10);
    vp8x[0] = 0x08; // EXIF present
    vp8x.writeUIntLE(width - 1, 4, 3);
    vp8x.writeUIntLE(height - 1, 7, 3);
    head = riffChunk('VP8X', vp8x);
    image = webp.subarray(12); // the VP8 or VP8L chunk
  }
  const body = Buffer.concat([Buffer.from('WEBP', 'latin1'), head, image, riffChunk('EXIF', exifTiff(1))]);
  const size = Buffer.alloc(4);
  size.writeUInt32LE(body.length);
  return Buffer.concat([Buffer.from('RIFF', 'latin1'), size, body]);
}

/**
 * A GIF of two frames (red|blue, then green), 4-colour palette, with a comment extension. The image
 * data uses LZW codes of 3 bits, with a clear code after every two pixels so the code size never grows.
 */
function gifAnimated() {
  const w = 40;
  const h = 20;
  const palette = [255, 0, 0, 0, 0, 255, 0, 255, 0, 0, 0, 0]; // red, blue, green, black
  const frame = (pixel) => {
    const codes = [];
    let n = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (n % 2 === 0) codes.push(4); // clear
        codes.push(pixel(x, y));
        n++;
      }
    }
    codes.push(5); // end of information
    const data = [];
    let acc = 0;
    let bits = 0;
    for (const c of codes) {
      acc |= c << bits;
      bits += 3;
      while (bits >= 8) {
        data.push(acc & 255);
        acc >>= 8;
        bits -= 8;
      }
    }
    if (bits) data.push(acc & 255);
    const blocks = [];
    for (let i = 0; i < data.length; i += 255) blocks.push(Math.min(255, data.length - i), ...data.slice(i, i + 255));
    return [
      0x21, 0xf9, 4, 0, 50, 0, 0, 0, // graphic control: 0.5 s
      0x2c, 0, 0, 0, 0, w, 0, h, 0, 0, // image descriptor, no local palette
      2, ...blocks, 0,
    ];
  };
  const comment = [0x21, 0xfe, MARKERS[4].length, ...Buffer.from(MARKERS[4], 'latin1'), 0];
  const loop = [0x21, 0xff, 11, ...Buffer.from('NETSCAPE2.0', 'latin1'), 3, 1, 0, 0, 0];
  return Buffer.from([
    ...Buffer.from('GIF89a', 'latin1'), w, 0, h, 0, 0xf1, 0, 0, ...palette,
    ...loop, ...comment,
    ...frame((x) => (x < 20 ? 0 : 1)),
    ...frame(() => 2),
    0x3b,
  ]);
}

// Made once with Pillow 13 (40 x 20, red | blue, EXIF Make "AvifLeakMarkerCam"): AVIF has no canvas
// encoder in Chromium.
const AVIF_BASE64 =
  'AAAAIGZ0eXBhdmlmAAAAAGF2aWZtaWYxbWlhZk1BMUIAAAEsbWV0YQAAAAAAAAAhaGRscgAAAAAAAAAAcGljdAAAAAAAAAAAAAAAAAAAAAAOcGl0bQAAAAAAAQAAACxpbG9jAAAAAEQAAAIAAQAAAAEAAAGKAAAAXAACAAAAAQAAAVQAAAA2AAAAQWlpbmYAAAAAAAIAAAAaaW5mZQIAAAAAAQAAYXYwMUNvbG9yAAAAABlpbmZlAgAAAAACAABFeGlmRXhpZgAAAAAaaXJlZgAAAAAAAAAOY2RzYwACAAEAAQAAAGppcHJwAAAAS2lwY28AAAAUaXNwZQAAAAAAAAAoAAAAFAAAABBwaXhpAAAAAAMICAgAAAAMYXYxQ4EADAAAAAATY29scm5jbHgAAQANAAaAAAAAF2lwbWEAAAAAAAAAAQABBAECgwQAAACabWRhdAAAAAZFeGlmAABNTQAqAAAACAABAQ8AAgAAABIAAAAaAAAAAEF2aWZMZWFrTWFya2VyQ2FtABIACgkYFSebRAQ0GhAyTRIH9/apAIIIPkAAAPHlnYAy/05bmVE7i90oYfCeWp3PUYHRxkUeJAz9x4kmsPugRu+Rb/G3NRsSoktap0Isa/7S4DPjTFLNzyQyzK0w';

// ---- The plain pixels, from Chromium's canvas ------------------------------------------------------

const browser = await chromium.launch(process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : {});
const page = await browser.newPage();
const encoded = await page.evaluate(async () => {
  const draw = (transparent) => {
    const c = document.createElement('canvas');
    c.width = 40;
    c.height = 20;
    const ctx = c.getContext('2d');
    ctx.fillStyle = transparent ? 'rgba(0,0,0,0)' : '#ff0000';
    if (transparent) ctx.clearRect(0, 0, 20, 20);
    else ctx.fillRect(0, 0, 20, 20);
    ctx.fillStyle = '#0000ff';
    ctx.fillRect(20, 0, 20, 20);
    return c;
  };
  const b64 = (c, type, q) => c.toDataURL(type, q).split(',')[1];
  return {
    jpeg: b64(draw(false), 'image/jpeg', 0.95),
    png: b64(draw(true), 'image/png'),
    webp: b64(draw(false), 'image/webp', 0.95),
  };
});
await browser.close();
const raw = (b64) => Buffer.from(b64, 'base64');

const files = {
  // Orientation 6: shown turned a quarter clockwise, so 20 x 40 with red on top.
  'camera-gps.jpg': jpegWithMetadata(raw(encoded.jpeg), 6),
  'transparent-gps.png': pngWithMetadata(raw(encoded.png)),
  'gps.webp': webpWithMetadata(raw(encoded.webp), 40, 20),
  'animated.gif': gifAnimated(),
  'exif.avif': raw(AVIF_BASE64),
  // An HEIC file's first bytes with no picture after them: this browser cannot decode it.
  'broken.heic': Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypheic\0\0\0\0mif1heic', 'latin1')]),
  // An SVG under a picture's name.
  'drawing.png': Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20" fill="red"/></svg>'),
};
for (const [name, bytes] of Object.entries(files)) writeFileSync(resolve(out, name), bytes);
console.log(`Wrote ${Object.keys(files).length} files to ${out}`);
