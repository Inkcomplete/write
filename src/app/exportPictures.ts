// The pictures of an export (step 7, F8, F27; moved here from ExportDialog.tsx in step 9, F11, so
// the Word, Markdown and e-book exports share them): the bytes of the pictures a part of the book
// uses, and of the cover when asked for, read from this device's store only; and the sentence that
// says how many were left out and why. Reads only; writes nothing.
import { getStore } from './store';
import { coverOf, picturesOf } from '../project/manifest';
import { picturePath } from '../project/paths';
import { pictureSizeOfBytes } from '../project/pictures';
import type { Manifest } from '../project/types';
import type { Block } from '../export/manuscript';
import type { DocxPicture } from '../export/docx';

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "2 pictures not on this device yet were left out." and the like; empty when none were. */
export function leftOutText(away: number, notInBook: number): string {
  const out: string[] = [];
  if (away) out.push(`${count(away, 'picture', 'pictures')} not on this device yet ${away === 1 ? 'was' : 'were'} left out.`);
  if (notInBook) out.push(`${count(notInBook, 'picture', 'pictures')} not in the book ${notInBook === 1 ? 'was' : 'were'} left out.`);
  return out.join(' ');
}

/**
 * Said before a download that would leave pictures out (step 9, F11), and in the print view:
 * "1 picture is not on this device yet and will be left out." and the like; empty when none would be.
 */
export function willLeaveOutText(away: number, notInBook: number): string {
  const out: string[] = [];
  if (away) out.push(`${count(away, 'picture is', 'pictures are')} not on this device yet and will be left out.`);
  if (notInBook) out.push(`${count(notInBook, 'picture is', 'pictures are')} not in the book and will be left out.`);
  return out.join(' ');
}

export interface Gathered {
  /** By path (`images/<id>.<ext>`): the bytes on this device and the size in pixels. */
  here: Map<string, DocxPicture>;
  cover?: DocxPicture & { path: string; description: string };
  /** Distinct pictures left out: listed in the book with no bytes here, and not in the book at all. */
  away: number;
  notInBook: number;
}

/**
 * The bytes of the pictures the blocks use, and of the cover when asked for, from this device's
 * store. Description and caption come from the blocks (the lines); the list gives only a size when
 * the file's own header cannot.
 */
export async function gatherPictures(projectId: string, manifest: Manifest, blocks: readonly Block[], withCover: boolean): Promise<Gathered> {
  const listed = new Map(picturesOf(manifest).map((p) => [picturePath(p.id, p.ext), p]));
  const paths = [...new Set(blocks.flatMap((b) => (b.kind === 'picture' ? [picturePath(b.id, b.ext)] : [])))];
  const coverId = withCover ? coverOf(manifest) : undefined;
  const coverEntry = coverId === undefined ? undefined : [...listed.values()].find((p) => p.id === coverId);
  const coverPath = coverEntry && picturePath(coverEntry.id, coverEntry.ext);
  const out: Gathered = { here: new Map(), away: 0, notInBook: 0 };
  const store = getStore();
  for (const path of coverPath && !paths.includes(coverPath) ? [...paths, coverPath] : paths) {
    const bytes = await store.pictureBytesAt(projectId, path);
    const entry = listed.get(path);
    if (!bytes) {
      if (entry) out.away++;
      else out.notInBook++;
      continue;
    }
    const size = pictureSizeOfBytes(bytes) ?? (entry && entry.width > 0 && entry.height > 0 ? { width: entry.width, height: entry.height } : { width: 800, height: 600 });
    out.here.set(path, { bytes, ...size });
  }
  const cover = coverPath && out.here.get(coverPath);
  if (coverPath && cover) out.cover = { ...cover, path: coverPath, description: coverEntry!.description };
  // The cover counts only as the cover: a picture used only as the cover is not a picture of the text.
  if (coverPath && !paths.includes(coverPath)) out.here.delete(coverPath);
  return out;
}
