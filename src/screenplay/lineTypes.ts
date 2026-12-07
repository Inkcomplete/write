// Line-type rules for the script editor (step 5, Task 3): what Tab, Shift+Tab and Enter do, the gap
// a new line gets (preflight F19), and changing a line's type. Pure functions; `retype` changes only
// letter case (D4) and a parenthetical's wrapping parentheses, never the words.
import { trailingSpaceAt, type LineType, type ScriptLine } from './fountain';

export const TYPE_LABELS: Record<Exclude<LineType, 'raw'>, string> = {
  scene: 'Scene heading',
  action: 'Action',
  character: 'Character',
  parenthetical: 'Parenthetical',
  dialogue: 'Dialogue',
  transition: 'Transition',
  centred: 'Centred',
};

const TAB_ORDER: readonly LineType[] = ['scene', 'action', 'character', 'dialogue', 'parenthetical', 'transition'];

/**
 * The type Tab (or Shift+Tab) gives a line. Tab on a raw line does nothing; Centred is reached only
 * from the picker, and Tab or Shift+Tab on a centred line gives Action.
 */
export function nextOnTab(type: LineType, shift: boolean): LineType {
  if (type === 'raw') return 'raw';
  if (type === 'centred') return 'action';
  const i = TAB_ORDER.indexOf(type);
  return TAB_ORDER[(i + (shift ? TAB_ORDER.length - 1 : 1)) % TAB_ORDER.length]!;
}

const AFTER_ENTER: Record<LineType, LineType> = {
  scene: 'action',
  action: 'action',
  character: 'dialogue',
  parenthetical: 'dialogue',
  dialogue: 'action',
  transition: 'scene',
  centred: 'action',
  raw: 'action',
};

const emptyTurnsToAction = (type: LineType) => type === 'dialogue' || type === 'character' || type === 'action';

/** The type Enter gives: the type of the new line, or (see enterAddsLine) this empty line's new type. */
export function nextOnEnter(type: LineType, lineIsEmpty: boolean): LineType {
  return lineIsEmpty && emptyTurnsToAction(type) ? 'action' : AFTER_ENTER[type];
}

/**
 * Whether Enter adds a line. Enter on an empty Dialogue or Character line turns that line into
 * Action instead; on an empty Action line it does nothing (an empty line already stands for the one blank).
 */
export function enterAddsLine(type: LineType, lineIsEmpty: boolean): boolean {
  return !(lineIsEmpty && emptyTurnsToAction(type));
}

const SAME_ELEMENT = new Set(['character>dialogue', 'character>parenthetical', 'parenthetical>dialogue', 'dialogue>parenthetical']);

/** Enter starts a new element (a blank line before it) except inside a dialogue block (F19). */
export function startsNewElement(prev: LineType, next: LineType): boolean {
  return !SAME_ELEMENT.has(`${prev}>${next}`);
}

/**
 * The gap the editor writes before a line Enter makes: two line endings for a new element, one inside
 * a dialogue block. `ending` is the file's first line ending (`lineEnding`). Shift+Enter (a line
 * break inside the same element) uses one `ending`.
 */
export function newLineGap(prev: LineType, next: LineType, ending: string): string {
  return startsNewElement(prev, next) ? ending + ending : ending;
}

const CAPITALS: ReadonlySet<LineType> = new Set(['scene', 'character', 'transition']);

/** Capitals one character at a time; a character whose capital is longer (ß → SS) is kept as it is. */
function capitals(text: string): string {
  let out = '';
  for (const c of text) {
    const u = c.toUpperCase();
    out += [...u].length === 1 ? u : c;
  }
  return out;
}

function splitEdges(text: string): [string, string, string] {
  const lead = /^[ \t]*/.exec(text)![0];
  const rest = text.slice(lead.length);
  const end = trailingSpaceAt(rest);
  return [lead, rest.slice(0, end), rest.slice(end)];
}

const wrapped = (core: string) => core.length >= 2 && core.startsWith('(') && core.endsWith(')');

/**
 * The line as another type: scene headings, characters and transitions in capitals (D4); a
 * parenthetical gains its parentheses, and loses them when it becomes another type. The result has
 * no `source` or `forced`, so the serialiser writes a forcing mark only if the new type needs one.
 */
export function retype(line: ScriptLine, to: LineType): ScriptLine {
  if (to === line.type) return line;
  let text = line.text;
  const [lead, core, trail] = splitEdges(text);
  if (line.type === 'parenthetical' && wrapped(core)) text = lead + core.slice(1, -1) + trail;
  if (to === 'parenthetical' && !wrapped(core)) text = `${lead}(${core})${trail}`;
  if (CAPITALS.has(to)) text = capitals(text);
  return { type: to, text };
}
