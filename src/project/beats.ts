/** A beat template labels the scenes of a book with the beats of a story shape (plan D2). */
export interface BeatTemplate {
  id: 'three-acts' | 'save-the-cat' | 'heros-journey';
  title: string;
  beats: { id: string; title: string }[];
}

/** A beat's id is the kebab-case of its title: stored in project.json, so never change one. */
const beats = (...titles: string[]) =>
  titles.map((title) => ({ id: title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''), title }));

export const BEAT_TEMPLATES: readonly BeatTemplate[] = [
  {
    id: 'three-acts',
    title: 'Three acts',
    beats: beats('Setup', 'Inciting incident', 'Threshold', 'Rising action', 'Midpoint', 'Crisis', 'Climax', 'Resolution'),
  },
  {
    id: 'save-the-cat',
    title: 'Save the Cat',
    beats: beats(
      'Opening image', 'Theme stated', 'Set-up', 'Catalyst', 'Debate', 'Break into two', 'B story', 'Fun and games',
      'Midpoint', 'Bad guys close in', 'All is lost', 'Dark night of the soul', 'Break into three', 'Finale', 'Final image',
    ),
  },
  {
    id: 'heros-journey',
    title: 'Hero’s journey',
    beats: beats(
      'Ordinary world', 'Call to adventure', 'Refusal of the call', 'Meeting the mentor', 'Crossing the threshold',
      'Tests, allies and enemies', 'Approach', 'Ordeal', 'Reward', 'The road back', 'Resurrection', 'Return with the elixir',
    ),
  },
];

/**
 * The template a manifest's `beatTemplate` names. An id this version does not know (a newer
 * version's template) is kept in the file but means no template here.
 */
export function beatTemplateOf(id: string | null): BeatTemplate | null {
  return BEAT_TEMPLATES.find((t) => t.id === id) ?? null;
}
