import { describe, expect, it } from 'vitest';
import { BEAT_TEMPLATES, beatTemplateOf } from './beats';

const titles = (id: string) => BEAT_TEMPLATES.find((t) => t.id === id)!.beats.map((b) => b.title);

describe('beat templates', () => {
  it('has the three templates in order, with the titles shown to the writer', () => {
    expect(BEAT_TEMPLATES.map((t) => [t.id, t.title])).toEqual([
      ['three-acts', 'Three acts'],
      ['save-the-cat', 'Save the Cat'],
      ['heros-journey', 'Hero’s journey'],
    ]);
  });

  it('lists each template’s beats in order', () => {
    expect(titles('three-acts')).toEqual([
      'Setup', 'Inciting incident', 'Threshold', 'Rising action', 'Midpoint', 'Crisis', 'Climax', 'Resolution',
    ]);
    expect(titles('save-the-cat')).toEqual([
      'Opening image', 'Theme stated', 'Set-up', 'Catalyst', 'Debate', 'Break into two', 'B story', 'Fun and games',
      'Midpoint', 'Bad guys close in', 'All is lost', 'Dark night of the soul', 'Break into three', 'Finale', 'Final image',
    ]);
    expect(titles('heros-journey')).toEqual([
      'Ordinary world', 'Call to adventure', 'Refusal of the call', 'Meeting the mentor', 'Crossing the threshold',
      'Tests, allies and enemies', 'Approach', 'Ordeal', 'Reward', 'The road back', 'Resurrection', 'Return with the elixir',
    ]);
  });

  it('gives each beat the kebab-case of its title as its id, unique within its template', () => {
    const cat = BEAT_TEMPLATES[1]!.beats;
    expect(cat.find((b) => b.title === 'Set-up')!.id).toBe('set-up');
    expect(cat.find((b) => b.title === 'B story')!.id).toBe('b-story');
    expect(BEAT_TEMPLATES[2]!.beats.find((b) => b.title === 'Tests, allies and enemies')!.id).toBe('tests-allies-and-enemies');
    for (const t of BEAT_TEMPLATES) {
      for (const b of t.beats) expect(b.id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      expect(new Set(t.beats.map((b) => b.id)).size).toBe(t.beats.length);
    }
  });

  it('beatTemplateOf finds a template by id; none, or an id this version does not know, means no template', () => {
    expect(beatTemplateOf('save-the-cat')?.title).toBe('Save the Cat');
    expect(beatTemplateOf(null)).toBeNull();
    expect(beatTemplateOf('snowflake')).toBeNull();
  });
});
