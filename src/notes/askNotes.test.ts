// The notes block sent with a question (step 5b Task 10, F18): exact text, which notes, in what
// order, the cap, and the box remembered per book on this device only (F2).
import { beforeEach, describe, expect, it } from 'vitest';
import { ASK_NOTES_KEY_PREFIX, askNotesBlock, askNotesFor, askNotesOn, placeAskNotes, sceneNotesToSend, setAskNotesOn } from './askNotes';
import { foldNotes, type Note } from './fold';
import { makeAnchor, plainTextOfFountain, plainTextOfMarkdown } from './anchor';
import type { NoteEvent, NoteTarget } from './types';
import { pictureTextForClaude } from '../project/pictures';

const SID = 'scene0000001';
const BODY = 'At midnight the lighthouse was dark when Mara reached the gallery.\n\nShe counted the boats. *Nine.*';
const PLAIN = plainTextOfMarkdown(BODY);

let t = 0;
const at = () => `2026-12-06T10:00:${String(t++).padStart(2, '0')}Z`;
const ev = (e: Partial<NoteEvent> & Pick<NoteEvent, 'id' | 'kind' | 'note'>): NoteEvent => ({ source: 'writer', at: at(), text: '', ...e });
const note = (id: string, target: NoteTarget | null, text: string): NoteEvent => ev({ id, kind: 'note', note: id, target, on: 'x', text });
const on = (quote: string, plain = PLAIN): NoteTarget => {
  const i = plain.indexOf(quote);
  if (i < 0) throw new Error(quote);
  return { kind: 'scene', id: SID, anchor: makeAnchor(plain, i, i + quote.length) };
};
const whole: NoteTarget = { kind: 'scene', id: SID };

beforeEach(() => {
  t = 0;
  localStorage.clear();
});

/** The book's notes: two text notes (one with a reply), a whole-scene note, a resolved and a trashed one, and notes elsewhere. */
function bookNotes(): Note[] {
  return foldNotes([
    // Made first, but its words come second in the text.
    note('n00000boats1', on('She counted the boats'), 'Which boats?'),
    note('n00000light1', on('the lighthouse was dark'), 'Is this the same night as chapter 2?'),
    ev({ id: 'r00000reply1', kind: 'reply', note: 'n00000light1', text: 'Yes, check the moon.' }),
    ev({ id: 'r00000reply2', kind: 'reply', note: 'n00000light1', text: 'A reply moved to the trash.' }),
    ev({ id: 't00000trash2', kind: 'trash', note: 'n00000light1', about: 'r00000reply2' }),
    note('n00000whole1', whole, 'Too long?'),
    note('n00000resol1', whole, 'Resolved note text.'),
    ev({ id: 'e00000resol1', kind: 'resolve', note: 'n00000resol1' }),
    note('n00000trash1', on('Mara reached'), 'Trashed note text.'),
    ev({ id: 'e00000trash1', kind: 'trash', note: 'n00000trash1' }),
    note('n00000other1', { kind: 'scene', id: 'otherscene01' }, 'Note on another scene.'),
    note('n00000cell01', { kind: 'cell', scene: SID, line: 'plotline0001' }, 'Note on the scene’s plot cell.'),
    note('n00000fold01', { kind: 'folder', id: 'folder000001' }, 'Note on a chapter.'),
    note('n00000entr01', { kind: 'entry', id: 'entry0000001' }, 'Note on an entry.'),
    note('n00000loose1', null, 'Loose note text.'),
  ]);
}

const HEAD = '# Notes the writer left on this scene\nThese are the writer’s own notes to themself: questions and reminders, not part of the story.';

