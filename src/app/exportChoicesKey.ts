// The device's export choices for a book (localStorage), apart from the export code so the home
// screen can forget them without loading it.
export const EXPORT_CHOICES_KEY_PREFIX = 'inkcomplete-export-';

/** The print view's options for a book (step 9, F25): this device only, never in settings or the book. */
export const PRINT_CHOICES_KEY_PREFIX = 'inkcomplete-print-';

/** Forgets a book's export choices (and the author's name in them) and print options on this device: the book was deleted. */
export function forgetExportChoices(projectId: string): void {
  try {
    localStorage.removeItem(`${EXPORT_CHOICES_KEY_PREFIX}${projectId}`);
    localStorage.removeItem(`${PRINT_CHOICES_KEY_PREFIX}${projectId}`);
  } catch {
    // storage unavailable: nothing was kept
  }
}
