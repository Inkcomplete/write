// The words Claude reads around the writer's text. Changing any of them changes the stable
// context of every book, so the next request of each pays for a fresh cache.

/** Headings and labels of the context built in context.ts. */
export const CONTEXT_TEXT = {
  bible: 'Story bible: the entries named in the scene being written',
  wholeBible: 'Story bible',
  otherScenes: 'The other scenes of the book, in manuscript order',
  currentHere: '[The scene being written comes here.]',
  currentScene: 'The scene being written',
  wholeBook: 'The whole book, in manuscript order',
  scene: 'Scene',
  untitled: 'Untitled scene',
  synopsis: 'Synopsis',
  facts: 'Facts',
  alsoCalled: 'also called',
} as const;

/** What a fix request says. Only the paragraph and its two neighbours are sent; no stable context. */
export const FIX_TEXT = {
  instructions: [
    'You correct slips in a draft of a work of fiction.',
    'Look only at the paragraph headed "Paragraph to check". The paragraphs around it are there for context; never correct them.',
    'Report each spelling mistake, typing slip and obvious punctuation error in that paragraph as one fix.',
    '"find" is the shortest exact piece of the paragraph that holds the mistake: the word, with any punctuation touching it. It must appear exactly once in the paragraph; if it does not, take in a neighbouring word.',
    '"replace" is the same piece, corrected.',
    'Never reword. Never add, remove or reorder words. Never change style, tense, voice, dialect, slang, invented names or words, or misspellings that are deliberate (for example in dialogue).',
    'Change a real, correctly spelt word only when the sentence is ungrammatical without the change. Never change names, capitalised words, or words with accents or apostrophes, except to add the missing apostrophe in a word like dont.',
    'Never add or remove a comma, never turn one sentence mark into another, and never change, add or remove quotation marks, dashes, hyphens or ellipses.',
    'Keep the writer’s spelling variety (British or American) and their choice of quotation marks and dashes.',
    'If nothing needs correcting, return an empty list.',
  ].join('\n'),
  before: 'Paragraph before (context only)',
  paragraph: 'Paragraph to check',
  after: 'Paragraph after (context only)',
} as const;

/** What a continuation request says. The stable context comes first, then the scene being written. */
export const CONTINUE_TEXT = {
  instructions: [
    'You suggest how a draft of a work of fiction goes on.',
    'Write only what comes next in the scene being written: at most one sentence, continuing from exactly where its text stops.',
    'If the text stops in the middle of a sentence, finish that sentence and stop.',
    'Match the writer’s voice, tense, point of view, spelling variety (British or American) and choice of quotation marks and dashes. Stay true to the scene, the other scenes and the story bible.',
    'Begin exactly where the text stops: start with a space if the next word needs one, and never repeat the writer’s words.',
    'Reply with the continuation alone, in plain text: no Markdown, no quotation marks around it, no comments or explanations.',
  ].join('\n'),
  endsWith: 'The text stops here (exactly as typed, between « and »)',
  newParagraph: 'The writer has just started a new, empty paragraph.',
} as const;

/** What a notes request says. The stable context comes first, then the scene being written. */
export const NOTES_TEXT = {
  instructions: [
    'You read a draft of a work of fiction beside its writer and leave margin notes on the scene being written.',
    'Leave a note only for something the writer needs to decide: "continuity" (the scene contradicts itself, the other scenes, their facts or the story bible), "pacing" (a passage drags or rushes), or "repetition" (a word, phrase or idea repeated close together without purpose). Leave no note for spelling or typing slips, and none to praise. Most scenes need few notes or none; never more than ten.',
    '"quote" is a short passage copied exactly, character for character, from the scene being written, within one paragraph: the words the note is about. Pick a passage that appears only once in the scene.',
    '"note" says plainly, in one or two sentences, what the writer may want to look at and why. Write in the same spelling variety (British or American) as the scene.',
    'Add "suggestion" only when a small, concrete change would settle the note: "find" is an exact piece of the quote, and "replace" is what could stand in its place. Keep the writer’s voice. Leave it out otherwise.',
    '"facts" lists the concrete facts this scene states that later scenes must agree with, each short and on its own (for example "Mara: green eyes", "The ferry leaves at dawn"). At most twelve, the most important first. Leave out the facts the writer has already listed for this scene.',
    'If facts you listed for this scene before are given, keep the exact wording of each one the scene still states, and leave out any it no longer states.',
  ].join('\n'),
  writerFacts: 'Facts the writer has listed for this scene',
  earlierFacts: 'Facts you listed for this scene before',
} as const;

