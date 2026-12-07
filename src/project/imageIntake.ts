// Bringing a picture in (step 7, plan Task 4; preflight F5, F6, F9, F26, F33; owner defaults G2, G12).
//
// A picture the writer adds is decoded by the browser and drawn again onto a canvas, and only what
// the canvas encodes is kept: JPEG at quality 0.85, or PNG when the picture has transparency. The
// original file is not kept, so nothing of its metadata (EXIF, GPS location, camera details, XMP,
// comments) can reach the book; EXIF orientation is applied while decoding. Input may be JPEG, PNG,
// WebP, GIF (its first frame), HEIC or AVIF, as far as this browser decodes it; the type is taken
// from the file's first bytes, never from its name. SVG is never accepted.
//
// Limits: a file over 60 MB is refused unread; one over 40 megapixels is refused before decoding
// (from its header; HEIC and AVIF have no header reader here, so over 30 MB they are refused unread
// and their size is checked right after decoding). The longest side is at most 2,400 px (3,000 px
// for a cover), and the stored bytes at most 4,000,000: larger, the picture is scaled down by 15% at
// a time, and refused below 800 px.
//
// The pure part (types, header sizes, sizes, the shrinking loop, the room decision) is unit-tested
// with the decode and encode stood in for; the browser part, at the end, is proved in
// e2e/pictures.spec.ts (jsdom has no canvas).
import { MAX_PICTURE_BYTES } from '../storage/types';
import { pictureExtOfBytes, pictureSizeOfBytes } from './pictures';
import type { PictureExt } from './paths';

export type IntakeKind = 'scene' | 'cover';
export type SourceType = 'jpeg' | 'png' | 'gif' | 'webp' | 'heic' | 'avif';
export type PictureErrorReason = 'not-a-picture' | 'too-large-to-open' | 'too-large-to-store' | 'no-room';

export const PICTURE_ERROR_SENTENCES: Record<PictureErrorReason, string> = {
  'not-a-picture': 'This file is not a picture Inkcomplete can use. Try a JPEG or PNG.',
  'too-large-to-open': 'This picture is too large to open in the browser.',
  'too-large-to-store': 'This picture is too large to store, even scaled down.',
  'no-room': 'There is not enough room in this browser’s storage for this picture.',
};

/** Said wherever a picture is added. */
export const LOCATION_REMOVED = 'Location and camera details are removed from pictures you add.';

/** A picture refused on the way in; the message is the sentence for the writer. */
export class PictureError extends Error {
  constructor(readonly reason: PictureErrorReason) {
    super(PICTURE_ERROR_SENTENCES[reason]);
    this.name = 'PictureError';
  }
}

export const MAX_INPUT_FILE_BYTES = 60_000_000;
export const MAX_UNSIZED_FILE_BYTES = 30_000_000;
export const MAX_PIXELS = 40_000_000;
export const LONGEST_SIDE: Record<IntakeKind, number> = { scene: 2400, cover: 3000 };
/** Below this longest side a picture is not scaled further to fit the byte limit. */
export const MIN_LONGEST_SIDE = 800;
export const SCALE_STEP = 0.85;
export const JPEG_QUALITY = 0.85;
/** Room left free in the browser's storage after the picture is stored. */
export const ROOM_TO_SPARE = 10_000_000;
/** How much of the file is read to find its type and header size. */
const HEAD_BYTES = 1 << 20;

export interface Size {
  width: number;
  height: number;
}

const ascii = (b: Uint8Array, at: number, text: string) =>
  b.length >= at + text.length && [...text].every((c, i) => b[at + i] === c.charCodeAt(0));
const u16le = (b: Uint8Array, at: number) => b[at]! | (b[at + 1]! << 8);
const u24le = (b: Uint8Array, at: number) => b[at]! | (b[at + 1]! << 8) | (b[at + 2]! << 16);
const u32be = (b: Uint8Array, at: number) => ((b[at]! << 24) >>> 0) + (b[at + 1]! << 16) + (b[at + 2]! << 8) + b[at + 3]!;

const HEIC_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1']);

