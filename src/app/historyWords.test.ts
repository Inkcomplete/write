import { describe, expect, it } from 'vitest';
import { clearItemLabel, formatWhen, historyIntro, itemsLine, REASON_TEXT, versionsLine, whenInSentence } from './historyWords';

describe('the words of History', () => {
  it('names the item in the intro and the clear button', () => {
    expect(historyIntro('scene')).toBe('Earlier versions of this scene, kept on this device only.');
    expect(historyIntro('note-page')).toBe('Earlier versions of this note page, kept on this device only.');
    expect(historyIntro('entry')).toBe('Earlier versions of this entry, kept on this device only.');
    expect(clearItemLabel('scene')).toBe('Clear this scene’s history');
    expect(historyIntro('card')).toBe('Earlier versions of this card, kept on this device only.');
    expect(clearItemLabel('card')).toBe('Clear this card’s history');
  });

  it('gives each reason its sentence (section F)', () => {
    expect(REASON_TEXT).toMatchObject({
      writing: 'While you were writing',
      pull: 'Before changes arrived from another device',
      'remote-delete': 'Before it was removed on another device',
      conflict: 'Before you settled a conflict',
      assistant: 'Before Claude’s change',
      restore: 'Before you restored an older version',
      replace: 'Before find and replace',
    });
  });

  it('dates as Today, Yesterday or the day in UK order, with the clock', () => {
    const now = new Date(2027, 2, 5, 15, 0);
    const clock = (h: number, m: number) => new Date(2027, 0, 1, h, m).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    expect(formatWhen(new Date(2027, 2, 5, 14, 32).toISOString(), now)).toBe(`Today ${clock(14, 32)}`);
    expect(formatWhen(new Date(2027, 2, 4, 9, 10).toISOString(), now)).toBe(`Yesterday ${clock(9, 10)}`);
    expect(formatWhen(new Date(2027, 2, 3, 21, 5).toISOString(), now)).toBe(`3 March 2027 ${clock(21, 5)}`);
    expect(formatWhen(new Date(2027, 2, 1, 0, 30).toISOString(), new Date(2027, 2, 2, 0, 10))).toBe(`Yesterday ${clock(0, 30)}`);
    expect(formatWhen('not a date', now)).toBe('');
    expect(whenInSentence(`Today ${clock(14, 32)}`)).toBe(`today ${clock(14, 32)}`);
    expect(whenInSentence('3 March 2027 21:05')).toBe('3 March 2027 21:05');
  });

  it('counts versions and items with their size', () => {
    expect(versionsLine(1, 900)).toBe('1 version · 1 kB on this device');
    expect(versionsLine(12, 2_400_000)).toBe('12 versions · 2.4 MB on this device');
    expect(itemsLine(1, 2000)).toBe('1 item · 2 kB');
    expect(itemsLine(4, 8_400_000)).toBe('4 items · 8.4 MB');
  });
});
