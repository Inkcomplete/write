/** How the keys work in the script editor, under the Line type picker. */
export const SCRIPT_HELP = 'Tab changes the line type. Enter starts the line that usually follows. On a new line, use Tab or the Line type picker for a scene heading or a character name: typing one does not change the type. Press Escape, then Tab, to leave the script.';

/**
 * The inspector footer of a script. Task 7A adds the sentence about exports once PDF, Final Draft
 * and Fountain export exist; until then it would say what is not true.
 */
export const SCRIPT_FOOTER_EXPORTS = '';
export const SCRIPT_FOOTER = `Stored as a Fountain text file.${SCRIPT_FOOTER_EXPORTS}`;

export default function ScriptHelp() {
  return <p className="script-help muted">{SCRIPT_HELP}</p>;
}
