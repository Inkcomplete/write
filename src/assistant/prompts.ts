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
