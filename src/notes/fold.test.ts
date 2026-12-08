import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { deletedForGood, filesOfNote, foldNotes, goneOf, isForGood, isRefresh, sumsOf, wordsSum } from './fold';
import type { Note } from './fold';
import type { NoteEvent, NoteTarget } from './types';

const T = (n: number) => new Date(Date.UTC(2026, 11, 6, 9, 0, n)).toISOString();
const anchor = { quote: 'the lighthouse was dark', prefix: 'and ', suffix: '.', start: 4 };
const scene: NoteTarget = { kind: 'scene', id: 'scene1', anchor };

let seq = 0;
const ev = (e: Partial<NoteEvent> & Pick<NoteEvent, 'kind' | 'note'>, at = T(++seq)): NoteEvent => ({
  id: `e${String(++seq).padStart(4, '0')}`,
  source: 'writer',
  at,
  text: '',
  ...e,
});
const note = (id: string, text: string, at: string, more: Partial<NoteEvent> = {}): NoteEvent => ({
  id,
  kind: 'note',
  note: id,
  target: scene,
  on: '2.3 Night ferry',
  source: 'writer',
  at,
  text,
  ...more,
});

const only = (events: NoteEvent[]): Note => {
  const notes = foldNotes(events);
  expect(notes).toHaveLength(1);
  return notes[0]!;
};

/** Every ordering of a short list. */
function permutations<T>(list: T[]): T[][] {
  if (list.length <= 1) return [list];
  return list.flatMap((x, i) => permutations([...list.slice(0, i), ...list.slice(i + 1)]).map((rest) => [x, ...rest]));
}

/** mulberry32 */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function shuffle<T>(list: T[], random: () => number): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

