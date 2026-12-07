/** How the keys work in the script editor, under the Line type picker. */
export const SCRIPT_HELP = 'Tab changes the line type. Enter starts the line that usually follows. On a new line, use Tab or the Line type picker for a scene heading or a character name: typing one does not change the type. Press Escape, then Tab, to leave the script.';

/** The inspector footer of a script; a note page is never exported, so its footer stops after the first sentence. */
export const SCRIPT_FOOTER_STORED = 'Stored as a Fountain text file.';
export const SCRIPT_FOOTER_EXPORTS = ' Exports to PDF and Final Draft.';
export const SCRIPT_FOOTER = `${SCRIPT_FOOTER_STORED}${SCRIPT_FOOTER_EXPORTS}`;

export default function ScriptHelp() {
  return <p className="script-help muted">{SCRIPT_HELP}</p>;
}
