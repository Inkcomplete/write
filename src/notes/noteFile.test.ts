import { describe, expect, it, vi } from 'vitest';
import { notePath } from '../project/paths';
import { parseNoteFile, serializeNoteFile } from './noteFile';
import type { NoteEvent, NoteTarget } from './types';

const NOTE = 'k3v9q2m8x1ab';
const AT = '2026-12-06T14:32:00.000Z';

const EXAMPLE = `---
id: k3v9q2m8x1ab
kind: note
note: k3v9q2m8x1ab
target:
  kind: scene
  id: p0a7d4c2e9fz
  anchor:
    quote: the lighthouse was dark
    prefix: "By midnight "
    suffix: " and the boat had"
    start: 412
on: 2.3 Night ferry
colour: yellow
author: Anna
source: writer
at: 2026-12-06T14:32:00.000Z
---
Is this the same night as chapter 2?`;

const EXAMPLE_EVENT: NoteEvent = {
  id: NOTE,
  kind: 'note',
  note: NOTE,
  target: {
    kind: 'scene',
    id: 'p0a7d4c2e9fz',
    anchor: { quote: 'the lighthouse was dark', prefix: 'By midnight ', suffix: ' and the boat had', start: 412 },
  },
  on: '2.3 Night ferry',
  colour: 'yellow',
  author: 'Anna',
  source: 'writer',
  at: AT,
  text: 'Is this the same night as chapter 2?',
};

/** Parses a file at the path its own id gives. */
const parse = (text: string, id = NOTE) => parseNoteFile(notePath(id), text);
const roundTrip = (e: NoteEvent) => parseNoteFile(notePath(e.id), serializeNoteFile(e));

/** A file with the given front matter lines and body. */
const file = (lines: string[], body = '') => `---\n${lines.join('\n')}\n---\n${body}`;
const base = (over: string[] = [], kind = 'reply') => [`id: ${NOTE}`, `kind: ${kind}`, 'note: n0000000000a', 'source: writer', `at: ${AT}`, ...over];

describe('serializeNoteFile', () => {
  it('writes the example exactly, keys in the fixed order', () => {
    expect(serializeNoteFile(EXAMPLE_EVENT)).toBe(EXAMPLE);
  });

  it('a loose note has target: null and on: ""', () => {
    const text = serializeNoteFile({ id: NOTE, kind: 'note', note: NOTE, target: null, on: '', source: 'writer', at: AT, text: 'Buy stamps' });
    expect(text).toBe(`---\nid: ${NOTE}\nkind: note\nnote: ${NOTE}\ntarget: null\non: ""\nsource: writer\nat: ${AT}\n---\nBuy stamps`);
  });

  it('a resolve event has no body and no absent keys', () => {
    const text = serializeNoteFile({ id: 'r00000000001', kind: 'resolve', note: NOTE, source: 'writer', at: AT, text: '' });
    expect(text).toBe(`---\nid: r00000000001\nkind: resolve\nnote: ${NOTE}\nsource: writer\nat: ${AT}\n---\n`);
  });

  it('writes unknown keys after the known ones, in their order', () => {
    const text = serializeNoteFile({ id: 'e00000000001', kind: 'edit', note: NOTE, about: 'r00000000001', base: ['r00000000001'], source: 'claude', at: AT, text: 'x', extra: { zeta: 1, alpha: { b: [1, 2] } } });
    expect(text).toBe(
      `---\nid: e00000000001\nkind: edit\nnote: ${NOTE}\nabout: r00000000001\nbase:\n  - r00000000001\nsource: claude\nat: ${AT}\nzeta: 1\nalpha:\n  b:\n    - 1\n    - 2\n---\nx`,
    );
  });
});

