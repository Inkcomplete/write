import { describe, expect, it, vi } from 'vitest';
import {
  fitWithin,
  hasRoom,
  headerSizeOf,
  intakeWith,
  LOCATION_REMOVED,
  PictureError,
  PICTURE_ERROR_SENTENCES,
  sourceTypeOf,
  type DecodedPicture,
  type IntakeDeps,
} from './imageIntake';

// ---- Small hand-made headers (the decode itself is the browser's; see e2e/pictures.spec.ts) ----

const bytes = (...parts: (number[] | string)[]): Uint8Array<ArrayBuffer> =>
  new Uint8Array(parts.flatMap((p) => (typeof p === 'string' ? [...p].map((c) => c.charCodeAt(0)) : p)));
const u16be = (n: number) => [(n >> 8) & 255, n & 255];
const u16le = (n: number) => [n & 255, (n >> 8) & 255];
const u24le = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255];
const u32be = (n: number) => [(n >>> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255];

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const png = (w: number, h: number) => bytes(PNG_SIG, u32be(13), 'IHDR', u32be(w), u32be(h), [8, 6, 0, 0, 0], [0, 0, 0, 0]);
/** SOI, an APP1 segment (EXIF in a real camera file), then a baseline frame header. */
const jpeg = (w: number, h: number) =>
  bytes([0xff, 0xd8], [0xff, 0xe1], u16be(8), 'Exif', [0, 0], [0xff, 0xc0], u16be(17), [8], u16be(h), u16be(w), [3]);
const gif = (w: number, h: number) => bytes('GIF89a', u16le(w), u16le(h), [0, 0, 0]);
const webpLossy = (w: number, h: number) => bytes('RIFF', [0, 0, 0, 0], 'WEBP', 'VP8 ', [10, 0, 0, 0], [0, 0, 0], [0x9d, 0x01, 0x2a], u16le(w), u16le(h));
const webpLossless = (w: number, h: number) => {
  const bits = (w - 1) | ((h - 1) << 14);
  return bytes('RIFF', [0, 0, 0, 0], 'WEBP', 'VP8L', [5, 0, 0, 0], [0x2f], [bits & 255, (bits >>> 8) & 255, (bits >>> 16) & 255, (bits >>> 24) & 255]);
};
const webpExtended = (w: number, h: number) => bytes('RIFF', [0, 0, 0, 0], 'WEBP', 'VP8X', [10, 0, 0, 0], [8, 0, 0, 0], u24le(w - 1), u24le(h - 1));
const ftyp = (major: string, ...compatible: string[]) => {
  const size = 16 + 4 * compatible.length;
  return bytes(u32be(size), 'ftyp', major, [0, 0, 0, 0], ...compatible);
};
const SVG = bytes('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>');

describe('the type of a file, from its first bytes (not its name)', () => {
  it('knows JPEG, PNG, GIF, WebP, HEIC and AVIF', () => {
    expect(sourceTypeOf(jpeg(10, 10))).toBe('jpeg');
    expect(sourceTypeOf(png(10, 10))).toBe('png');
    expect(sourceTypeOf(gif(10, 10))).toBe('gif');
    expect(sourceTypeOf(bytes('GIF87a', [1, 0, 1, 0]))).toBe('gif');
    expect(sourceTypeOf(webpLossy(10, 10))).toBe('webp');
    expect(sourceTypeOf(ftyp('heic', 'mif1', 'heic'))).toBe('heic');
    expect(sourceTypeOf(ftyp('mif1', 'mif1', 'heix'))).toBe('heic');
    expect(sourceTypeOf(ftyp('avif', 'mif1', 'avif'))).toBe('avif');
    expect(sourceTypeOf(ftyp('mif1', 'mif1', 'avif', 'miaf'))).toBe('avif');
  });

  it('refuses SVG, text, an MP4 and anything short or unknown', () => {
    expect(sourceTypeOf(SVG)).toBeNull();
    expect(sourceTypeOf(bytes('hello'))).toBeNull();
    expect(sourceTypeOf(ftyp('isom', 'isom', 'mp41'))).toBeNull();
    expect(sourceTypeOf(bytes([0xff, 0xd8]))).toBeNull();
    expect(sourceTypeOf(new Uint8Array())).toBeNull();
    expect(sourceTypeOf(bytes('RIFF', [0, 0, 0, 0], 'WAVE'))).toBeNull();
  });
});

describe('the size a file says it has, read from its header without decoding', () => {
  it('reads JPEG, PNG, GIF and the three kinds of WebP', () => {
    expect(headerSizeOf(jpeg(4000, 3000), 'jpeg')).toEqual({ width: 4000, height: 3000 });
    expect(headerSizeOf(png(640, 480), 'png')).toEqual({ width: 640, height: 480 });
    expect(headerSizeOf(gif(320, 200), 'gif')).toEqual({ width: 320, height: 200 });
    expect(headerSizeOf(webpLossy(1600, 900), 'webp')).toEqual({ width: 1600, height: 900 });
    expect(headerSizeOf(webpLossless(16383, 2), 'webp')).toEqual({ width: 16383, height: 2 });
    expect(headerSizeOf(webpExtended(9000, 7000), 'webp')).toEqual({ width: 9000, height: 7000 });
  });

  it('has none for HEIC, AVIF or a header cut short', () => {
    expect(headerSizeOf(ftyp('heic', 'heic'), 'heic')).toBeNull();
    expect(headerSizeOf(ftyp('avif', 'avif'), 'avif')).toBeNull();
    expect(headerSizeOf(jpeg(10, 10).subarray(0, 12), 'jpeg')).toBeNull();
    expect(headerSizeOf(gif(1, 1).subarray(0, 8), 'gif')).toBeNull();
    expect(headerSizeOf(webpLossy(1, 1).subarray(0, 24), 'webp')).toBeNull();
  });
});

describe('the stored size', () => {
  it('scales the longest side down to the limit, never up', () => {
    expect(fitWithin(4800, 3600, 2400)).toEqual({ width: 2400, height: 1800 });
    expect(fitWithin(3000, 6000, 2400)).toEqual({ width: 1200, height: 2400 });
    expect(fitWithin(800, 600, 2400)).toEqual({ width: 800, height: 600 });
    expect(fitWithin(9000, 3, 2400)).toEqual({ width: 2400, height: 1 });
  });
});

describe('the room check', () => {
  it('refuses when the picture would not fit with 10 MB to spare; with no estimate it lets the write try', () => {
    expect(hasRoom({ quota: 100_000_000, usage: 80_000_000 }, 4_000_000)).toBe(true);
    expect(hasRoom({ quota: 100_000_000, usage: 87_000_000 }, 4_000_000)).toBe(false);
    expect(hasRoom({ quota: 100_000_000, usage: 86_000_000 }, 4_000_000)).toBe(true);
    expect(hasRoom(null, 4_000_000)).toBe(true);
    expect(hasRoom({}, 4_000_000)).toBe(true);
  });
});

// ---- The whole intake, with the browser's decode and encode stood in for ----

const JPEG_OUT = (n: number) => {
  const b = new Uint8Array(n);
  b.set([0xff, 0xd8, 0xff, 0xe0]);
  return b;
};
const PNG_OUT = (n: number) => {
  const b = new Uint8Array(Math.max(n, 8));
  b.set(PNG_SIG);
  return b;
};

interface FakeOptions {
  width: number;
  height: number;
  transparent?: boolean;
  /** Bytes the encoder gives for a size. */
  sizeOf?: (w: number, h: number) => number;
  wrongType?: boolean;
  estimate?: { quota?: number; usage?: number } | null;
  decodeFails?: boolean;
}

function fakeDeps(o: FakeOptions) {
  const closed = vi.fn();
  const renders: { width: number; height: number; ext: string }[] = [];
  const decoded: DecodedPicture = { width: o.width, height: o.height, close: closed };
  const deps: IntakeDeps = {
    decode: vi.fn(async () => {
      if (o.decodeFails) throw new Error('cannot decode');
      return decoded;
    }),
    render: vi.fn(async (_p, size) => ({
      transparent: o.transparent ?? false,
      encode: async (ext: string) => {
        renders.push({ ...size, ext });
        const n = o.sizeOf ? o.sizeOf(size.width, size.height) : 1000;
        if (o.wrongType) return new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0]);
        return ext === 'jpg' ? JPEG_OUT(n) : PNG_OUT(n);
      },
    })),
    estimate: async () => o.estimate ?? null,
  };
  return { deps, closed, renders };
}