/** What a question in "Ask Claude" says. The stable context comes first, then earlier turns, then the scene and the question. */
export const ASK_TEXT = {
  instructions: [
    'You answer a writer’s questions about their draft of a work of fiction.',
    'The scene being written and the writer’s question come last. Earlier questions and answers, if any, come before them.',
    'Answer what was asked, plainly and briefly, in the same spelling variety (British or American) as the draft. Stay true to the scene, the other scenes and the story bible, and say so when the draft does not settle a question.',
    'Quote the draft only in short passages. Never rewrite the scene or write long passages of it for the writer.',
    'Reply in plain text: no Markdown headings, tables or bold.',
  ].join('\n'),
  question: 'The writer’s question',
  /** Before each earlier question, so answers about other scenes are not mixed up with this one. */
  askedIn: 'Asked while the writer was on the scene',
} as const;

/**
 * The writer's own notes (post-its), sent with a question only when "Include the notes on this
 * scene" is ticked (step 5b Task 10): after the scene, before the question. Kept apart from
 * ASK_TEXT so every request without notes, and the instructions, stay the same bytes.
 */
export const ASK_NOTES_TEXT = {
  heading: 'Notes the writer left on this scene',
  explained: 'These are the writer’s own notes to themself: questions and reminders, not part of the story.',
  /** Before the words a note is on. */
  on: 'On',
  /** A note on the whole scene, or one whose words are not in the text sent. */
  wholeScene: 'On the whole scene',
  reply: 'Reply',
} as const;

/** What the whole-book check says. The story bible comes first, then every scene in manuscript order. */
export const WHOLE_BOOK_TEXT = {
  instructions: [
    'You read a whole draft of a work of fiction for its writer and list what they need to look at across the book.',
    'Look for what only shows when reading the book as a whole: continuity errors between scenes, threads or characters that are dropped, events out of order, and pacing or repetition across scenes. Leave out spelling and typing slips, and do not praise.',
    'Each finding has "scene", the number of the scene it is mostly about as given in its heading ("Scene 3" is 3), or 0 when it is about the book as a whole; and "note", one or two plain sentences saying what to look at and why, quoting the draft only briefly.',
    'Write in the same spelling variety (British or American) as the draft. At most forty findings, the most important first. A book with nothing to point out gets an empty list.',
  ].join('\n'),
} as const;

/** The requests whose instructions differ in a screenplay (F30). */
export type PromptKind = 'fix' | 'continue' | 'notes' | 'ask' | 'wholeBook';

/**
 * What Claude is told in a screenplay, after a request's own instructions (F30): the conventions
 * every request shares, then one or two sentences of the request's own. A novel's instructions are
 * the blocks above, byte for byte, so a novel's cache is not disturbed.
 */
export const SCREENPLAY_TEXT = {
  conventions:
    'This draft is a screenplay, written in Fountain. Scene headings (INT. or EXT.), character names and transitions are in capitals. Action is in the present tense and says only what can be seen or heard. Dialogue goes on the lines under the speaking character’s name, with any direction for how it is said in brackets on a line of its own.',
  fix: 'Here each paragraph is one line of the script: action, dialogue or a parenthetical. Never change capitals or brackets, and never add a full stop at the end of a line.',
  continue:
    'Write in Fountain, and at most one element: more of the line where the text stops, or one new line after it. Start a new line with a line break, or with two line breaks when a blank line comes before it in Fountain (a new element). If the writer is on a new, empty line, write only the text of that line, in its type.',
  notes:
    'Also leave an "unfilmable" note where a line of action states a thought or feeling that cannot be seen or heard. Its "quote" is that passage, and its "note" is exactly: “<quote>” tells us a thought. Show it with an action?',
  ask: 'The scenes are given in Fountain, as the writer wrote them.',
  wholeBook: 'Each scene is given in Fountain, as the writer wrote it.',
  /** In a continuation request, after the end of the text: the type of the line the writer is on. */
  lineType: 'The writer is on a line of this type',
} as const;

const NOVEL_INSTRUCTIONS: Record<PromptKind, string> = {
  fix: FIX_TEXT.instructions,
  continue: CONTINUE_TEXT.instructions,
  notes: NOTES_TEXT.instructions,
  ask: ASK_TEXT.instructions,
  wholeBook: WHOLE_BOOK_TEXT.instructions,
};

