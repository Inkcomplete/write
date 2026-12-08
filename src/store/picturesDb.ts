import Dexie from 'dexie';

// Pictures (step 7, preflight F1) live in their own database, `<main name>-pictures` (the app's is
// `inkcomplete-pictures`), never in the main database's files table, which stays at version 3:
// - no whole-book read of the files table loads picture bytes;
// - a build from before pictures, still open in another tab, never sees a picture row, so it
//   neither pushes nor zips one;
// - the main database is not upgraded, so that tab is not closed under the writer.
// A picture row carries the sync bookkeeping a file row has, with the bytes' SHA-256 digest where a
// file row has its text: to the sync engine a picture is a file whose "text" is its digest. The
// bytes sit in a table of their own, so the rows can be listed without reading any bytes.

/** A picture file of a book: images/<id>.<ext> or trash/<id>.<ext>. */
export interface PictureRow {
  projectId: string;
  path: string;
  /** SHA-256 of the bytes, lower-case hex. Same bytes, same digest. */
  digest: string;
  /** The number of bytes. */
  size: number;
  localRev: number;
  /** The provider's revision of the copy last pushed or pulled; null if never synced. */
  remoteRev: string | null;
  dirty: boolean;
  /** The digest of a push in flight (sent, response not yet recorded); null when none. */
  pushing: string | null;
}

/** The bytes of a picture row, at the same key. */
export interface PictureBytesRow {
  projectId: string;
  path: string;
  bytes: Uint8Array;
}

/** A synced picture file that no longer exists locally at its path; the remote copy is still to be deleted. */
export interface PictureTombstoneRow {
  projectId: string;
  path: string;
  remoteRev: string;
  /**
   * The digest of the picture that was at the path (step 7, Task 3b): the sync pass removes the
   * remote file only while it still holds these bytes, and only once a trash copy with them is in
   * the storage. Absent when the bytes never reached this device.
   */
  digest?: string;
  /**
   * The writer deleted these bytes for good, restored the picture, or emptied the trash (step 8,
   * preflight F4): the remote file goes while it still holds `digest`, with no trash copy to wait
   * for. Not indexed, so the database stays at version 1.
   */
  forGood?: boolean;
}

export class PicturesDb extends Dexie {
  pictures!: Dexie.Table<PictureRow, [string, string]>;
  pictureBytes!: Dexie.Table<PictureBytesRow, [string, string]>;
  tombstones!: Dexie.Table<PictureTombstoneRow, [string, string]>;

  constructor(name: string) {
    super(name);
    this.version(1).stores({
      pictures: '[projectId+path], projectId',
      pictureBytes: '[projectId+path], projectId',
      tombstones: '[projectId+path], projectId',
    });
  }
}

/** SHA-256 of the bytes as lower-case hex (no bytes give e3b0c442…b855). */
export async function pictureDigest(bytes: Uint8Array): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>));
  return Array.from(hash, (b) => b.toString(16).padStart(2, '0')).join('');
}
