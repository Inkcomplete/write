// Check the selection (Rule the World): the request that checks a passage the writer highlighted
// against the world's rules, and how its answer is read. Pure: the same world and passage give the
// same bytes.
//
// Sent: the instructions; in the cached part, the world's rules block exactly as scene notes send it
// (buildWorldRules, so the cache is shared with them); after it, the passage alone, under its own
// heading. Nothing else: not the rest of the scene, its title, the other scenes, the outline or the
// story bible. The passage is plain text, one line per paragraph or list item; a picture line goes
// as its description (pictureMarker), never its path; no line of it can pass for a heading.
//
// `sent` is built from the very lists the request is written from, so "What is sent" says exactly
// what goes.
import { isPictureMarker, parsePictureLine, pictureMarker } from '../project/pictures';
import { countWords } from '../project/wordCount';
import { SELECTION_LIMITS } from './defaults';
import { WORLD_SELECTION_TEXT as S } from './prompts';
import { buildWorldRules, noHeadings, type WorldRuleRef } from './worldRules';

/** Structured output: `{ findings: { rule, quote, note }[] }`, every object closed. */
export const SELECTION_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['findings'],
  properties: {
    findings: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['rule', 'quote', 'note'],
        properties: { rule: { type: 'integer' }, quote: { type: 'string' }, note: { type: 'string' } },
      },
    },
  },
} as const;

export interface SelectionCheck {
  instructions: string;
  stable: string[];
  volatile: string;
  /** The passage exactly as it goes in `volatile`, under its heading: findings' quotes are looked for in it. */
  passage: string;
  schema: typeof SELECTION_SCHEMA;
  /** What goes: the passage's words, the settled rules sent by title, and how many settled cards did not fit. */
  sent: { words: number; settled: string[]; leftOut: number };
  /** The rules sent, by number: a finding is read against these. */
  rules: WorldRuleRef[];
}

export interface SelectionFinding {
  quote: string;
  note: string;
  rule: { cardId: string; title: string };
  /** Whether the quote occurs in the passage as sent (spaces folded, curly and straight quotes alike). */
  inPassage: boolean;
}

/** The passage as sent: trimmed, each picture line as its description. */
function passageLines(passage: string): { text: string; picture: boolean }[] {
  return passage
    .trim()
    .split('\n')
    .map((line) => {
      const p = parsePictureLine(line.trim());
      if (p) return { text: pictureMarker(p.description), picture: true };
      return { text: line, picture: isPictureMarker(line.trim()) };
    });
}

/** The passage's words as the writer counts them: a picture holds none. */
export function passageWords(passage: string): number {
  return countWords(
    passageLines(passage)
      .filter((l) => !l.picture)
      .map((l) => l.text)
      .join('\n'),
  );
}

/** The request that checks `passage` against the world's rules, or null when no Settled card is on a live board. */
export function buildSelectionCheck(world: Parameters<typeof buildWorldRules>[0], passage: string): SelectionCheck | null {
  const rules = buildWorldRules(world);
  if (!rules) return null;
  const lines = passageLines(passage);
  const text = noHeadings(lines.map((l) => l.text).join('\n'));
  return {
    instructions: S.instructions,
    stable: [rules.block],
    volatile: `# ${S.passage}\n${text}`,
    passage: text,
    schema: SELECTION_SCHEMA,
    sent: { words: passageWords(passage), settled: rules.rules.map((r) => r.title), leftOut: rules.leftOut.length },
    rules: rules.rules,
  };
}

const count = (n: number, one: string, many: string): string => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`;

/** `Sent: the highlighted text (128 words) and 23 settled cards. The rest of the scene is not sent.`, and the settled cards that did not fit. */
export function selectionSentText(sent: SelectionCheck['sent']): string {
  const left = sent.leftOut
    ? ` ${count(sent.leftOut, 'settled card does', 'settled cards do')} not fit and ${sent.leftOut === 1 ? 'is' : 'are'} not sent.`
    : '';
  return `Sent: the highlighted text (${count(sent.words, 'word', 'words')}) and ${count(sent.settled.length, 'settled card', 'settled cards')}. The rest of the scene is not sent.${left}`;
}

/** For finding a quote: every run of white space one space, curly and straight quotes alike. */
const folded = (text: string): string =>
  text
    .replace(/\s+/g, ' ')
    .replace(/[\u201c\u201d\u201e\u201f\u2033]/g, '"')
    .replace(/[\u2018\u2019\u201a\u201b\u2032]/g, "'")
    .trim();

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * The answer's findings, checked; null if the answer does not have the expected shape. A finding
 * whose `rule` is not the number of a rule that was sent is dropped (compared with `===`, as
 * readNotesAnswer does); one whose quote is not in `passage` (the text as sent) is kept, marked so. At most
 * SELECTION_LIMITS.maxFindings.
 */
export function readSelectionFindings(value: unknown, rules: readonly WorldRuleRef[], passage: string): SelectionFinding[] | null {
  if (!isObject(value) || !Array.isArray(value.findings)) return null;
  const out: SelectionFinding[] = [];
  const sent = folded(passage);
  for (const raw of value.findings) {
    if (out.length >= SELECTION_LIMITS.maxFindings) break;
    if (!isObject(raw) || typeof raw.quote !== 'string' || typeof raw.note !== 'string') continue;
    const rule = rules.find((r) => r.number === raw.rule);
    const quote = raw.quote.trim();
    const note = raw.note.trim();
    if (!rule || quote === '' || note === '') continue;
    out.push({ quote, note, rule: { cardId: rule.cardId, title: rule.title }, inPassage: sent.includes(folded(quote)) });
  }
  return out;
}
