// Sharing by email (step 11, plan D17; preflight F9, F30, F31). Nothing here makes a request.
//
// Two clicks (F9): the dialog's `Share` makes the Word copy; then, where the browser's share menu
// takes the file (canShare), the writer's second click, on `Send it…`, calls sendWithShareMenu
// at once, inside that click, so the browser still counts it as the writer's own act. Where it does
// not (most computers: desktop Chrome and Edge do not share Word files), the dialog downloads the
// file and offers emailFallbackLink: a mail with the title and one fixed sentence, never any of the
// book's text (F30). The writer attaches the downloaded file to it.

/** The parts of `navigator` this module uses; a test passes its own. */
export interface ShareMenu {
  canShare?: (data: { files: File[] }) => boolean;
  share?: (data: { files: File[]; title: string }) => Promise<void>;
}

const browserMenu = (): ShareMenu => (typeof navigator === 'undefined' ? {} : (navigator as unknown as ShareMenu));

/** Whether the browser's share menu can take this file. False without the menu, or when asking throws. */
export function canShare(file: File, menu: ShareMenu = browserMenu()): boolean {
  if (typeof menu.canShare !== 'function' || typeof menu.share !== 'function') return false;
  try {
    return menu.canShare({ files: [file] }) === true;
  } catch {
    return false;
  }
}

/**
 * Opens the browser's share menu with the file; call it straight from the writer's click.
 * `shared` when the menu says it went; `cancelled` when the writer closed it (AbortError);
 * `refused` for anything else, after which the dialog falls back to the download and the mail link.
 */
export async function sendWithShareMenu(file: File, title: string, menu: ShareMenu = browserMenu()): Promise<'shared' | 'cancelled' | 'refused'> {
  if (typeof menu.share !== 'function') return 'refused';
  try {
    await menu.share({ files: [file], title });
    return 'shared';
  } catch (err) {
    return typeof err === 'object' && err !== null && (err as { name?: unknown }).name === 'AbortError' ? 'cancelled' : 'refused';
  }
}

/** The mail's one sentence: the title only, none of the book's text (F30). */
export function emailBody(title: string): string {
  return `I am sending you “${title}” as a Word document. It is attached to this email.`;
}

/** `mailto:?subject=<title>&body=<sentence>`, each part percent-encoded as RFC 6068 asks (spaces as %20). */
export function emailFallbackLink(title: string): string {
  return `mailto:?subject=${encodeURIComponent(title)}&body=${encodeURIComponent(emailBody(title))}`;
}