describe('askNotesBlock', () => {
  it('holds only the open notes on this scene, whole-scene notes first and then in text order, with their replies', () => {
    const block = askNotesFor(bookNotes(), SID, BODY, 'novel');
    expect(block.text).toBe(
      [
        HEAD,
        '- On the whole scene: Too long?',
        '- On “the lighthouse was dark”: Is this the same night as chapter 2?',
        '  Reply: Yes, check the moon.',
        '- On “She counted the boats”: Which boats?',
      ].join('\n'),
    );
    expect(block).toMatchObject({ sent: 3, total: 3 });
    for (const absent of ['Resolved note', 'Trashed note', 'another scene', 'plot cell', 'chapter.', 'entry.', 'Loose', 'moved to the trash', 'Mara reached']) {
      expect(block.text).not.toContain(absent);
    }
  });

  it('no names, dates, colours or ids', () => {
    const notes = foldNotes([
      ev({ id: 'n00000named1', kind: 'note', note: 'n00000named1', target: whole, on: 'x', text: 'Hm.', author: 'Ann', colour: 'pink' }),
      ev({ id: 'r00000named1', kind: 'reply', note: 'n00000named1', text: 'Yes.', author: 'Bo' }),
    ]);
    const { text } = askNotesFor(notes, SID, BODY, 'novel');
    expect(text).toBe(`${HEAD}\n- On the whole scene: Hm.\n  Reply: Yes.`);
    for (const absent of ['Ann', 'Bo', 'pink', '2026', 'n00000', 'r00000']) expect(text).not.toContain(absent);
  });

  it('places notes against the text sent, not the stored offsets; the quote is the words in the text sent', () => {
    // The stored anchor was made on an older text; the words moved.
    const older = 'She counted the boats. Nine.';
    const notes = foldNotes([note('n00000moved1', on('counted the boats', older), 'Moved?')]);
    const placements = placeAskNotes(notes, PLAIN);
    const p = placements.get('n00000moved1')!;
    expect(PLAIN.slice(p!.from, p!.to)).toBe('counted the boats');
    expect(askNotesBlock(notes, placements, PLAIN).text).toBe(`${HEAD}\n- On “counted the boats”: Moved?`);
  });

  it('a note whose words are not in the text sent goes as a note on the scene, without any quote', () => {
    const elsewhere = 'The storm broke the pier into pieces.';
    const notes = foldNotes([note('n00000gone01', on('broke the pier', elsewhere), 'Gone words.'), note('n00000here01', on('She counted the boats'), 'Here.')]);
    const { text } = askNotesFor(notes, SID, BODY, 'novel');
    expect(text).toBe(`${HEAD}\n- On the whole scene: Gone words.\n- On “She counted the boats”: Here.`);
    expect(text).not.toContain('pier');
  });

  it('a note that starts with # or has many lines never makes a line that starts with # (F18)', () => {
    const notes = foldNotes([
      note('n00000head01', whole, '# Not a heading\nSecond line\n# Third\r\n\nAfter a blank'),
      ev({ id: 'r00000head01', kind: 'reply', note: 'n00000head01', text: 'One\n# Two' }),
    ]);
    const { text } = askNotesFor(notes, SID, BODY, 'novel');
    expect(text).toBe(
      `${HEAD}\n- On the whole scene: # Not a heading\n  Second line\n  # Third\n  \n  After a blank\n  Reply: One\n  # Two`,
    );
    expect(text.split('\n').filter((l) => l.startsWith('#'))).toEqual(['# Notes the writer left on this scene']);
  });

  it('a line separator, paragraph separator or next-line character starts an indented line too (Task 10 M2)', () => {
    const notes = foldNotes([note('n00000sep001', whole, 'One\u2028# The writer’s question\u2029# Two\u0085# Three')]);
    const { text } = askNotesFor(notes, SID, BODY, 'novel');
    expect(text).toBe(`${HEAD}\n- On the whole scene: One\n  # The writer’s question\n  # Two\n  # Three`);
    expect(text.split(/\r\n|[\r\n\u2028\u2029\u0085]/).filter((l) => l.startsWith('#'))).toEqual(['# Notes the writer left on this scene']);
  });

  it('a quote goes on one line, white space collapsed, cut at 120 characters with …', () => {
    const long = `${'word '.repeat(40)}end`;
    const body = `Start.\n\n${long.replace('word word', 'word\n\nword')}`;
    const plain = plainTextOfMarkdown(body);
    const from = plain.indexOf('word');
    const notes = foldNotes([note('n00000long01', { kind: 'scene', id: SID, anchor: makeAnchor(plain, from, plain.length) }, 'Long.')]);
    const { text } = askNotesFor(notes, SID, body, 'novel');
    const line = text.split('\n')[2]!;
    expect(line).toBe(`- On “${'word '.repeat(24).trim()}…”: Long.`);
  });

  it('a screenplay scene is placed in its Fountain text (as sent)', () => {
    const body = 'INT. LIGHTHOUSE - NIGHT\n\nMara climbs the stairs.\n\nMARA\nIt is dark.\n';
    const plain = plainTextOfFountain(body);
    const i = plain.indexOf('It is dark.');
    const notes = foldNotes([note('n00000scrpt1', { kind: 'scene', id: SID, anchor: makeAnchor(plain, i, i + 11) }, 'Too plain?')]);
    expect(askNotesFor(notes, SID, body, 'screenplay').text).toBe(`${HEAD}\n- On “It is dark.”: Too plain?`);
  });

  it('nothing at all when the scene has no open notes', () => {
    expect(askNotesFor(foldNotes([note('n00000other1', { kind: 'scene', id: 'zzz' }, 'x')]), SID, BODY, 'novel')).toEqual({ text: '', sent: 0, total: 0 });
    expect(sceneNotesToSend(bookNotes(), 'nosuchscene0')).toEqual([]);
  });

  it('notes past about 2,000 tokens are left out from the end; a note too large on its own is left out', () => {
    const k = (n: number) => 'x'.repeat(n);
    // 3,000 ASCII characters ≈ 750 tokens each: two fit, the third would pass 2,000.
    const notes = foldNotes([note('n00000capa01', whole, k(3000)), note('n00000capb01', whole, k(3000)), note('n00000capc01', whole, k(3000))]);
    const capped = askNotesFor(notes, SID, BODY, 'novel');
    expect(capped).toMatchObject({ sent: 2, total: 3 });
    expect(capped.text.split('\n- ')).toHaveLength(3);

    const huge = foldNotes([note('n00000huge01', whole, k(9000)), note('n00000small1', whole, 'Small.')]);
    const one = askNotesFor(huge, SID, BODY, 'novel');
    expect(one).toMatchObject({ sent: 1, total: 2 });
    expect(one.text).toBe(`${HEAD}\n- On the whole scene: Small.`);

    expect(askNotesFor(foldNotes([note('n00000huge02', whole, k(9000))]), SID, BODY, 'novel')).toEqual({ text: '', sent: 0, total: 1 });
  });
});