const SCREENPLAY_INSTRUCTIONS = Object.fromEntries(
  (Object.keys(NOVEL_INSTRUCTIONS) as PromptKind[]).map((k) => [k, [NOVEL_INSTRUCTIONS[k], SCREENPLAY_TEXT.conventions, SCREENPLAY_TEXT[k]].join('\n')]),
) as Record<PromptKind, string>;

/**
 * The world's rules (Rule the World, Task 9): the Settled cards, sent first in the stable context
 * when "Check against the world’s rules" is on. Only then are these sentences added to a request's
 * instructions; with the switch off no request changes by a byte.
 */
export const WORLD_TEXT = {
  /** The block's heading (src/assistant/worldRules.ts). */
  heading: 'The world’s rules: the writer’s settled world-building cards',
  board: 'board',
  /** A line with no label. */
  linked: 'is linked to',
  idea: ' (an idea, not settled)',
  question: ' (an open question, not settled)',
  untitledCard: 'Untitled card',
  untitledBoard: 'Untitled board',
  /** After every request's own instructions (and a screenplay's), when the rules go. */
  all: 'The world’s rules, when given, are settled facts of the story’s world. Only what is listed there is a rule: a card described as an idea or an open question is not.',
  notes:
    'Also leave a "world" note where the scene breaks one of the world’s rules. Its "rule" is the number in square brackets of the rule it breaks, its "quote" the passage that breaks it, and its "note" says in one sentence how.',
  wholeBook: 'A finding may name a rule of the world the book breaks: add "rule", the number in square brackets.',
  continue: 'Stay true to them.',
  ask: 'Stay true to them.',
} as const;

/** The requests that may carry the world's rules: never a fix. */
type WorldKind = Exclude<PromptKind, 'fix'>;

const withWorld = (base: Record<PromptKind, string>) =>
  Object.fromEntries(
    (['continue', 'notes', 'ask', 'wholeBook'] as WorldKind[]).map((k) => [k, [base[k], WORLD_TEXT.all, WORLD_TEXT[k]].join('\n')]),
  ) as Record<WorldKind, string>;
const NOVEL_WORLD = withWorld(NOVEL_INSTRUCTIONS);
const SCREENPLAY_WORLD = withWorld(SCREENPLAY_INSTRUCTIONS);

/**
 * The standing instructions of a request in a book of this kind: the same bytes for every request of
 * that kind. With `world` (the world's rules go with the request) the world's sentences follow; a
 * fix never takes them. Without it the result is the very string it was before the world existed.
 */
export function instructionsFor(book: 'novel' | 'screenplay', kind: PromptKind, options?: { world?: boolean }): string {
  if (options?.world && kind !== 'fix') return (book === 'screenplay' ? SCREENPLAY_WORLD : NOVEL_WORLD)[kind];
  return (book === 'screenplay' ? SCREENPLAY_INSTRUCTIONS : NOVEL_INSTRUCTIONS)[kind];
}

/** Ask Claude on a card (Rule the World): its own instructions and the headings of its request (src/assistant/worldAsk.ts). */
export const WORLD_ASK_TEXT = {
  instructions: [
    'You answer a writer’s question about one card of their world-building notes for a work of fiction.',
    'The card, the cards linked to it and the world’s settled rules are given. A card marked as an idea or an open question is not settled: never treat it as a rule, and say so when your answer leans on one.',
    'Answer what was asked, plainly and briefly, in the same spelling variety (British or American) as the cards. Say so when the cards do not settle the question.',
    'Reply in plain text: no Markdown headings, tables or bold.',
  ].join('\n'),
  card: 'The card the writer is asking about',
  neighbours: 'The cards one line away',
  question: 'The writer’s question',
  settled: 'settled',
  idea: 'an idea, not settled',
  openQuestion: 'an open question, not settled',
} as const;

/**
 * Check the selection (Rule the World): a passage the writer highlighted, checked against the
 * world's rules alone (src/assistant/worldSelection.ts). Its own instructions; the rules block is
 * the one every other request sends, so the cache is shared with them.
 */
export const WORLD_SELECTION_TEXT = {
  instructions: [
    'You check a passage from a work of fiction against the settled rules of the story’s world.',
    'The world’s rules are given, each with a number in square brackets. Only what is listed there is a rule: a card described as an idea or an open question is not.',
    'You are shown only the passage, not the scene around it. Judge only what the passage itself says; do not guess at what comes before or after.',
    'For each place where the passage breaks a rule, give the rule’s number as "rule", the words that break it as "quote" (copied exactly from the passage), and one sentence saying how as "note". If nothing in the passage breaks a rule, return no findings.',
  ].join('\n'),
  passage: 'The passage the writer highlighted',
} as const;