const file = (head: Uint8Array, size = head.length) => {
  const body = new Uint8Array(size);
  body.set(head.subarray(0, Math.min(head.length, size)));
  return new Blob([body]);
};

async function refusal(p: Promise<unknown>): Promise<PictureError> {
  const e = await p.then(
    () => null,
    (err: unknown) => err,
  );
  expect(e).toBeInstanceOf(PictureError);
  return e as PictureError;
}

describe('intake', () => {
  it('stores an opaque picture as JPEG and a transparent one as PNG, scaled to 2,400 px (3,000 px for a cover)', async () => {
    const a = fakeDeps({ width: 4800, height: 3200 });
    expect(await intakeWith(file(jpeg(4800, 3200)), 'scene', a.deps)).toMatchObject({ ext: 'jpg', width: 2400, height: 1600 });
    expect(a.closed).toHaveBeenCalled();

    const b = fakeDeps({ width: 4800, height: 3200, transparent: true });
    const out = await intakeWith(file(png(4800, 3200)), 'cover', b.deps);
    expect(out).toMatchObject({ ext: 'png', width: 3000, height: 2000 });
    expect([...out.bytes.subarray(0, 8)]).toEqual(PNG_SIG);
  });

  it('takes the type from the bytes, whatever the file is called', async () => {
    const a = fakeDeps({ width: 100, height: 50 });
    const named = new File([file(gif(100, 50))], 'holiday.png', { type: 'image/png' });
    await intakeWith(named, 'scene', a.deps);
    expect(a.deps.decode).toHaveBeenCalledWith(named, 'gif');
  });

  it('accepts GIF, WebP, HEIC and AVIF as input when the browser decodes them', async () => {
    for (const head of [gif(10, 10), webpLossy(10, 10), ftyp('heic', 'heic'), ftyp('avif', 'avif')]) {
      const a = fakeDeps({ width: 10, height: 10 });
      expect((await intakeWith(file(head), 'scene', a.deps)).ext).toBe('jpg');
    }
  });

  it('refuses SVG and anything it cannot decode, with the sentence', async () => {
    const a = fakeDeps({ width: 10, height: 10 });
    const e = await refusal(intakeWith(new File([SVG], 'logo.png', { type: 'image/png' }), 'scene', a.deps));
    expect(e.reason).toBe('not-a-picture');
    expect(e.message).toBe('This file is not a picture Inkcomplete can use. Try a JPEG or PNG.');
    expect(a.deps.decode).not.toHaveBeenCalled();

    const b = fakeDeps({ width: 10, height: 10, decodeFails: true });
    expect((await refusal(intakeWith(file(ftyp('heic', 'heic')), 'scene', b.deps))).reason).toBe('not-a-picture');
  });

  it('refuses a picture over 40 megapixels before decoding it', async () => {
    const a = fakeDeps({ width: 8000, height: 6000 });
    const e = await refusal(intakeWith(file(jpeg(8000, 5001)), 'scene', a.deps));
    expect(e.reason).toBe('too-large-to-open');
    expect(e.message).toBe('This picture is too large to open in the browser.');
    expect(a.deps.decode).not.toHaveBeenCalled();
    // Exactly 40 megapixels is fine.
    const b = fakeDeps({ width: 8000, height: 5000 });
    await expect(intakeWith(file(jpeg(8000, 5000)), 'scene', b.deps)).resolves.toBeTruthy();
  });

  it('refuses any file over 60 MB unread, and a HEIC or AVIF over 30 MB before decoding', async () => {
    const a = fakeDeps({ width: 10, height: 10 });
    const big = { size: 60_000_001, slice: vi.fn() } as unknown as Blob;
    expect((await refusal(intakeWith(big, 'scene', a.deps))).reason).toBe('too-large-to-open');
    expect(big.slice).not.toHaveBeenCalled();

    expect((await refusal(intakeWith(file(ftyp('heic', 'heic'), 30_000_001), 'scene', a.deps))).reason).toBe('too-large-to-open');
    expect(a.deps.decode).not.toHaveBeenCalled();
    // A JPEG of 50 MB whose header is fine is opened.
    await expect(intakeWith(file(jpeg(100, 100), 50_000_000), 'scene', a.deps)).resolves.toBeTruthy();
  });

  it('checks the size of a HEIC or AVIF right after decoding it', async () => {
    const a = fakeDeps({ width: 9000, height: 9000 });
    expect((await refusal(intakeWith(file(ftyp('avif', 'avif')), 'scene', a.deps))).reason).toBe('too-large-to-open');
    expect(a.closed).toHaveBeenCalled();
  });

  it('scales down by 15% at a time until the picture holds at most 4,000,000 bytes', async () => {
    // Bytes grow with the area: 2400 x 1600 gives 7,680,000.
    const a = fakeDeps({ width: 2400, height: 1600, sizeOf: (w, h) => 2 * w * h });
    const out = await intakeWith(file(jpeg(2400, 1600)), 'scene', a.deps);
    expect(out.bytes.length).toBeLessThanOrEqual(4_000_000);
    expect(a.renders.map((r) => r.width)).toEqual([2400, 2040, 1734, 1473]);
    expect(out).toMatchObject({ width: 1473, height: 982 });
    expect(a.renders.every((r) => r.ext === 'jpg')).toBe(true);
  });

  it('refuses a picture that would go below 800 px and still be too big', async () => {
    const a = fakeDeps({ width: 2400, height: 2400, sizeOf: () => 4_000_001 });
    const e = await refusal(intakeWith(file(png(2400, 2400)), 'scene', a.deps));
    expect(e.reason).toBe('too-large-to-store');
    expect(e.message).toBe('This picture is too large to store, even scaled down.');
    expect(Math.min(...a.renders.map((r) => Math.max(r.width, r.height)))).toBeGreaterThanOrEqual(800);
    expect(a.closed).toHaveBeenCalled();
  });

  it('never stores what the encoder gave under the wrong type', async () => {
    const a = fakeDeps({ width: 10, height: 10, wrongType: true });
    expect((await refusal(intakeWith(file(png(10, 10)), 'scene', a.deps))).reason).toBe('not-a-picture');
  });

  it('refuses when this browser has no room for the picture', async () => {
    const a = fakeDeps({ width: 10, height: 10, sizeOf: () => 3_000_000, estimate: { quota: 50_000_000, usage: 38_000_000 } });
    const e = await refusal(intakeWith(file(jpeg(10, 10)), 'scene', a.deps));
    expect(e.reason).toBe('no-room');
    expect(e.message).toBe('There is not enough room in this browser’s storage for this picture.');
  });

  it('says what happens to location data', () => {
    expect(LOCATION_REMOVED).toBe('Location and camera details are removed from pictures you add.');
    expect(Object.keys(PICTURE_ERROR_SENTENCES).sort()).toEqual(['no-room', 'not-a-picture', 'too-large-to-open', 'too-large-to-store']);
  });
});