/** What a file is, by its first bytes; null for anything this app does not take (SVG included). */
export function sourceTypeOf(head: Uint8Array): SourceType | null {
  if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'jpeg';
  if (pictureExtOfBytes(head) === 'png') return 'png';
  if (ascii(head, 0, 'GIF87a') || ascii(head, 0, 'GIF89a')) return 'gif';
  if (ascii(head, 0, 'RIFF') && ascii(head, 8, 'WEBP')) return 'webp';
  if (ascii(head, 4, 'ftyp') && head.length >= 12) {
    // An ISO media file: its brands say whether it is a still image in AV1 or HEVC.
    const size = Math.min(u32be(head, 0), head.length);
    const brands = [String.fromCharCode(...head.subarray(8, 12))];
    for (let at = 16; at + 4 <= size; at += 4) brands.push(String.fromCharCode(...head.subarray(at, at + 4)));
    if (brands.some((b) => b === 'avif' || b === 'avis')) return 'avif';
    if (brands.some((b) => HEIC_BRANDS.has(b))) return 'heic';
  }
  return null;
}

/** The width and height a file's header gives, without decoding; null for HEIC, AVIF or a header cut short. */
export function headerSizeOf(head: Uint8Array, type: SourceType): Size | null {
  switch (type) {
    case 'jpeg':
    case 'png':
      return pictureSizeOfBytes(head);
    case 'gif':
      return head.length >= 10 ? { width: u16le(head, 6), height: u16le(head, 8) } : null;
    case 'webp': {
      if (ascii(head, 12, 'VP8X') && head.length >= 30) return { width: u24le(head, 24) + 1, height: u24le(head, 27) + 1 };
      if (ascii(head, 12, 'VP8 ') && head.length >= 30) return { width: u16le(head, 26) & 0x3fff, height: u16le(head, 28) & 0x3fff };
      if (ascii(head, 12, 'VP8L') && head.length >= 25 && head[20] === 0x2f) {
        const bits = (head[21]! | (head[22]! << 8) | (head[23]! << 16) | (head[24]! << 24)) >>> 0;
        return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
      }
      return null;
    }
    default:
      return null;
  }
}

