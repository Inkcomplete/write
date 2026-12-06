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
