// The browser half of src/project/imageIntake.ts (preflight F6): jsdom has no canvas, so decoding,
// turning, scaling, transparency and the removal of every kind of metadata are proved here, in
// Chromium, on the fixture files made by scripts/make-picture-fixtures.mjs. The module is bundled
// on its own and run in a blank page, exactly as the app runs it.
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const FIXTURES = fileURLToPath(new URL('fixtures/pictures', import.meta.url));
/** Every text the fixtures carry in their metadata (see the script). */
const MARKERS = ['InkLeakCameraMake', 'InkLeakCameraModel', 'InkLeakDescription', 'InkLeakXmp', 'InkLeakComment', 'AvifLeakMarkerCam'];
/** The GPS latitude seconds 1234/100 as two big-endian TIFF numbers. */
const GPS_SECONDS = Buffer.from([0, 0, 4, 210, 0, 0, 0, 100]);

let bundle = '';

test.beforeAll(async () => {
  const out = await build({
    configFile: false,
    logLevel: 'silent',
    build: { write: false, minify: false, lib: { entry: fileURLToPath(new URL('../src/project/imageIntake.ts', import.meta.url)), formats: ['iife'], name: 'Intake' } },
  });
  const first = (Array.isArray(out) ? out[0] : out) as { output: { code: string }[] };
  bundle = first.output[0]!.code;
});

async function blank(page: Page) {
  await page.setContent('<!doctype html><title>intake</title>');
  await page.addScriptTag({ content: bundle });
}

type Outcome = { ext: string; width: number; height: number; bytes: Buffer } | { reason: string; message: string };

async function intake(page: Page, bytes: Buffer, kind: 'scene' | 'cover' = 'scene'): Promise<Outcome> {
  const r = await page.evaluate(
    async ({ b64, kind: k }) => {
      const data = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const I = (window as unknown as { Intake: typeof import('../src/project/imageIntake') }).Intake;
      try {
        const out = await I.intake(new Blob([data]), k);
        let s = '';
        for (const byte of out.bytes) s += String.fromCharCode(byte);
        return { ok: true as const, ext: out.ext as string, width: out.width, height: out.height, b64: btoa(s) };
      } catch (e) {
        return { ok: false as const, reason: (e as { reason?: string }).reason ?? 'thrown', message: (e as Error).message };
      }
    },
    { b64: bytes.toString('base64'), kind },
  );
  return r.ok ? { ext: r.ext, width: r.width, height: r.height, bytes: Buffer.from(r.b64, 'base64') } : { reason: r.reason, message: r.message };
}

function stored(o: Outcome) {
  if (!('bytes' in o)) throw new Error(`Refused: ${o.message}`);
  return o;
}

/** The colour at (x, y) of stored bytes, decoded by the browser. */
async function pixel(page: Page, bytes: Buffer, x: number, y: number): Promise<number[]> {
  return page.evaluate(
    async ({ b64, x: px, y: py }) => {
      const data = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const bmp = await createImageBitmap(new Blob([data]));
      const c = new OffscreenCanvas(bmp.width, bmp.height);
      const ctx = c.getContext('2d')!;
      ctx.drawImage(bmp, 0, 0);
      return [...ctx.getImageData(px, py, 1, 1).data];
    },
    { b64: bytes.toString('base64'), x, y },
  );
}

const near = (got: number[], want: number[]) => got.every((v, i) => Math.abs(v - want[i]!) <= 40);

/** No trace of the fixtures' metadata: no marker text, no EXIF block, no GPS numbers. */
function expectNoMetadata(bytes: Buffer) {
  const latin = bytes.toString('latin1');
  for (const m of MARKERS) expect(latin, m).not.toContain(m);
  expect(latin).not.toContain('Exif');
  expect(latin).not.toContain('MM\0*');
  expect(latin).not.toContain('II*\0');
  expect(latin).not.toContain('xmpmeta');
  expect(bytes.includes(GPS_SECONDS)).toBe(false);
}

/** The segments of a JPEG before its picture data. */
function jpegMarkers(bytes: Buffer): number[] {
  const markers: number[] = [];
  let at = 2;
  while (at + 4 <= bytes.length && bytes[at] === 0xff) {
    const m = bytes[at + 1]!;
    markers.push(m);
    if (m === 0xda) break;
    at += 2 + bytes.readUInt16BE(at + 2);
  }
  return markers;
}

function pngChunks(bytes: Buffer): string[] {
  const chunks: string[] = [];
  let at = 8;
  while (at + 8 <= bytes.length) {
    const len = bytes.readUInt32BE(at);
    chunks.push(bytes.toString('latin1', at + 4, at + 8));
    at += 12 + len;
  }
  return chunks;
}

const fixture = (name: string) => readFileSync(resolve(FIXTURES, name));

