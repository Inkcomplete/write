// The name an exported file is given (Task 8; step 11 reuses it). Safe on Windows, macOS and Linux:
// characters any of them refuse become "-", control characters too; the dots and spaces Windows
// drops from the end of a name are dropped, and leading dots (a hidden file on macOS and Linux);
// a name Windows keeps for a device (CON, NUL, COM1…) gets "_"; the name is cut to 200 bytes of
// UTF-8 without splitting a character, so it fits every file system with its extension.

const MAX_BYTES = 200;
// eslint-disable-next-line no-control-regex
const REFUSED = /[\\/:*?"<>|\u0000-\u001f\u007f]/g;
const DEVICE = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\.|$)/i;

const tidy = (name: string) => name.trim().replace(/[. ]+$/, '').replace(/^[. ]+/, '');

function cut(name: string): string {
  const encoder = new TextEncoder();
  let out = '';
  let bytes = 0;
  for (const char of name) {
    bytes += encoder.encode(char).length;
    if (bytes > MAX_BYTES) break;
    out += char;
  }
  return out;
}

/** `<title>.<extension>`, or `<title> - <part>.<extension>` for one chapter; "book" when nothing is left. */
export function exportFileName(title: string, extension: string, part?: string): string {
  const raw = part === undefined ? title : `${title.trim()} - ${part.trim()}`;
  let safe = tidy(cut(tidy(raw.replace(REFUSED, '-'))));
  if (!safe) safe = 'book';
  if (DEVICE.test(safe)) safe = `${safe}_`;
  return `${safe}.${extension}`;
}
