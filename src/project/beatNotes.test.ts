import { describe, expect, it } from 'vitest';
import { BEAT_TEMPLATES } from './beats';
import { BEAT_NOTES } from './beatNotes';

describe('what the beats are for', () => {
  it('every template says where it comes from, and every beat of every template has one plain sentence', () => {
    for (const t of BEAT_TEMPLATES) {
      const notes = BEAT_NOTES[t.id];
      expect(notes.origin.length).toBeGreaterThan(20);
      expect(Object.keys(notes.beats).sort()).toEqual(t.beats.map((b) => b.id).sort());
      for (const b of t.beats) expect(notes.beats[b.id], `${t.id}/${b.id}`).toMatch(/^[A-Z].{15,}\.$/);
    }
  });
});