describe('foldNotes', () => {
  it('a note alone', () => {
    const n = only([note('n1', 'Is the light on?', T(1), { author: 'Ann' })]);
    expect(n).toEqual({
      id: 'n1',
      text: 'Is the light on?',
      author: 'Ann',
      source: 'writer',
      at: T(1),
      leaves: ['n1'],
      others: [],
      trashed: false,
      target: scene,
      on: '2.3 Night ferry',
      colour: 'yellow',
      status: 'open',
      replies: [],
      updated: T(1),
    });
  });

  it('a note from Claude keeps its source; a note with no author has none', () => {
    const n = only([note('n1', 'x', T(1), { source: 'claude' })]);
    expect(n.source).toBe('claude');
    expect('author' in n).toBe(false);
  });

  it('replies in order of time, then id; updated is the newest event', () => {
    const events = [
      note('n1', 'Q', T(1)),
      ev({ id: 'rb', kind: 'reply', note: 'n1', text: 'second (same time, higher id)' }, T(5)),
      ev({ id: 'ra', kind: 'reply', note: 'n1', text: 'first (same time, lower id)' }, T(5)),
      ev({ id: 'r0', kind: 'reply', note: 'n1', text: 'earliest', author: 'Bo' }, T(3)),
    ];
    const n = only(events);
    expect(n.replies.map((r) => [r.id, r.text])).toEqual([
      ['r0', 'earliest'],
      ['ra', 'first (same time, lower id)'],
      ['rb', 'second (same time, higher id)'],
    ]);
    expect(n.replies[0]).toEqual({ id: 'r0', text: 'earliest', author: 'Bo', source: 'writer', at: T(3), leaves: ['r0'], others: [], trashed: false });
    expect(n.updated).toBe(T(5));
  });

  it('resolve, reopen, resolve', () => {
    const base = [note('n1', 'Q', T(1))];
    const r1 = ev({ id: 's1', kind: 'resolve', note: 'n1' }, T(2));
    const o1 = ev({ id: 's2', kind: 'reopen', note: 'n1' }, T(3));
    const r2 = ev({ id: 's3', kind: 'resolve', note: 'n1' }, T(4));
    expect(only([...base, r1])).toMatchObject({ status: 'resolved', resolvedAt: T(2) });
    const reopened = only([...base, r1, o1]);
    expect(reopened.status).toBe('open');
    expect('resolvedAt' in reopened).toBe(false);
    expect(only([...base, r1, o1, r2])).toMatchObject({ status: 'resolved', resolvedAt: T(4) });
  });

  it('resolve and reopen at the same time: the higher id wins, on every order of the input', () => {
    const n = note('n1', 'Q', T(1));
    const resolve = ev({ id: 'a1', kind: 'resolve', note: 'n1' }, T(2));
    const reopen = ev({ id: 'b1', kind: 'reopen', note: 'n1' }, T(2));
    for (const order of permutations([n, resolve, reopen])) expect(only(order).status).toBe('open');
    const resolve2 = { ...resolve, id: 'c1' };
    for (const order of permutations([n, resolve2, reopen])) expect(only(order)).toMatchObject({ status: 'resolved', resolvedAt: T(2) });
  });

  it('times with another zone are compared as times, not as text', () => {
    const n = note('n1', 'Q', T(1));
    // 10:00+02:00 is 08:00Z: before the reopen at 09:00:03Z.
    const resolve = ev({ id: 'z9', kind: 'resolve', note: 'n1' }, '2026-12-06T10:00:00+02:00');
    const reopen = ev({ id: 'a0', kind: 'reopen', note: 'n1' }, T(3));
    expect(only([n, reopen, resolve]).status).toBe('open');
  });

  it('trash and restore of the note', () => {
    const n = note('n1', 'Q', T(1));
    const t = ev({ id: 't1', kind: 'trash', note: 'n1' }, T(2));
    const r = ev({ id: 't2', kind: 'restore', note: 'n1' }, T(3));
    expect(only([n, t])).toMatchObject({ trashed: true, trashedAt: T(2) });
    const back = only([n, t, r]);
    expect(back.trashed).toBe(false);
    expect('trashedAt' in back).toBe(false);
  });

  it('trash and restore of one reply leaves the note and the other reply alone', () => {
    const events = [
      note('n1', 'Q', T(1)),
      ev({ id: 'r1', kind: 'reply', note: 'n1', text: 'one' }, T(2)),
      ev({ id: 'r2', kind: 'reply', note: 'n1', text: 'two' }, T(3)),
      ev({ id: 't1', kind: 'trash', note: 'n1', about: 'r1' }, T(4)),
    ];
    const n = only(events);
    expect(n.trashed).toBe(false);
    expect(n.replies.map((r) => [r.id, r.trashed])).toEqual([
      ['r1', true],
      ['r2', false],
    ]);
    const restored = only([...events, ev({ id: 't2', kind: 'restore', note: 'n1', about: 'r1' }, T(5))]);
    expect(restored.replies.map((r) => r.trashed)).toEqual([false, false]);
  });

  it('attach moves the target, and the latest wins', () => {
    const folder: NoteTarget = { kind: 'folder', id: 'f1' };
    const entry: NoteTarget = { kind: 'entry', id: 'b1' };
    const events = [
      note('n1', 'Q', T(1)),
      ev({ id: 'a2', kind: 'attach', note: 'n1', target: entry, on: 'Mara' }, T(3)),
      ev({ id: 'a1', kind: 'attach', note: 'n1', target: folder, on: 'Chapter 2: The Storm' }, T(2)),
    ];
    expect(only(events)).toMatchObject({ target: entry, on: 'Mara' });
  });

  it('attach to null makes it loose', () => {
    const n = only([note('n1', 'Q', T(1)), ev({ id: 'a1', kind: 'attach', note: 'n1', target: null, on: '' }, T(2))]);
    expect(n.target).toBeNull();
    expect(n.on).toBe('');
  });

  it('an anchor refresh changes only the anchor, and only on the same target when newer (preflight F14)', () => {
    const fresh = { quote: 'the light was dark', prefix: 'and ', suffix: '.', start: 4 };
    const refresh = (id: string, at: string, target: NoteTarget = { kind: 'scene', id: 'scene1', anchor: fresh }): NoteEvent =>
      ev({ id, kind: 'attach', note: 'n1', target, on: 'renamed', extra: { refresh: true } }, at);
    const n = note('n1', 'Q', T(1));
    expect(isRefresh(refresh('x', T(2)))).toBe(true);
    expect(isRefresh(ev({ kind: 'attach', note: 'n1', target: null }))).toBe(false);

    // A refresh on the same target: the anchor changes, `on` does not.
    expect(only([n, refresh('r1', T(2))])).toMatchObject({ target: { kind: 'scene', id: 'scene1', anchor: fresh }, on: '2.3 Night ferry' });
    // A move on another device, then a refresh written later for the old place: the move stands.
    const move = ev({ id: 'm1', kind: 'attach', note: 'n1', target: { kind: 'scene', id: 'scene2' }, on: '2.4 Dawn' }, T(3));
    expect(only([n, move, refresh('r2', T(4))])).toMatchObject({ target: { kind: 'scene', id: 'scene2' }, on: '2.4 Dawn' });
    // A refresh older than the newest move counts for nothing, even on the same target.
    const back = ev({ id: 'm2', kind: 'attach', note: 'n1', target: scene, on: 'back' }, T(6));
    expect(only([n, move, refresh('r3', T(5)), back]).target).toEqual(scene);
    // A refresh newer than the move back counts.
    expect(only([n, move, back, refresh('r4', T(7))]).target).toEqual({ kind: 'scene', id: 'scene1', anchor: fresh });
    // A refresh to a loose target is not a move.
    expect(only([n, refresh('r5', T(2), null as unknown as NoteTarget)]).target).toEqual(scene);
  });

  it('colour: yellow by default, from the note, then the newest colour event', () => {
    expect(only([note('n1', 'Q', T(1))]).colour).toBe('yellow');
    expect(only([note('n1', 'Q', T(1), { colour: 'pink' })]).colour).toBe('pink');
    const events = [
      note('n1', 'Q', T(1), { colour: 'pink' }),
      ev({ id: 'c2', kind: 'colour', note: 'n1', colour: 'blue' }, T(3)),
      ev({ id: 'c1', kind: 'colour', note: 'n1', colour: 'green' }, T(2)),
    ];
    expect(only(events).colour).toBe('blue');
  });

  describe('wording (D2)', () => {
    const n = note('n1', 'first', T(1));
    it('one edit', () => {
      const e = only([n, ev({ id: 'e1', kind: 'edit', note: 'n1', base: ['n1'], text: 'second' }, T(2))]);
      expect(e).toMatchObject({ text: 'second', at: T(1), edited: T(2), leaves: ['e1'], others: [] });
    });

    it('two edits on one base: both are leaves, the newer shown, the other under it', () => {
      const events = [
        n,
        ev({ id: 'eB', kind: 'edit', note: 'n1', base: ['n1'], text: 'from B', author: 'Bo' }, T(3)),
        ev({ id: 'eA', kind: 'edit', note: 'n1', base: ['n1'], text: 'from A' }, T(2)),
      ];
      const e = only(events);
      expect(e).toMatchObject({ text: 'from B', edited: T(3), leaves: ['eA', 'eB'] });
      expect(e.others).toEqual([{ id: 'eA', text: 'from A', at: T(2) }]);
      // A third edit naming both leaves clears the other wording.
      const third = only([...events, ev({ id: 'eC', kind: 'edit', note: 'n1', base: ['eA', 'eB'], text: 'settled' }, T(4))]);
      expect(third).toMatchObject({ text: 'settled', edited: T(4), leaves: ['eC'], others: [] });
    });

    it('the other wording keeps its author', () => {
      const e = only([
        n,
        ev({ id: 'eB', kind: 'edit', note: 'n1', base: ['n1'], text: 'from B' }, T(3)),
        ev({ id: 'eA', kind: 'edit', note: 'n1', base: ['n1'], text: 'from A', author: 'Ann' }, T(2)),
      ]);
      expect(e.others).toEqual([{ id: 'eA', text: 'from A', author: 'Ann', at: T(2) }]);
    });

    it('an edit whose base is unknown still counts', () => {
      const e = only([n, ev({ id: 'e1', kind: 'edit', note: 'n1', base: ['nothing'], text: 'second' }, T(2))]);
      expect(e).toMatchObject({ text: 'second', edited: T(2), leaves: ['n1', 'e1'] });
      expect(e.others).toEqual([{ id: 'n1', text: 'first', at: T(1) }]);
    });

    it('an edit with no base at all still counts', () => {
      const e = only([n, ev({ id: 'e1', kind: 'edit', note: 'n1', text: 'second' }, T(2))]);
      expect(e).toMatchObject({ text: 'second', leaves: ['n1', 'e1'] });
    });

    it('edits naming each other in a ring still show a wording', () => {
      const e = only([
        n,
        ev({ id: 'e1', kind: 'edit', note: 'n1', base: ['n1', 'e2'], text: 'one' }, T(2)),
        ev({ id: 'e2', kind: 'edit', note: 'n1', base: ['e1'], text: 'two' }, T(3)),
      ]);
      expect(e).toMatchObject({ text: 'two', leaves: ['e2'], others: [] });
    });

    it('a reply is edited the same way, and an edit of a reply does not touch the note', () => {
      const e = only([
        n,
        ev({ id: 'r1', kind: 'reply', note: 'n1', text: 'yes' }, T(2)),
        ev({ id: 'e1', kind: 'edit', note: 'n1', about: 'r1', base: ['r1'], text: 'no' }, T(3)),
      ]);
      expect(e.text).toBe('first');
      expect('edited' in e).toBe(false);
      expect(e.replies[0]).toMatchObject({ id: 'r1', text: 'no', at: T(2), edited: T(3), leaves: ['e1'] });
    });
  });

  it('a reply whose note is missing is shown on its own, edits and trash included', () => {
    const events = [
      ev({ id: 'r1', kind: 'reply', note: 'gone', text: 'an answer', author: 'Bo' }, T(2)),
      ev({ id: 'e1', kind: 'edit', note: 'gone', about: 'r1', base: ['r1'], text: 'a better answer' }, T(3)),
      ev({ id: 's1', kind: 'resolve', note: 'gone' }, T(4)),
    ];
    expect(foldNotes(events)).toEqual([
      {
        id: 'r1',
        text: 'a better answer',
        author: 'Bo',
        source: 'writer',
        at: T(2),
        edited: T(3),
        leaves: ['e1'],
        others: [],
        trashed: false,
        target: null,
        on: '',
        colour: 'yellow',
        status: 'open',
        replies: [],
        missingNote: true,
        updated: T(3),
      },
    ]);
    const trashed = foldNotes([...events, ev({ id: 't1', kind: 'trash', note: 'gone', about: 'r1' }, T(5))]);
    expect(trashed[0]).toMatchObject({ trashed: true, trashedAt: T(5) });
  });

  it('events whose note is missing are held back, and apply when the note arrives', () => {
    const held = [
      ev({ id: 'e1', kind: 'edit', note: 'n1', base: ['n1'], text: 'edited' }, T(2)),
      ev({ id: 's1', kind: 'resolve', note: 'n1' }, T(3)),
      ev({ id: 'c1', kind: 'colour', note: 'n1', colour: 'green' }, T(4)),
      ev({ id: 't1', kind: 'trash', note: 'n1' }, T(5)),
    ];
    expect(foldNotes(held)).toEqual([]);
    const n = only([...held, note('n1', 'first', T(1))]);
    expect(n).toMatchObject({ text: 'edited', status: 'resolved', colour: 'green', trashed: true, updated: T(5) });
  });

  it('an edit or trash of a reply that has not arrived changes nothing', () => {
    const n = only([
      note('n1', 'Q', T(1)),
      ev({ id: 'e1', kind: 'edit', note: 'n1', about: 'r9', base: ['r9'], text: 'x' }, T(2)),
      ev({ id: 't1', kind: 'trash', note: 'n1', about: 'r9' }, T(3)),
    ]);
    expect(n).toMatchObject({ text: 'Q', trashed: false, replies: [] });
  });

  it('notes come in order of their own time, then id', () => {
    const notes = foldNotes([note('b', 'B', T(2)), note('c', 'C', T(1)), note('a', 'A', T(2))]);
    expect(notes.map((x) => x.id)).toEqual(['c', 'a', 'b']);
  });

  /** A random book's worth of events: a few notes, replies, edits on shared bases, and every other kind, at a few shared times. */
  function randomEvents(random: () => number): NoteEvent[] {
    const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!;
    const at = () => T(Math.floor(random() * 6));
    const noteIds = ['n1', 'n2', 'n3', 'n4'];
    const events: NoteEvent[] = [];
    const messages = new Map<string, string[]>(noteIds.map((id) => [id, [id]]));
    const wordings = new Map<string, string[]>();
    let k = 0;
    for (const id of noteIds) if (random() < 0.85) events.push(note(id, `note ${id}`, at(), { colour: random() < 0.3 ? 'blue' : undefined }));
    for (let i = 0; i < 40; i++) {
      const n = pick(noteIds);
      const id = `x${String(k++).padStart(3, '0')}`;
      const kind = pick(['reply', 'edit', 'resolve', 'reopen', 'trash', 'restore', 'attach', 'colour'] as const);
      const e: NoteEvent = { id, kind, note: n, source: 'writer', at: at(), text: '' };
      if (kind === 'reply') {
        e.text = `reply ${id}`;
        messages.get(n)!.push(id);
      } else if (kind === 'edit') {
        const about = pick(messages.get(n)!);
        if (about !== n) e.about = about;
        const known = [about, ...(wordings.get(about) ?? [])];
        e.base = known.filter(() => random() < 0.6);
        if (random() < 0.1) e.base.push('unknown');
        e.text = `edit ${id}`;
        wordings.set(about, [...(wordings.get(about) ?? []), id]);
      } else if (kind === 'trash' || kind === 'restore') {
        if (random() < 0.5) {
          const about = pick(messages.get(n)!);
          if (about !== n) e.about = about;
        }
      } else if (kind === 'attach') {
        e.target = pick<NoteTarget | null>([null, scene, { kind: 'scene', id: 'scene1', anchor: { ...anchor, start: 9 } }, { kind: 'folder', id: 'f1' }]);
        e.on = 'somewhere';
        if (random() < 0.4) e.extra = { refresh: true };
      } else if (kind === 'colour') {
        e.colour = pick(['yellow', 'green', 'blue', 'pink'] as const);
      }
      events.push(e);
    }
    return events;
  }

  it('the result is the same for every shuffle of the same events, and folding twice the events changes nothing (500 runs)', () => {
    const random = rng(4242);
    for (let run = 0; run < 500; run++) {
      const events = randomEvents(random);
      const expected = JSON.stringify(foldNotes(events));
      expect(JSON.stringify(foldNotes(shuffle(events, random))), `run ${run}`).toBe(expected);
      expect(JSON.stringify(foldNotes(shuffle([...events, ...events.filter(() => random() < 0.5)], random))), `run ${run} repeated`).toBe(expected);
    }
  });

  it('two different events with the same id fold the same whichever comes first', () => {
    const a = note('n1', 'one', T(1));
    const b = note('n1', 'two', T(1));
    expect(foldNotes([a, b])).toEqual(foldNotes([b, a]));
  });

  it('2,000 events fold quickly (plan: 50 ms; median of 5 runs, asserted at 4×, preflight F30)', () => {
    const events: NoteEvent[] = [];
    for (let i = 0; i < 200; i++) {
      const id = `n${String(i).padStart(4, '0')}`;
      events.push(note(id, `note ${i}`, T(i % 50)));
      for (let j = 0; j < 9; j++) {
        const kinds = ['reply', 'reply', 'reply', 'edit', 'resolve', 'reopen', 'colour', 'attach', 'trash'] as const;
        const kind = kinds[j]!;
        events.push({
          id: `${id}-${j}`,
          kind,
          note: id,
          source: 'writer',
          at: T((i + j) % 50),
          text: kind === 'reply' || kind === 'edit' ? 'words' : '',
          ...(kind === 'edit' ? { base: [id] } : {}),
          ...(kind === 'colour' ? { colour: 'pink' as const } : {}),
          ...(kind === 'attach' ? { target: null, on: '' } : {}),
        });
      }
    }
    expect(events).toHaveLength(2000);
    const times: number[] = [];
    for (let run = 0; run < 5; run++) {
      const start = performance.now();
      foldNotes(shuffle(events, rng(run)));
      times.push(performance.now() - start);
    }
    const median = times.sort((a, b) => a - b)[2]!;
    expect(median).toBeLessThan(200);
  });
});

