// Small copies of the book's pictures for the Pictures page, the insert dialog, the cover in the left
// column and the home screen (step 7, plan Task 6). Each is made once per picture, from its bytes in
// this device's store, and kept in memory only (never stored, never synced): keyed by the bytes'
// digest, so a picture changed outside the app gets a new one. Only `blob:` URLs of this device's
// bytes reach the page (preflight F23).
import { getStore } from './store';
import { coverOf, picturesOf } from '../project/manifest';
import { pictureExtOf, picturePath } from '../project/paths';
import type { Picture } from '../project/types';
import { NotFoundError } from '../store/projectStore';

/** The longest side of a small copy, in pixels: twice the largest tile it fills. */
export const THUMB_SIDE = 320;

const made = new Map<string, Promise<string | null>>();

/** A picture of the book as the Pictures page lists it. */
export interface BookPicture {
  picture: Picture;
  /** Its bytes are on this device. */
  here: boolean;
  /** It has an entry in the book's list (a file with none yet is shown as needing a description). */
  listed: boolean;
  /** The digest of its bytes, when here. */
  digest: string | null;
}

/**
 * The book's pictures: the list, each with whether its bytes are here and their digest, then the
 * picture files the list does not name. Reads no bytes.
 */
export async function bookPictures(projectId: string): Promise<{ pictures: BookPicture[]; cover: string | null }> {
  const store = getStore();
  const [manifest, all, snap] = await Promise.all([store.loadManifest(projectId), store.listPictures(projectId), store.pictureSyncSnapshot(projectId)]);
  const listed = new Set(picturesOf(manifest).map((p) => p.id));
  const digests = new Map(snap.files.map((f) => [f.path, f.digest]));
  const pictures = all.map(({ picture, here }) => ({
    picture,
    here,
    listed: listed.has(picture.id),
    digest: (here && digests.get(picturePath(picture.id, picture.ext))) || null,
  }));
  const cover = coverOf(manifest) ?? null;
  // A cover naming a picture not in the list is no cover (3b note 4).
  return { pictures, cover: cover && listed.has(cover) ? cover : null };
}

/** Whether a picture needs a description: none yet, or sizes not known yet (a mended or returned picture). */
export function needsDescription(p: BookPicture): boolean {
  return !p.listed || p.picture.description === '' || p.picture.width === 0 || p.picture.height === 0;
}

/**
 * A small copy of picture `id` of the book, as a `blob:` URL, or null when its bytes are not here.
 * Made once per picture (by `digest`), and kept in memory.
 */
export function thumbnail(projectId: string, id: string, digest: string): Promise<string | null> {
  let url = made.get(digest);
  if (!url) {
    url = (async () => {
      try {
        const { bytes, picture } = await getStore().readPicture(projectId, id);
        return URL.createObjectURL(await shrink(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: picture.ext === 'png' ? 'image/png' : 'image/jpeg' })));
      } catch (e) {
        if (!(e instanceof NotFoundError)) console.error(e);
        return null;
      }
    })();
    made.set(digest, url);
    // A picture not here now may be later: only a small copy that was made is kept.
    void url.then((u) => {
      if (u === null && made.get(digest) === url) made.delete(digest);
    });
  }
  return url;
}

/**
 * A small copy of the picture file at `path` (a picture in the trash, whose path names its bytes for
 * good: an id is never given other bytes), or null when its bytes are not here. Made once per path,
 * and kept in memory, as `thumbnail` does (M7).
 */
export function thumbnailAt(projectId: string, path: string): Promise<string | null> {
  const key = `${projectId}/${path}`;
  let url = made.get(key);
  if (!url) {
    url = (async () => {
      try {
        const bytes = await getStore().pictureBytesAt(projectId, path);
        if (!bytes) return null;
        return URL.createObjectURL(await shrink(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: pictureExtOf(path) === 'png' ? 'image/png' : 'image/jpeg' })));
      } catch (e) {
        console.error(e);
        return null;
      }
    })();
    made.set(key, url);
    void url.then((u) => {
      if (u === null && made.get(key) === url) made.delete(key);
    });
  }
  return url;
}

/** The small copy of the book's cover, or null (no cover, its bytes not here, or the book unreadable). */
export async function coverThumbnail(projectId: string): Promise<string | null> {
  const store = getStore();
  const manifest = await store.loadManifest(projectId);
  const cover = coverOf(manifest);
  const listed = cover ? picturesOf(manifest).find((p) => p.id === cover) : undefined;
  if (!listed) return null;
  const row = (await store.pictureSyncSnapshot(projectId)).files.find((f) => f.path === picturePath(listed.id, listed.ext));
  return row ? thumbnail(projectId, listed.id, row.digest) : null;
}

/** Scales the picture down to THUMB_SIDE on its longest side; the picture as it is where the browser cannot. */
async function shrink(blob: Blob): Promise<Blob> {
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return blob;
  try {
    const bitmap = await createImageBitmap(blob);
    const scale = Math.min(1, THUMB_SIDE / Math.max(bitmap.width, bitmap.height));
    if (scale === 1) {
      bitmap.close();
      return blob;
    }
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return blob;
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const type = blob.type === 'image/png' ? 'image/png' : 'image/jpeg';
    return (await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.85))) ?? blob;
  } catch {
    return blob;
  }
}

/** Tests only: forgets every small copy. */
export function forgetThumbnails(): void {
  made.clear();
}
