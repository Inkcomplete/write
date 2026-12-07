// What each beat template is and what each of its beats is for (owner, step 7): shown from the “i”
// beside the Beat template chooser on the plot grid. Written for this app in its own words; the
// template and beat names stay as they are in beats.ts.
import type { BeatTemplate } from './beats';

export interface TemplateNotes {
  /** Where the template comes from, in one line. */
  origin: string;
  /** What each beat is for, by beat id. */
  beats: Record<string, string>;
}

export const BEAT_NOTES: Record<BeatTemplate['id'], TemplateNotes> = {
  'three-acts': {
    origin: 'The classical shape of a story: a beginning, a middle and an end. The eight beats are this app’s own selection.',
    beats: {
      setup: 'Shows who the story is about and what their life is like before anything changes.',
      'inciting-incident': 'Something happens that upsets that life and starts the story moving.',
      threshold: 'The main character commits and steps into the problem; there is no easy way back.',
      'rising-action': 'Attempts, setbacks and complications that raise the stakes step by step.',
      midpoint: 'A turn in the middle that changes what the character knows or wants.',
      crisis: 'Things are at their worst and the character must make a hard choice.',
      climax: 'The decisive confrontation, where the main question of the story is answered.',
      resolution: 'The dust settles and we see what has changed, and what it cost.',
    },
  },
  'save-the-cat': {
    origin: 'Blake Snyder’s beat sheet, from his 2005 book on writing screenplays.',
    beats: {
      'opening-image': 'A first picture of the world and the main character, to compare with the ending.',
      'theme-stated': 'Someone hints at the lesson the main character will have to learn, though they miss it.',
      'set-up': 'Introduces the main character’s world, the people in it and what is missing from their life.',
      catalyst: 'The event that knocks the main character’s life off its usual course.',
      debate: 'The main character hesitates and weighs whether to act at all.',
      'break-into-two': 'The main character chooses to act and enters a new situation.',
      'b-story': 'A second thread, often a relationship, that carries the story’s deeper meaning.',
      'fun-and-games': 'The new situation explored for what it offers: the part readers came for.',
      midpoint: 'A false victory or a false defeat that raises the stakes for the second half.',
      'bad-guys-close-in': 'Pressure grows from outside and doubts grow within.',
      'all-is-lost': 'The lowest point: a loss that makes success seem impossible.',
      'dark-night-of-the-soul': 'The main character sits with that loss and finds what they need to go on.',
      'break-into-three': 'A new idea or understanding shows the way forward.',
      finale: 'The main character puts what they have learned to use and settles the conflict.',
      'final-image': 'A last picture that mirrors the first and shows how much has changed.',
    },
  },
  'heros-journey': {
    origin: 'Joseph Campbell’s idea of the hero’s journey (1949), in the twelve stages Christopher Vogler set out for writers.',
    beats: {
      'ordinary-world': 'The hero’s everyday life, so we can see what the adventure takes them away from.',
      'call-to-adventure': 'A problem or an offer that asks the hero to leave that life.',
      'refusal-of-the-call': 'Fear or duty makes the hero hold back at first.',
      'meeting-the-mentor': 'Someone gives the hero advice, help or courage to go.',
      'crossing-the-threshold': 'The hero leaves the familiar world and enters the unknown one.',
      'tests-allies-and-enemies': 'The hero learns the rules of the new world and finds out who is on which side.',
      approach: 'The hero gets ready for the greatest danger and moves towards it.',
      ordeal: 'A central trial in which the hero faces their deepest fear and nearly fails.',
      reward: 'Having survived, the hero gains something: an object, knowledge or a new strength.',
      'the-road-back': 'The hero sets out for home, and the danger follows.',
      resurrection: 'A final test in which the hero must use everything they have learned.',
      'return-with-the-elixir': 'The hero comes home changed, bringing something that helps others.',
    },
  },
};