/** D23: the exports never read notes. */
// Step 11, preflight section E: a note deleted for good.
describe('a note deleted for good (a trash event with forGood and gone)', () => {
  const marker = (noteId: string, gone: string[], at: string, more: Partial<NoteEvent> = {}): NoteEvent =>
    ev({ kind: 'trash', note: noteId, extra: { forGood: true, gone }, ...more }, at);

  it('is in no list and no count, the trash included, whatever files of it are still here', () => {
    const head = note('n1', 'Check the tide times.', T(1));
    const reply = ev({ kind: 'reply', note: 'n1', text: 'Done.' }, T(2));
    const trash = ev({ kind: 'trash', note: 'n1' }, T(3));
    const m = marker('n1', ['n1', reply.id, trash.id], T(4));
    const other = note('n2', 'Another note.', T(5));
    // The marker alone (the deleting device), and with the files not yet removed (another device).
    expect(foldNotes([m, other]).map((n) => n.id)).toEqual(['n2']);
    for (const order of permutations([head, reply, trash, m, other])) expect(foldNotes(order).map((n) => n.id)).toEqual(['n2']);
    expect(isForGood(m)).toBe(true);
    expect(isForGood(trash)).toBe(false);
    expect(goneOf(m)).toEqual(['n1', reply.id, trash.id]);
  });

  it('is final: a later restore (an older build) does not bring it back, nor does an earlier marker time', () => {
    const head = note('n1', 'Check the tide times.', T(1));
    const trash = ev({ kind: 'trash', note: 'n1' }, T(2));
    const m = marker('n1', ['n1', trash.id], T(3));
    const restore = ev({ kind: 'restore', note: 'n1' }, T(9));
    expect(foldNotes([head, trash, m, restore])).toEqual([]);
    // A marker stamped before the events it names (a slow clock) is as final.
    expect(foldNotes([head, trash, marker('n1', ['n1', trash.id], T(0)), restore])).toEqual([]);
  });

  it('a reply the marker does not name is shown on its own as a loose note, with its own edit and trash', () => {
    const head = note('n1', 'Check the tide times.', T(1));
    const seen = ev({ kind: 'reply', note: 'n1', text: 'Seen reply.' }, T(2));
    const trash = ev({ kind: 'trash', note: 'n1' }, T(3));
    const m = marker('n1', ['n1', seen.id, trash.id], T(4));
    const unseen = ev({ kind: 'reply', note: 'n1', text: 'Written on the train.', author: 'Ada' }, T(5));
    const edit = ev({ kind: 'edit', note: 'n1', about: unseen.id, base: [unseen.id], text: 'Written on the train, offline.' }, T(6));
    for (const order of permutations([head, seen, trash, m, unseen, edit])) {
      const loose = only(order);
      expect(loose).toMatchObject({ id: unseen.id, text: 'Written on the train, offline.', author: 'Ada', target: null, missingNote: true, noteDeleted: true, trashed: false, replies: [] });
    }
    // Moved to the trash, it is a trashed loose note; its files are its own, not the deleted note's.
    const itsTrash = ev({ kind: 'trash', note: 'n1', about: unseen.id }, T(7));
    const all = [m, unseen, edit, itsTrash];
    expect(only(all)).toMatchObject({ id: unseen.id, trashed: true });
    expect(filesOfNote(all, unseen.id)).toEqual({ note: 'n1', ids: [unseen.id, edit.id, itsTrash.id] });
    // Deleted for good in its turn (a second marker of the same note names its files): nothing is shown.
    expect(foldNotes([...all, marker('n1', [unseen.id, edit.id, itsTrash.id], T(8))])).toEqual([]);
  });

  it('an edit the marker does not name, of the note or of a named reply, is shown as a loose note; one without text is a leftover', () => {
    const head = note('n1', 'Check the tide times.', T(1));
    const reply = ev({ kind: 'reply', note: 'n1', text: 'Seen reply.' }, T(2));
    const trash = ev({ kind: 'trash', note: 'n1' }, T(3));
    const m = marker('n1', ['n1', reply.id, trash.id], T(4));
    const editNote = ev({ kind: 'edit', note: 'n1', base: ['n1'], text: 'Check the tide times for Thursday.' }, T(5));
    const editReply = ev({ kind: 'edit', note: 'n1', about: reply.id, base: [reply.id], text: 'Seen reply, reworded.' }, T(6));
    const resolve = ev({ kind: 'resolve', note: 'n1' }, T(7));
    const colour = ev({ kind: 'colour', note: 'n1', colour: 'pink' }, T(8));
    const restore = ev({ kind: 'restore', note: 'n1' }, T(9));
    const events = [head, reply, trash, m, editNote, editReply, resolve, colour, restore];
    const notes = foldNotes(events);
    expect(notes.map((n) => [n.id, n.text, n.missingNote, n.noteDeleted])).toEqual([
      [editNote.id, 'Check the tide times for Thursday.', true, true],
      [editReply.id, 'Seen reply, reworded.', true, true],
    ]);
    const d = deletedForGood(events);
    expect([...d.notes]).toEqual(['n1']);
    expect([...d.named.keys()].sort()).toEqual(['n1', reply.id, trash.id].sort());
    expect([...d.leftovers].sort()).toEqual([resolve.id, colour.id, restore.id].sort());
  });

  it('a trash or restore of words still shown is not a leftover; an unnamed event with text in its file never is', () => {
    const m = marker('n1', ['n1'], T(2));
    const unseen = ev({ kind: 'reply', note: 'n1', text: 'Unseen.' }, T(3));
    const itsTrash = ev({ kind: 'trash', note: 'n1', about: unseen.id }, T(4));
    const odd = ev({ kind: 'resolve', note: 'n1', text: 'Words typed into the file by hand.' }, T(5));
    const d = deletedForGood([note('n1', 'A note.', T(1)), m, unseen, itsTrash, odd]);
    expect([...d.leftovers]).toEqual([]);
  });

  it('a marker is never named or a leftover, and a marker about a reply is an ordinary trash event', () => {
    const head = note('n1', 'A note.', T(1));
    const m1 = marker('n1', ['n1'], T(2));
    const m2 = marker('n1', [m1.id, 'n1'], T(3));
    const d = deletedForGood([head, m1, m2]);
    expect([...d.named.keys()]).toEqual(['n1']);
    expect([...d.leftovers]).toEqual([]);
    // `about` a reply: not the note's marker. The note is shown, its reply in the trash.
    const reply = ev({ kind: 'reply', note: 'n2', text: 'A reply.' }, T(5));
    const about = marker('n2', ['n2', reply.id], T(6), { about: reply.id });
    const shown = only([note('n2', 'Second.', T(4)), reply, about]);
    expect([shown.id, shown.trashed, shown.replies[0]!.trashed]).toEqual(['n2', false, true]);
    expect(deletedForGood([note('n2', 'Second.', T(4)), reply, about]).notes.size).toBe(0);
  });

  it('a gone list that is not a list of ids names nothing; a note the marker does not name is still not lost', () => {
    const head = note('n1', 'Words of the writer.', T(1));
    for (const gone of [undefined, 'n1', 7, [7, null, '']]) {
      const m = ev({ kind: 'trash', note: 'n1', extra: { forGood: true, gone } }, T(2));
      expect(goneOf(m)).toEqual([]);
      // Final all the same: the note is not a note any more, but its words are shown, loose.
      expect(only([head, m])).toMatchObject({ id: 'n1', text: 'Words of the writer.', missingNote: true, noteDeleted: true, target: null });
    }
  });

  it('filesOfNote: every event file of a whole note; nothing for a note that is not shown or a reply whose note has not arrived', () => {
    const head = note('n1', 'A note.', T(1));
    const reply = ev({ kind: 'reply', note: 'n1', text: 'A reply.' }, T(2));
    const trash = ev({ kind: 'trash', note: 'n1' }, T(3));
    expect(filesOfNote([head, reply, trash, note('n2', 'Other.', T(4))], 'n1')).toEqual({ note: 'n1', ids: ['n1', reply.id, trash.id] });
    expect(filesOfNote([head, reply, trash], 'nope')).toBeNull();
    const orphan = ev({ kind: 'reply', note: 'n9', text: 'Its note has not arrived.' }, T(5));
    expect(only([orphan]).noteDeleted).toBeUndefined();
    expect(filesOfNote([orphan], orphan.id)).toBeNull();
    expect(filesOfNote([head, reply, trash, ev({ kind: 'trash', note: 'n1', extra: { forGood: true, gone: ['n1'] } }, T(6))], 'n1')).toBeNull();
  });

  it('the result is the same for every shuffle (300 runs)', () => {
    for (let seed = 1; seed <= 300; seed++) {
      const random = rng(seed);
      const head = note('n1', 'A note.', T(1));
      const events: NoteEvent[] = [head];
      for (let i = 0; i < 8; i++) {
        const p = random();
        const replies = events.filter((e) => e.kind === 'reply');
        const about = replies.length && random() < 0.5 ? replies[Math.floor(random() * replies.length)]!.id : undefined;
        if (p < 0.3) events.push(ev({ kind: 'reply', note: 'n1', text: `reply ${i}` }, T(2 + i)));
        else if (p < 0.5) events.push(ev({ kind: 'edit', note: 'n1', ...(about ? { about } : {}), text: `edit ${i}` }, T(2 + i)));
        else if (p < 0.7) events.push(ev({ kind: random() < 0.5 ? 'trash' : 'restore', note: 'n1', ...(about ? { about } : {}) }, T(2 + i)));
        else if (p < 0.8) events.push(ev({ kind: 'resolve', note: 'n1' }, T(2 + i)));
        else events.push(marker('n1', events.filter(() => random() < 0.7).map((e) => e.id), T(2 + i)));
      }
      if (!events.some(isForGood)) events.push(marker('n1', ['n1'], T(20)));
      const want = JSON.stringify(foldNotes(events));
      const d = deletedForGood(events);
      for (let k = 0; k < 3; k++) {
        const mixed = shuffle(events, random);
        expect(JSON.stringify(foldNotes(mixed))).toBe(want);
        expect([...deletedForGood(mixed).leftovers].sort()).toEqual([...d.leftovers].sort());
      }
      // Every event with words that no marker names is shown, on its own or folded into one that is.
      const named = new Set(events.filter(isForGood).flatMap(goneOf));
      const shownText = foldNotes(events).flatMap((n) => [n.text, ...n.others.map((o) => o.text)]);
      for (const e of events) {
        if ((e.kind === 'reply' || e.kind === 'edit' || e.kind === 'note') && !named.has(e.id) && !d.leftovers.has(e.id)) {
          const folded = foldNotes(events).some((n) => filesOfNote(events, n.id)?.ids.includes(e.id));
          expect(folded, `seed ${seed}: ${e.id} ${e.text}`).toBe(true);
        }
        if (d.leftovers.has(e.id)) expect(e.text).toBe('');
      }
      expect(shownText.every((t) => typeof t === 'string')).toBe(true);
    }
  });
});

