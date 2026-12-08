// The name of the folder shared copies are kept in, in the app's own folder in OneDrive (step 11,
// preflight F21). OneDrive has no mark to put on a folder, so the copies folder is known by its
// name and by what it does not hold: it is the first of "Shared copies", "Shared copies (2)", …
// that is not a book (holds no project.json). The sharing target finds or makes it by these
// names; the OneDrive storage leaves a folder of such a name that is not a book out of its list
// of books. Both read the names here, so they cannot drift apart.

/** How many names are tried: a writer would need nineteen books called "Shared copies" to run out. */
export const MAX_COPIES_FOLDER_NAMES = 20;

/** The nth name the copies folder can have, n from 1. */
export const copiesFolderName = (n: number): string => (n === 1 ? 'Shared copies' : `Shared copies (${n})`);

const NAMES = Array.from({ length: MAX_COPIES_FOLDER_NAMES }, (_, i) => copiesFolderName(i + 1).toLowerCase());

/** Whether a folder of this name can be the copies folder (OneDrive names do not tell capitals from small letters). */
export const isCopiesFolderName = (name: string): boolean => NAMES.includes(name.toLowerCase());
