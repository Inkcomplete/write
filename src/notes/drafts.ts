// The text of a note box the writer has not saved yet (D21): a new note, a reply or an edit. Kept
// on this device in local storage and offered back the next time that box opens. The prefix does
// not start with the unsaved-text journal's (`inkcomplete:unsaved:`), so no journal recovery,
// in this version or an older one, ever reads or removes a draft (preflight F5).

export const NOTE_DRAFT_PREFIX = 'inkcomplete:note-draft:';

const keyOf = (projectId: string, key: string) => `${NOTE_DRAFT_PREFIX}${projectId}:${key}`;

/** The unsaved text of box `key` in the book, or null when there is none (or local storage cannot be read). */
export function getNoteDraft(projectId: string, key: string): string | null {
  try {
    return localStorage.getItem(keyOf(projectId, key));
  } catch {
    return null;
  }
}

/** Keeps the unsaved text of box `key`; '' removes it. Quietly not kept when local storage refuses. */
export function setNoteDraft(projectId: string, key: string, text: string): void {
  try {
    if (text === '') localStorage.removeItem(keyOf(projectId, key));
    else localStorage.setItem(keyOf(projectId, key), text);
  } catch {
    // Not kept: the box still holds the text while it is open.
  }
}

/** Forgets every unsaved note box of the book (it was deleted from this device). Quietly does nothing when local storage refuses. */
export function forgetNoteDrafts(projectId: string): void {
  try {
    const prefix = `${NOTE_DRAFT_PREFIX}${projectId}:`;
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k?.startsWith(prefix)) keys.push(k);
    }
    for (const k of keys) localStorage.removeItem(k);
  } catch {
    // Nothing more to do.
  }
}
