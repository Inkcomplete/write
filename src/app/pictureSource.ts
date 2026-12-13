// Where the editor's pictures come from (step 7): the open book's store, and the sync status for a
// picture that cannot reach the storage (3b's `pictureProblems`). Only ever a `blob:` URL of bytes
// from this device's store reaches the page (preflight F23).
import { getStore } from './store';
import { useSyncStatus } from '../sync/syncScheduler';
import type { PictureFailure, PictureFailureReason } from '../sync/syncPictures';
import { NotFoundError } from '../store/projectStore';
import { picturePath, type PictureExt } from '../project/paths';
import type { PictureSource, PictureState } from '../editor/pictureNode';

/**
 * What a picture's lasting trouble with the storage means for the writer, shown on the picture.
 * Offline and sign-in are left to the save status, which says so for the whole book.
 */
export const PICTURE_TROUBLE: Partial<Record<PictureFailureReason, string>> = {
  'too-large': 'The copy of this picture in your storage is too large to use. It is left as it is.',
  'not-a-picture': 'The copy of this picture in your storage is not a picture Inkcomplete can use. It is left as it is.',
  'no-room': 'There is not enough room in this browser’s storage for this picture.',
  failed: 'This picture could not be copied to or from your storage. It will be tried again.',
};

/**
 * For the storage screen, where the save status leads: how many pictures have lasting trouble
 * reaching the storage (they keep the status at “Saving…”), or null. Each picture says why on itself.
 */
export function pictureTroubleLine(problems: readonly PictureFailure[]): string | null {
  const n = new Set(problems.filter((p) => p.path !== 'project.json' && PICTURE_TROUBLE[p.reason]).map((p) => p.path)).size;
  if (!n) return null;
  return n === 1
    ? '1 picture could not be copied to or from your storage yet. The picture itself says why.'
    : `${n} pictures could not be copied to or from your storage yet. Each picture says why.`;
}

const listeners = new Set<() => void>();

/** Tells every open editor that this device changed the book's pictures (added, trashed, described, cover). */
export function picturesChanged(): void {
  for (const fn of [...listeners]) fn();
}

/**
 * Calls `onChange('pictures')` when the book's pictures may have changed (a picture phase brought
 * some, or this device changed them) and `onChange('problems')` when the list of pictures with
 * trouble reaching the storage changed. Nothing else: the save status changing on every pass
 * calls nothing (review I1). Returns the unsubscribe.
 */
export function onPicturesChange(onChange: (what: 'pictures' | 'problems') => void): () => void {
  const local = () => onChange('pictures');
  listeners.add(local);
  const off = useSyncStatus.subscribe((now, before) => {
    if (now.pictureChanges !== before.pictureChanges) onChange('pictures');
    else if (now.pictureProblems !== before.pictureProblems) onChange('problems');
  });
  return () => {
    listeners.delete(local);
    off();
  };
}

export function pictureSource(projectId: string): PictureSource {
  return {
    async load(id: string, ext: PictureExt): Promise<PictureState> {
      const store = getStore();
      try {
        const { bytes, digest } = await store.readPicture(projectId, id);
        return { kind: 'here', key: digest, blob: new Blob([bytes as Uint8Array<ArrayBuffer>], { type: ext === 'png' ? 'image/png' : 'image/jpeg' }) };
      } catch (e) {
        if (!(e instanceof NotFoundError)) throw e;
      }
      const where = await store.pictureWhereabouts(projectId, id, ext);
      return { kind: where === 'listed' ? 'away' : where === 'in-trash' ? 'in-trash' : 'not-in-book' };
    },
    problem(id: string, ext: PictureExt): string | null {
      const path = picturePath(id, ext);
      const failure = useSyncStatus.getState().pictureProblems.find((p) => p.path === path);
      return (failure && PICTURE_TROUBLE[failure.reason]) || null;
    },
    subscribe: onPicturesChange,
  };
}