describe('nothing that exports a book reads notes', () => {
  const root = join(process.cwd(), 'src');
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) files.push(full);
    }
  };
  walk(root);
  const isExport = (f: string) => {
    const rel = relative(root, f).split('\\').join('/');
    return rel.startsWith('screenplay/') || /(^|\/)export[^/]*\.tsx?$/i.test(rel);
  };

  it('finds the screenplay files and the exports', () => {
    const names = files.filter(isExport).map((f) => relative(root, f).split('\\').join('/'));
    expect(names).toEqual(expect.arrayContaining(['screenplay/exportPdf.ts', 'screenplay/exportFdx.ts', 'screenplay/exportFountain.ts']));
  });

  it('no file under src/screenplay/ and no export module imports from src/notes/', () => {
    // `../notes/x` and a bare `../notes` (an index file) both count (Task 2 M6).
    const reads = (t: string) => /from\s+['"][^'"]*\/notes(?:\/|['"])/.test(t) || /import\(\s*['"][^'"]*\/notes(?:\/|['"])/.test(t);
    expect([reads("import { x } from '../notes';"), reads("import('../notes/fold')"), reads("from '../notesView'")]).toEqual([true, true, false]);
    const hits = files.filter(isExport).filter((f) => reads(readFileSync(f, 'utf8')));
    expect(hits.map((f) => relative(root, f))).toEqual([]);
  });
});

