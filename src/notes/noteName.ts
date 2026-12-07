// The name shown on the notes the writer adds on this device (D19). Kept only in this browser's
// local storage: never in the settings database, never synced, never in a zip. Empty by default:
// a note written without a name shows only its date.

export const NOTE_NAME_KEY = 'inkcomplete:note-name';

/** The name on notes; '' when none is set or local storage cannot be read. */
export function getNoteName(): string {
  try {
    return (localStorage.getItem(NOTE_NAME_KEY) ?? '').trim();
  } catch {
    return '';
  }
}

/** Sets the name on notes, trimmed; an empty name clears it. Quietly not kept when local storage refuses. */
export function setNoteName(name: string): void {
  const value = name.trim();
  try {
    if (value) localStorage.setItem(NOTE_NAME_KEY, value);
    else localStorage.removeItem(NOTE_NAME_KEY);
  } catch {
    // Not kept; notes are written without a name.
  }
}