test.describe('bringing a picture in, in the browser', () => {
  test.beforeEach(async ({ page }) => blank(page));

  test('a camera JPEG: turned the right way up, and no location or camera details survive', async ({ page }) => {
    const input = fixture('camera-gps.jpg');
    // The fixture really carries them.
    expect(input.toString('latin1')).toContain('InkLeakCameraMake');
    expect(input.includes(GPS_SECONDS)).toBe(true);

    const out = stored(await intake(page, input));
    expect(out).toMatchObject({ ext: 'jpg', width: 20, height: 40 });
    expectNoMetadata(out.bytes);
    // Only the picture's own segments: no APP1 (EXIF, XMP) and no comment; the one APP2 the
    // browser writes is its own colour profile.
    const markers = jpegMarkers(out.bytes);
    expect(markers.filter((m) => (m >= 0xe1 && m <= 0xef) || m === 0xfe)).toEqual(markers.includes(0xe2) ? [0xe2] : []);
    if (markers.includes(0xe2)) expect(out.bytes.toString('latin1')).toContain('ICC_PROFILE');
    // Orientation 6 is applied: what was the left (red) is now the top.
    expect(near(await pixel(page, out.bytes, 10, 5), [255, 0, 0, 255])).toBe(true);
    expect(near(await pixel(page, out.bytes, 10, 35), [0, 0, 255, 255])).toBe(true);
  });

  test('a PNG with transparency stays PNG and keeps it; its eXIf and text chunks are gone', async ({ page }) => {
    const input = fixture('transparent-gps.png');
    expect(pngChunks(input)).toEqual(expect.arrayContaining(['eXIf', 'tEXt']));
    const out = stored(await intake(page, input));
    expect(out).toMatchObject({ ext: 'png', width: 40, height: 20 });
    expectNoMetadata(out.bytes);
    for (const c of ['eXIf', 'tEXt', 'iTXt', 'zTXt', 'tIME']) expect(pngChunks(out.bytes)).not.toContain(c);
    expect((await pixel(page, out.bytes, 5, 5))[3]).toBe(0);
    expect(near(await pixel(page, out.bytes, 35, 5), [0, 0, 255, 255])).toBe(true);
  });

  test('WebP, the first frame of a GIF and AVIF come in as JPEG, without their metadata', async ({ page }) => {
    for (const name of ['gps.webp', 'animated.gif', 'exif.avif']) {
      const out = stored(await intake(page, fixture(name)));
      expect(out, name).toMatchObject({ ext: 'jpg', width: 40, height: 20 });
      expectNoMetadata(out.bytes);
      expect(near(await pixel(page, out.bytes, 5, 10), [255, 0, 0, 255]), name).toBe(true);
      expect(near(await pixel(page, out.bytes, 35, 10), [0, 0, 255, 255]), name).toBe(true);
    }
  });

  test('an SVG named like a PNG, and a file the browser cannot decode, are refused', async ({ page }) => {
    for (const name of ['drawing.png', 'broken.heic']) {
      expect(await intake(page, fixture(name)), name).toEqual({
        reason: 'not-a-picture',
        message: 'This file is not a picture Inkcomplete can use. Try a JPEG or PNG.',
      });
    }
  });

  test('a large picture is scaled to 2,400 px, a cover to 3,000 px, and stored in at most 4,000,000 bytes', async ({ page }) => {
    // Noise does not compress: at 3,000 px a JPEG of it is over the byte limit.
    const big = await page.evaluate(async () => {
      const c = new OffscreenCanvas(3600, 3000);
      const ctx = c.getContext('2d')!;
      const img = ctx.createImageData(3600, 3000);
      for (let i = 0; i < img.data.length; i++) img.data[i] = i % 4 === 3 ? 255 : (Math.random() * 256) | 0;
      ctx.putImageData(img, 0, 0);
      const blob = await c.convertToBlob({ type: 'image/png' });
      let s = '';
      for (const b of new Uint8Array(await blob.arrayBuffer())) s += String.fromCharCode(b);
      return btoa(s);
    });
    const input = Buffer.from(big, 'base64');
    const scene = stored(await intake(page, input, 'scene'));
    expect(scene).toMatchObject({ ext: 'jpg', width: 2400, height: 2000 });
    expect(scene.bytes.length).toBeLessThanOrEqual(4_000_000);
    const cover = stored(await intake(page, input, 'cover'));
    expect(cover.ext).toBe('jpg');
    expect(cover.bytes.length).toBeLessThanOrEqual(4_000_000);
    // Scaled below 3,000 px by the byte limit: 15% at a time.
    expect([2550, 2167, 1841]).toContain(cover.width);
    expect(cover.width / cover.height).toBeCloseTo(1.2, 2);
    // A smooth picture fits at full size.
    const smooth = await page.evaluate(async () => {
      const c = new OffscreenCanvas(4800, 1200);
      const ctx = c.getContext('2d')!;
      const g = ctx.createLinearGradient(0, 0, 4800, 0);
      g.addColorStop(0, '#204060');
      g.addColorStop(1, '#e0c080');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 4800, 1200);
      const blob = await c.convertToBlob({ type: 'image/png' });
      let s = '';
      for (const b of new Uint8Array(await blob.arrayBuffer())) s += String.fromCharCode(b);
      return btoa(s);
    });
    expect(stored(await intake(page, Buffer.from(smooth, 'base64')))).toMatchObject({ ext: 'jpg', width: 2400, height: 600 });
    expect(stored(await intake(page, Buffer.from(smooth, 'base64'), 'cover'))).toMatchObject({ width: 3000, height: 750 });
  });

  test('a picture over 40 megapixels is refused before the browser decodes it', async ({ page }) => {
    // Only a header: a PNG that says 8000 x 6000. Decoding it would fail; it is never tried.
    const header = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0x1f, 0x40, 0, 0, 0x17, 0x70, 8, 6, 0, 0, 0, 0, 0, 0, 0]);
    expect(await intake(page, header)).toEqual({ reason: 'too-large-to-open', message: 'This picture is too large to open in the browser.' });
  });
});