// Step 11, T2 fix round 1 (review I1, I2, M1).
describe('a marker of a note deleted for good: sums, a restore it did not name, another note’s file', () => {
  const marker = (noteId: string, gone: string[], at: string, more: Record<string, unknown> = {}): NoteEvent =>
    ev({ kind: 'trash', note: noteId, extra: { forGood: true, gone, ...more } }, at);

  it('wordsSum tells other words apart, is the same for the same words, and never reads as a number', () => {
    expect(wordsSum('Thursday, 06:12.')).toBe(wordsSum('Thursday, 06:12.'));
    expect(wordsSum('Thursday, 06:12.')).not.toBe(wordsSum('Thursday, 06:13.'));
    expect(wordsSum('ab')).not.toBe(wordsSum('ba'));
    for (const t of ['', 'a', 'Thursday', '1e5']) expect(wordsSum(t)).toMatch(/^s[0-9a-z]+x[0-9a-z]+$/);
  });

  it('the sums of a marker go by id; a marker without sums, or with a list out of step, gives none', () => {
    const m = marker('n1', ['n1', 'r1'], T(4), { sums: [wordsSum('Head.'), wordsSum('Reply.')] });
    expect([...sumsOf(m)]).toEqual([['n1', wordsSum('Head.')], ['r1', wordsSum('Reply.')]]);
    expect(sumsOf(marker('n1', ['n1', 'r1'], T(4))).size).toBe(0);
    expect(sumsOf(marker('n1', ['n1', 'r1'], T(4), { sums: ['only one'] })).size).toBe(0);
    const all = deletedForGood([m]);
    expect([...all.sums.get('n1')!]).toEqual([wordsSum('Head.')]);
    expect([...deletedForGood([marker('n1', ['n1'], T(4))]).sums.get('n1')!]).toEqual([null]);
  });

  it('a restore of the note that no marker names is told (restored); a named one, or a restore of a reply, is not', () => {
    const head = note('n1', 'Check the tide times.', T(1));
    const reply = ev({ kind: 'reply', note: 'n1', text: 'Done.' }, T(2));
    const trash = ev({ kind: 'trash', note: 'n1' }, T(3));
    const restore = ev({ kind: 'restore', note: 'n1' }, T(4));
    const m = marker('n1', ['n1', reply.id, trash.id], T(5));
    expect([...deletedForGood([head, reply, trash, restore, m]).restored]).toEqual(['n1']);
    // Still shown nowhere: the fold does not bring it back; the engine keeps its words.
    expect(foldNotes([head, reply, trash, restore, m])).toEqual([]);
    const seen = marker('n1', ['n1', reply.id, trash.id, restore.id], T(5));
    expect([...deletedForGood([head, reply, trash, restore, seen]).restored]).toEqual([]);
    const ofReply = ev({ kind: 'restore', note: 'n1', about: reply.id }, T(4));
    expect([...deletedForGood([head, reply, trash, ofReply, m]).restored]).toEqual([]);
  });

  it('a marker does not name a file that reads as another note’s event: that note stays whole', () => {
    const mine = note('n1', 'A note of its own.', T(1));
    const victim = note('n2', 'Victim head words.', T(2));
    const reply = ev({ kind: 'reply', note: 'n2', text: 'Its reply.' }, T(3));
    const resolve = ev({ kind: 'resolve', note: 'n2' }, T(4));
    const crafted = marker('n1', ['n1', 'n2', reply.id, resolve.id], T(5));
    const all = deletedForGood([mine, victim, reply, resolve, crafted]);
    expect([...all.named.keys()]).toEqual(['n1']);
    expect([...all.leftovers]).toEqual([]);
    const [left] = foldNotes([mine, victim, reply, resolve, crafted]);
    expect(left).toMatchObject({ id: 'n2', text: 'Victim head words.', status: 'resolved' });
    expect(left!.replies.map((r) => r.text)).toEqual(['Its reply.']);
    expect(left!.missingNote).toBeUndefined();
  });
});