describe('parseNoteFile', () => {
  it('reads the example', () => {
    expect(parse(EXAMPLE)).toEqual(EXAMPLE_EVENT);
  });

  const targets: (NoteTarget | null)[] = [
    null,
    { kind: 'scene', id: 'p0a7d4c2e9fz' },
    { kind: 'scene', id: 'p0a7d4c2e9fz', anchor: { quote: 'a “quoted”: line\nand: more ', prefix: '', suffix: '— end', start: 0 } },
    { kind: 'folder', id: 'f0000000000a' },
    { kind: 'entry', id: 'b0000000000a' },
    { kind: 'entry', id: 'b0000000000a', anchor: { quote: 'Mara’s 😀 boat', prefix: 'yes', suffix: 'null', start: 7 } },
    { kind: 'cell', scene: 'p0a7d4c2e9fz', line: 'l0000000000a' },
    { kind: 'plotline', id: 'l0000000000a' },
    // A note on a happening of the storyline board (src/plot/notes.ts).
    { kind: 'plotline', id: 'l0000000000a', happening: 'h0000000000a' },
  ];

  it.each(targets.map((t) => [t === null ? 'loose' : `${t.kind}${'anchor' in t && t.anchor ? ' with anchor' : ''}`, t]))(
    'round-trips a note and an attach on every target: %s',
    (_label, target) => {
      const note: NoteEvent = { id: NOTE, kind: 'note', note: NOTE, target, on: target ? 'Debt × 2.3 Night ferry' : '', source: 'writer', at: AT, text: 'Body' };
      expect(roundTrip(note)).toEqual(note);
      const attach: NoteEvent = { id: 'a00000000001', kind: 'attach', note: NOTE, target, on: target ? 'Chapter 2: The Storm' : '', source: 'writer', at: AT, text: '' };
      expect(roundTrip(attach)).toEqual(attach);
    },
  );

  const bodies = [
    'Plain',
    'Unicode — é, 日本, and emoji 😀👩‍👩‍👧',
    'He said "it\'s" and ‘that’s’: colons: everywhere',
    '---\nstarts with a rule\n---\nand another',
    'CRLF\r\nline\r\n',
    '',
    '\n\nleading blank lines',
    'x'.repeat(10_500),
  ];

  it.each(bodies.map((b, i) => [i, b]))('round-trips every kind with body %i', (_i, body) => {
    const events: NoteEvent[] = [
      { id: NOTE, kind: 'note', note: NOTE, target: null, on: '', colour: 'pink', author: 'Anna: “A”', source: 'claude', at: AT, text: body },
      { id: 'r00000000001', kind: 'reply', note: NOTE, source: 'writer', at: AT, text: body },
      { id: 'e00000000001', kind: 'edit', note: NOTE, base: [NOTE, 'e00000000000'], source: 'writer', at: AT, text: body },
      { id: 'e00000000002', kind: 'edit', note: NOTE, about: 'r00000000001', base: ['r00000000001'], source: 'writer', at: AT, text: body },
      { id: 's00000000001', kind: 'resolve', note: NOTE, source: 'writer', at: AT, text: '' },
      { id: 's00000000002', kind: 'reopen', note: NOTE, source: 'writer', at: AT, text: '' },
      { id: 't00000000001', kind: 'trash', note: NOTE, source: 'writer', at: AT, text: '' },
      { id: 't00000000002', kind: 'trash', note: NOTE, about: 'r00000000001', source: 'writer', at: AT, text: '' },
      { id: 't00000000003', kind: 'restore', note: NOTE, source: 'writer', at: '2026-12-06T14:32:00+01:00', text: '' },
      { id: 'c00000000001', kind: 'colour', note: NOTE, colour: 'green', source: 'writer', at: AT, text: '' },
    ];
    for (const e of events) expect(roundTrip(e), e.kind).toEqual(e);
  });

  it('a body over 10,000 characters still parses', () => {
    const text = 'é'.repeat(25_000);
    expect(parse(file(base(), text))?.text).toBe(text);
  });

  it('unknown keys survive, after the known ones', () => {
    const text = file([...base(), 'mood: grim', 'later:', '  a: 1'], 'Hi');
    const e = parse(text);
    expect(e?.extra).toEqual({ mood: 'grim', later: { a: 1 } });
    expect(serializeNoteFile(e!)).toBe(text);
    const shuffled = file(['mood: grim', ...base()], 'Hi');
    expect(serializeNoteFile(parse(shuffled)!)).toBe(file([...base(), 'mood: grim'], 'Hi'));
  });

  it('an unknown YAML tag in a hand-made note prints no warning (Task 1 M5)', () => {
    const emit = vi.spyOn(process, 'emitWarning').mockImplementation(() => {});
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      expect(parse(file([...base(), 'x: !foo bar']), NOTE)).not.toBeNull();
      expect(emit).not.toHaveBeenCalled();
      expect(warn).not.toHaveBeenCalled();
    } finally {
      emit.mockRestore();
      warn.mockRestore();
    }
  });

  it('a CRLF front matter is read', () => {
    const text = file(base()).replace(/\n/g, '\r\n') + 'Body\r\n';
    expect(parse(text)?.text).toBe('Body\r\n');
  });

  it('a happening named on a plot line target that is not text reads as the plot line alone', () => {
    const e = parse(file(base(['target:', '  kind: plotline', '  id: l0000000000a', '  happening: 12'], 'attach')), NOTE);
    expect(e?.target).toEqual({ kind: 'plotline', id: 'l0000000000a' });
    // Written as a key of the target, beside the plot line: what an older build reads as the plot line.
    const text = serializeNoteFile({ id: NOTE, kind: 'attach', note: 'n0000000000a', target: { kind: 'plotline', id: 'l0000000000a', happening: 'h0000000000a' }, on: 'x', source: 'writer', at: AT, text: '' });
    expect(text).toContain('target:\n  kind: plotline\n  id: l0000000000a\n  happening: h0000000000a\n');
  });

  it('a non-integer or negative start reads as 0', () => {
    for (const start of ['4.5', '"12"', 'null', '-3', 'abc']) {
      const e = parse(file(base(['target:', '  kind: scene', '  id: p0a7d4c2e9fz', '  anchor:', '    quote: q', `    start: ${start}`, 'on: x'], 'attach')));
      expect(e?.target, start).toEqual({ kind: 'scene', id: 'p0a7d4c2e9fz', anchor: { quote: 'q', prefix: '', suffix: '', start: 0 } });
    }
  });

  it('base given as one string reads as a one-item list', () => {
    expect(parse(file(base(['base: e00000000000'], 'edit')))?.base).toEqual(['e00000000000']);
  });

  it('a note or attach without on reads on as ""', () => {
    expect(parse(file(base(['target: null'], 'attach')))?.on).toBe('');
  });

  it('a missing or unknown source reads as writer', () => {
    const lines = base().filter((l) => !l.startsWith('source'));
    expect(parse(file(lines))?.source).toBe('writer');
    expect(parse(file([...lines, 'source: robot']))?.source).toBe('writer');
  });

  it('an unknown colour on a note is not read (the note shows its default)', () => {
    expect(parse(file(base(['target: null', 'on: ""', 'colour: orange'], 'note').map((l) => l.replace('note: n0000000000a', `note: ${NOTE}`))))?.colour).toBeUndefined();
  });

  describe('is null (unreadable) for', () => {
    const cases: [string, string, string?][] = [
      ['no front matter', 'Just text'],
      ['an empty file', ''],
      ['front matter that is not a mapping', '---\n- a\n- b\n---\n'],
      ['broken YAML', '---\nid: [unclosed\n---\n'],
      ['a missing id', file(base().filter((l) => !l.startsWith('id:')))],
      ['a missing kind', file(base().filter((l) => !l.startsWith('kind:')))],
      ['a missing note', file(base().filter((l) => !l.startsWith('note:')))],
      ['an empty note', file(base().map((l) => (l.startsWith('note:') ? 'note: ""' : l)))],
      ['a numeric id', file(base().map((l) => (l.startsWith('id:') ? 'id: 123' : l))), '123'],
      ['an unknown kind', file(base([], 'like'))],
      ['a note whose note is not its id', file(base(['target: null', 'on: ""'], 'note'))],
      ['a note without target', file(base(['on: x'], 'note').map((l) => l.replace('note: n0000000000a', `note: ${NOTE}`)))],
      ['an attach without target', file(base([], 'attach'))],
      ['a target of unknown kind', file(base(['target:', '  kind: chapter', '  id: x'], 'attach'))],
      ['a target that is a string', file(base(['target: scene'], 'attach'))],
      ['a scene target without id', file(base(['target:', '  kind: scene'], 'attach'))],
      ['a folder target without id', file(base(['target:', '  kind: folder', '  id: ""'], 'attach'))],
      ['an entry target with a numeric id', file(base(['target:', '  kind: entry', '  id: 12'], 'attach'))],
      ['a plotline target without id', file(base(['target:', '  kind: plotline'], 'attach'))],
      ['a cell target without line', file(base(['target:', '  kind: cell', '  scene: s'], 'attach'))],
      ['a cell target without scene', file(base(['target:', '  kind: cell', '  line: l'], 'attach'))],
      ['an anchor that is not a mapping', file(base(['target:', '  kind: scene', '  id: s', '  anchor: words'], 'attach'))],
      ['an anchor without quote', file(base(['target:', '  kind: scene', '  id: s', '  anchor:', '    start: 3'], 'attach'))],
      ['a colour event without colour', file(base([], 'colour'))],
      ['a colour event with an unknown colour', file(base(['colour: orange'], 'colour'))],
      ['a missing at', file(base().filter((l) => !l.startsWith('at:')))],
      ['a non-ISO at', file(base().map((l) => (l.startsWith('at:') ? 'at: 6 Dec 2026' : l)))],
      ['a date-only at', file(base().map((l) => (l.startsWith('at:') ? 'at: 2026-12-06' : l)))],
      ['an impossible at', file(base().map((l) => (l.startsWith('at:') ? 'at: 2026-13-45T99:00:00Z' : l)))],
      ['a 30 February at (Task 1 M3)', file(base().map((l) => (l.startsWith('at:') ? 'at: 2026-02-30T00:00:00Z' : l)))],
      ['a 29 February at in a common year', file(base().map((l) => (l.startsWith('at:') ? 'at: 2025-02-29T10:00:00Z' : l)))],
      ['an hour 24 at', file(base().map((l) => (l.startsWith('at:') ? 'at: 2026-12-06T24:00:00Z' : l)))],
      ['a minute 60 at', file(base().map((l) => (l.startsWith('at:') ? 'at: 2026-12-06T10:60:00Z' : l)))],
      ['a numeric at', file(base().map((l) => (l.startsWith('at:') ? 'at: 1765031520000' : l)))],
    ];
    it.each(cases)('%s', (_label, text, id) => expect(parse(text, id ?? NOTE)).toBeNull());

    it('a real 29 February in a leap year is read', () => {
      expect(parse(file(base().map((l) => (l.startsWith('at:') ? 'at: 2028-02-29T23:59:59.5+01:00' : l))), NOTE)).not.toBeNull();
    });

    it('an id that is not the file name (F28)', () => {
      const text = file(base());
      expect(parseNoteFile(notePath('otherid00000'), text)).toBeNull();
      expect(parseNoteFile(notePath(NOTE), text)).not.toBeNull();
    });

    it('a path that is not a note path', () => {
      for (const path of ['manuscript/k3v9q2m8x1ab.md', `notes/${NOTE}.txt`, `notes/a/${NOTE}.md`, 'project.json']) expect(parseNoteFile(path, file(base())), path).toBeNull();
    });
  });
});