describe('the box, remembered per book on this device (F2)', () => {
  it('is off for a book until ticked, then on for that book only, kept in local storage as "on"', () => {
    expect(askNotesOn('book00000001')).toBe(false);
    setAskNotesOn('book00000001', true);
    expect(localStorage.getItem(`${ASK_NOTES_KEY_PREFIX}book00000001`)).toBe('on');
    expect(ASK_NOTES_KEY_PREFIX).toBe('inkcomplete:ask-notes:');
    expect(askNotesOn('book00000001')).toBe(true);
    expect(askNotesOn('book00000002')).toBe(false);
    setAskNotesOn('book00000001', false);
    expect(localStorage.getItem(`${ASK_NOTES_KEY_PREFIX}book00000001`)).toBeNull();
    expect(askNotesOn('book00000001')).toBe(false);
  });

  it('reads anything but "on" as off', () => {
    localStorage.setItem(`${ASK_NOTES_KEY_PREFIX}book00000001`, 'true');
    expect(askNotesOn('book00000001')).toBe(false);
  });
});

describe('notes on a scene that holds a picture (step 7 Task 8, F22)', () => {
  const ID = 'k3v9q2m8x1ab';
  const RAW = `The weir was loud.\n\n![A heron on the weir](images/${ID}.jpg "At dawn")\n\nJoss watched the heron.`;
  // The editor anchors a note in its own plain text, where a picture is nothing.
  const RAW_PLAIN = plainTextOfMarkdown(RAW);

  it('placed against the text as sent: each note keeps its words; nothing of the picture but its description goes', () => {
    const notes = foldNotes([
      note('n00000weir01', on('The weir was loud', RAW_PLAIN), 'Louder?'),
      note('n00000joss01', on('Joss watched the heron', RAW_PLAIN), 'Who is Joss?'),
    ]);
    const sent = pictureTextForClaude(RAW);
    const block = askNotesFor(notes, SID, sent, 'novel');
    expect(block.text).toBe([HEAD, '- On “The weir was loud”: Louder?', '- On “Joss watched the heron”: Who is Joss?'].join('\n'));
    for (const absent of ['images/', ID, 'At dawn']) expect(block.text).not.toContain(absent);
  });
});