/** The size with its longest side at most `longest`; never enlarged. */
export function fitWithin(width: number, height: number, longest: number): Size {
  const scale = Math.min(1, longest / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** Whether a picture of `bytes` fits with 10 MB to spare; with no estimate the write is simply tried. */
export function hasRoom(estimate: { quota?: number; usage?: number } | null, bytes: number): boolean {
  if (!estimate || typeof estimate.quota !== 'number') return true;
  return estimate.quota - (estimate.usage ?? 0) >= bytes + ROOM_TO_SPARE;
}

/** A decoded picture, the right way up. */
export interface DecodedPicture extends Size {
  close(): void;
}

/** The picture drawn at one size: whether it has see-through pixels, and its bytes in a format. */
export interface RenderedPicture {
  transparent: boolean;
  encode(ext: PictureExt): Promise<Uint8Array>;
}

export interface IntakeDeps {
  /** Throws for anything the browser cannot decode. */
  decode(file: Blob, type: SourceType): Promise<DecodedPicture>;
  render(picture: DecodedPicture, size: Size): Promise<RenderedPicture>;
  estimate(): Promise<{ quota?: number; usage?: number } | null>;
}

export interface IntakeResult extends Size {
  bytes: Uint8Array;
  ext: PictureExt;
}

async function headOf(file: Blob): Promise<Uint8Array> {
  return new Uint8Array(await file.slice(0, HEAD_BYTES).arrayBuffer());
}

/** The intake with the browser's decode and encode given (the unit-tested whole). */
export async function intakeWith(file: Blob, kind: IntakeKind, deps: IntakeDeps): Promise<IntakeResult> {
  if (file.size > MAX_INPUT_FILE_BYTES) throw new PictureError('too-large-to-open');
  const head = await headOf(file);
  const type = sourceTypeOf(head);
  if (!type) throw new PictureError('not-a-picture');
  const said = headerSizeOf(head, type);
  if (said ? said.width * said.height > MAX_PIXELS : file.size > MAX_UNSIZED_FILE_BYTES) throw new PictureError('too-large-to-open');

  let picture: DecodedPicture;
  try {
    picture = await deps.decode(file, type);
  } catch {
    throw new PictureError('not-a-picture');
  }
  try {
    if (picture.width * picture.height > MAX_PIXELS) throw new PictureError('too-large-to-open');
    let size = fitWithin(picture.width, picture.height, LONGEST_SIDE[kind]);
    let ext: PictureExt | null = null;
    for (;;) {
      const rendered = await deps.render(picture, size);
      ext ??= rendered.transparent ? 'png' : 'jpg';
      const bytes = await rendered.encode(ext);
      // The encoder's answer is checked by its first bytes: never stored under the wrong type.
      if (pictureExtOfBytes(bytes) !== ext) throw new PictureError('not-a-picture');
      if (bytes.byteLength <= MAX_PICTURE_BYTES) {
        if (!hasRoom(await deps.estimate().catch(() => null), bytes.byteLength)) throw new PictureError('no-room');
        return { bytes, ext, ...size };
      }
      const next = fitWithin(size.width, size.height, Math.floor(Math.max(size.width, size.height) * SCALE_STEP));
      if (Math.max(next.width, next.height) < MIN_LONGEST_SIDE) throw new PictureError('too-large-to-store');
      size = next;
    }
  } finally {
    picture.close();
  }
}

// ---- The browser part ------------------------------------------------------------------------

type Source = ImageBitmap | HTMLImageElement;
const sources = new WeakMap<DecodedPicture, { source: Source; type: SourceType }>();

async function decodeInBrowser(file: Blob, type: SourceType): Promise<DecodedPicture> {
  let source: Source;
  let width: number;
  let height: number;
  let close: () => void;
  if (typeof createImageBitmap === 'function') {
    // `from-image` applies the EXIF orientation, so the picture is stored the right way up.
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    source = bitmap;
    ({ width, height } = bitmap);
    close = () => bitmap.close();
  } else {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.src = url;
    try {
      await img.decode();
    } catch (e) {
      URL.revokeObjectURL(url);
      throw e;
    }
    source = img;
    width = img.naturalWidth;
    height = img.naturalHeight;
    close = () => URL.revokeObjectURL(url);
  }
  if (!width || !height) {
    close();
    throw new Error('Nothing decoded');
  }
  const picture: DecodedPicture = { width, height, close };
  sources.set(picture, { source, type });
  return picture;
}

type AnyCanvas = OffscreenCanvas | HTMLCanvasElement;

function canvasOf(size: Size): AnyCanvas {
  if (typeof OffscreenCanvas === 'function') return new OffscreenCanvas(size.width, size.height);
  const c = document.createElement('canvas');
  c.width = size.width;
  c.height = size.height;
  return c;
}

async function blobOf(canvas: AnyCanvas, type: string, quality?: number): Promise<Blob> {
  if ('convertToBlob' in canvas) return canvas.convertToBlob({ type, quality });
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Nothing encoded'))), type, quality));
}

async function renderInBrowser(picture: DecodedPicture, size: Size): Promise<RenderedPicture> {
  const held = sources.get(picture);
  if (!held) throw new Error('Not a decoded picture');
  const canvas = canvasOf(size);
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!ctx) throw new Error('No canvas');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(held.source, 0, 0, size.width, size.height);
  // A JPEG is never transparent; anything else is looked at pixel by pixel.
  let transparent = false;
  if (held.type !== 'jpeg') {
    const data = ctx.getImageData(0, 0, size.width, size.height).data;
    for (let i = 3; i < data.length; i += 4) {
      if (data[i]! < 255) {
        transparent = true;
        break;
      }
    }
  }
  return {
    transparent,
    async encode(ext) {
      if (ext === 'jpg' && transparent) throw new Error('A transparent picture is stored as PNG');
      const blob = await blobOf(canvas, ext === 'jpg' ? 'image/jpeg' : 'image/png', ext === 'jpg' ? JPEG_QUALITY : undefined);
      return new Uint8Array(await blob.arrayBuffer());
    },
  };
}

async function estimateInBrowser(): Promise<{ quota?: number; usage?: number } | null> {
  if (typeof navigator === 'undefined' || !navigator.storage?.estimate) return null;
  return navigator.storage.estimate();
}

const browserDeps: IntakeDeps = { decode: decodeInBrowser, render: renderInBrowser, estimate: estimateInBrowser };

/**
 * A file the writer chose, pasted or dropped, made ready to store: decoded, turned the right way up,
 * scaled, and encoded again as JPEG or PNG with no metadata. Throws PictureError with the sentence.
 */
export function intake(file: Blob, kind: IntakeKind): Promise<IntakeResult> {
  return intakeWith(file, kind, browserDeps);
}
