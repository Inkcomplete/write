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
    'Keep the writer’s spelling variety (British or American) and their choice of quotation marks and dashes.',
    'If nothing needs correcting, return an empty list.',
  ].join('\n'),
  before: 'Paragraph before (context only)',
  paragraph: 'Paragraph to check',
  after: 'Paragraph after (context only)',
} as const;
