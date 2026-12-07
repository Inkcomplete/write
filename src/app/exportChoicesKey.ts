// The device's export choices for a book (localStorage), apart from the export code so the home
// screen can forget them without loading it.
export const EXPORT_CHOICES_KEY_PREFIX = 'inkcomplete-export-';

/** Forgets a book's export choices (and the author's name in them) on this device: the book was deleted. */
export function forgetExportChoices(projectId: string): void {
  try {
    localStorage.removeItem(`${EXPORT_CHOICES_KEY_PREFIX}${projectId}`);
  } catch {
    // storage unavailable: nothing was kept
  }
}
