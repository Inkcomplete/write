// A screenplay scene's display title (F11): its first heading as printed.
import { describe, expect, it } from 'vitest';
import { headingTitle, scriptSceneTitle } from './sceneTitle';

describe('headingTitle', () => {
  it('drops a scene number, as the PDF does (review M4)', () => {
    expect(headingTitle('INT. DOCK - NIGHT #12#\n\nRain.')).toBe('INT. DOCK - NIGHT');
    expect(headingTitle('INT. DOCK - NIGHT   #1A-2.b#\n')).toBe('INT. DOCK - NIGHT');
  });

  it('keeps a hash that is not a scene number', () => {
    expect(headingTitle('INT. ROOM #12 - DAY\n')).toBe('INT. ROOM #12 - DAY');
  });

  it('is null with no heading, and the front-matter title is used', () => {
    expect(headingTitle('Rain.')).toBeNull();
    expect(scriptSceneTitle('Rain.', 'Dock')).toBe('Dock');
  });
});
