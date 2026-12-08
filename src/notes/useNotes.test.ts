import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setStore } from '../app/store';
import { NOTE_MAX_LENGTH, NoteTooLongError, resetNotes, useNotes } from './useNotes';
import { setNoteName } from './noteName';
import { parseNoteFile, serializeNoteFile } from './noteFile';
import type { NoteEvent, NoteTarget } from './types';
import { NotInTrashError, ProjectStore } from '../store/projectStore';
import { notePath } from '../project/paths';
import { requestSync, syncFirst } from '../sync/syncScheduler';

vi.mock('../sync/syncScheduler', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../sync/syncScheduler')>()),
  requestSync: vi.fn(),
  syncFirst: vi.fn(async () => {}),
}));

let n = 0;
let store: ProjectStore;
let pid: string;

beforeEach(async () => {
  store = new ProjectStore(`notes-test-${Date.now()}-${n++}`);
  await store.open();
  setStore(store);
  resetNotes();
  vi.mocked(requestSync).mockClear();
  vi.mocked(syncFirst).mockReset().mockResolvedValue(undefined);
  pid = (await store.createProject('P', 'novel')).id;
});

afterEach(() => vi.restoreAllMocks());

const s = () => useNotes.getState();
const scene: NoteTarget = { kind: 'scene', id: 'scene1', anchor: { quote: 'the lighthouse', prefix: '', suffix: '', start: 0 } };

/** Every note event in the book, oldest first. */
async function events(projectId = pid): Promise<NoteEvent[]> {
  const files = await store.listNoteFiles(projectId);
  return files
    .map((f) => parseNoteFile(f.path, f.text)!)
    .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.id < b.id ? -1 : 1));
}
const last = async () => (await events()).at(-1)!;
/** A time after every event in the book (the hook's clock only goes forward, across tests too). */
const later = async () => new Date(Math.max(...(await events()).map((e) => Date.parse(e.at))) + 60_000).toISOString();

describe('useNotes', () => {
  it('load folds the book’s note files and counts the unreadable ones, leaving them untouched', async () => {
    const good: NoteEvent = { id: 'aaaaaaaaaaaa', kind: 'note', note: 'aaaaaaaaaaaa', target: null, on: '', source: 'writer', at: '2026-12-06T09:00:00Z', text: 'Hello' };
    await store.addNoteEvent(pid, good);
    await store.writeRawFile(pid, notePath('broken000000'), 'no front matter');
    await store.writeRawFile(pid, notePath('wrongid00000'), serializeNoteFile({ ...good, id: 'other0000000', note: 'other0000000' }));
    const before = await store.db.files.where('projectId').equals(pid).toArray();
    await s().load(pid);
    expect(s().projectId).toBe(pid);
    expect(s().notes.map((x) => [x.id, x.text])).toEqual([['aaaaaaaaaaaa', 'Hello']]);
    expect(s().unreadable).toBe(2);
    expect(await store.db.files.where('projectId').equals(pid).toArray()).toEqual(before);
  });

  it('the unreadable count leaves out the writer’s own files in notes/ (ruling 4)', async () => {
    await store.writeRawFile(pid, notePath('broken000000'), 'no front matter');
    await store.writeRawFile(pid, notePath('ideas'), 'My own list of ideas');
    await store.writeRawFile(pid, notePath('Chapter one thoughts'), '---\ntitle: x\n---\n');
    await store.writeRawFile(pid, 'notes/plan.fountain', 'INT. ROOM - DAY');
    await s().load(pid);
    expect(s().notes).toEqual([]);
    expect(s().unreadable).toBe(1);
  });

  it('loading another book clears the notes first; resetNotes clears them', async () => {
    await s().load(pid);
    await s().add({ target: null, on: '', text: 'one' });
    const other = (await store.createProject('Q', 'novel')).id;
    const loading = s().load(other);
    expect(s().notes).toEqual([]);
    expect(s().projectId).toBe(other);
    await loading;
    expect(s().notes).toEqual([]);
    await s().load(pid);
    expect(s().notes).toHaveLength(1);
    resetNotes();
    expect(s()).toMatchObject({ projectId: null, notes: [], unreadable: 0 });
  });

  it('an action without a book loaded throws and writes nothing', async () => {
    await expect(s().add({ target: null, on: '', text: 'x' })).rejects.toThrow();
    expect(await events()).toEqual([]);
  });

  it('add writes one note event with a fresh id and time, no name unless one is set, re-folds and asks for a sync', async () => {
    await s().load(pid);
    const note = await s().add({ target: scene, on: '2.3 Night ferry', text: 'Is the light on?' });
    const [e] = await events();
    expect(e).toEqual({ id: note.id, kind: 'note', note: note.id, target: scene, on: '2.3 Night ferry', source: 'writer', at: e!.at, text: 'Is the light on?' });
    expect(note.id).toMatch(/^[a-z0-9]{12}$/);
    expect(Date.parse(e!.at)).toBeGreaterThan(Date.now() - 5000);
    expect((await store.listNoteFiles(pid))[0]!.text).not.toContain('author');
    expect(s().notes).toEqual([note]);
    expect(note).toMatchObject({ text: 'Is the light on?', colour: 'yellow', status: 'open', target: scene });
    expect(requestSync).toHaveBeenCalledWith('edit');
  });

  it('add with the name on notes, a colour, and from Claude', async () => {
    setNoteName('Ann');
    await s().load(pid);
    await s().add({ target: null, on: '', text: 'mine', colour: 'pink' });
    expect(await last()).toMatchObject({ author: 'Ann', colour: 'pink', source: 'writer' });
    await s().add({ target: scene, on: 'x', text: 'theirs', source: 'claude', author: 'Claude' });
    expect(await last()).toMatchObject({ author: 'Claude', source: 'claude' });
    expect(s().notes.map((x) => x.source)).toEqual(['writer', 'claude']);
  });

  it('a note from Claude always carries the author Claude, whatever author is given (Task 2 M2)', async () => {
    setNoteName('Ann');
    await s().load(pid);
    await s().add({ target: scene, on: 'x', text: 'theirs', source: 'claude' });
    expect(await last()).toMatchObject({ source: 'claude', author: 'Claude' });
    await s().add({ target: scene, on: 'x', text: 'again', source: 'claude', author: 'Ann' });
    expect(await last()).toMatchObject({ source: 'claude', author: 'Claude' });
  });

  it('add, reply and edit refuse text over 10,000 characters and write nothing', async () => {
    expect(NOTE_MAX_LENGTH).toBe(10_000);
    await s().load(pid);
    const note = await s().add({ target: null, on: '', text: 'x'.repeat(NOTE_MAX_LENGTH) });
    vi.mocked(requestSync).mockClear();
    const long = 'y'.repeat(NOTE_MAX_LENGTH + 1);
    await expect(s().add({ target: null, on: '', text: long })).rejects.toBeInstanceOf(NoteTooLongError);
    await expect(s().reply(note.id, long)).rejects.toBeInstanceOf(NoteTooLongError);
    await expect(s().edit(note.id, note.id, long)).rejects.toBeInstanceOf(NoteTooLongError);
    // Characters as the writer sees them: 10,000 emoji fit.
    await s().reply(note.id, '😀'.repeat(NOTE_MAX_LENGTH));
    expect(await events()).toHaveLength(2);
    expect(requestSync).toHaveBeenCalledTimes(1);
  });

  it('reply, edit with the current leaves as base, and edit of a reply', async () => {
    setNoteName('Ann');
    await s().load(pid);
    const note = await s().add({ target: null, on: '', text: 'Q' });
    await s().reply(note.id, 'A');
    const reply = s().notes[0]!.replies[0]!;
    expect(await last()).toMatchObject({ kind: 'reply', note: note.id, text: 'A', author: 'Ann' });

    await s().edit(note.id, note.id, 'Q2');
    expect(await last()).toMatchObject({ kind: 'edit', note: note.id, base: [note.id], text: 'Q2' });
    expect((await last()).about).toBeUndefined();
    const firstEdit = (await last()).id;
    await s().edit(note.id, note.id, 'Q3');
    expect(await last()).toMatchObject({ base: [firstEdit], text: 'Q3' });
    expect(s().notes[0]!.text).toBe('Q3');

    await s().edit(note.id, reply.id, 'A2');
    expect(await last()).toMatchObject({ kind: 'edit', note: note.id, about: reply.id, base: [reply.id], text: 'A2' });
    expect(s().notes[0]!.replies[0]!.text).toBe('A2');
  });

  it('an edit names every leaf, so another device’s wording goes once the writer saves', async () => {
    await s().load(pid);
    const note = await s().add({ target: null, on: '', text: 'Q' });
    const at = (k: number) => new Date(Date.now() + k * 1000).toISOString();
    await store.addNoteEvent(pid, { id: 'devicea00000', kind: 'edit', note: note.id, base: [note.id], source: 'writer', at: at(1), text: 'from A' });
    await store.addNoteEvent(pid, { id: 'deviceb00000', kind: 'edit', note: note.id, base: [note.id], source: 'writer', at: at(2), text: 'from B' });
    await s().load(pid);
    expect(s().notes[0]!.others).toHaveLength(1);
    vi.useFakeTimers({ now: Date.now() + 5000, toFake: ['Date'] });
    try {
      await s().edit(note.id, note.id, 'settled');
    } finally {
      vi.useRealTimers();
    }
    expect(await last()).toMatchObject({ base: ['devicea00000', 'deviceb00000'] });
    expect(s().notes[0]).toMatchObject({ text: 'settled', others: [] });
  });

  it('every action that writes asks for a sync once and folds again (Task 2 M4)', async () => {
    await s().load(pid);
    const note = await s().add({ target: null, on: '', text: 'Q' });
    const actions: [string, () => Promise<unknown>][] = [
      ['reply', () => s().reply(note.id, 'A')],
      ['edit', () => s().edit(note.id, note.id, 'Q2')],
      ['setResolved', () => s().setResolved(note.id, true)],
      ['setTrashed', () => s().setTrashed(note.id, true)],
      ['attach', () => s().attach(note.id, scene, 'x')],
      ['setColour', () => s().setColour(note.id, 'blue')],
    ];
    for (const [name, run] of actions) {
      vi.mocked(requestSync).mockClear();
      const count = (await events()).length;
      await run();
      expect([name, vi.mocked(requestSync).mock.calls]).toEqual([name, [['edit']]]);
      expect([name, (await events()).length]).toEqual([name, count + 1]);
      expect([name, s().notes[0]!.id]).toEqual([name, note.id]);
    }
    expect(s().notes[0]).toMatchObject({ text: 'Q2', status: 'resolved', trashed: true, target: scene, colour: 'blue' });
  });

  it('setResolved writes resolve and reopen, and nothing when it is already so', async () => {
    await s().load(pid);
    const note = await s().add({ target: null, on: '', text: 'Q' });
    vi.mocked(requestSync).mockClear();
    await s().setResolved(note.id, false);
    expect(await events()).toHaveLength(1);
    expect(requestSync).not.toHaveBeenCalled();
    await s().setResolved(note.id, true);
    expect(await last()).toMatchObject({ kind: 'resolve', note: note.id, text: '' });
    expect(s().notes[0]!.status).toBe('resolved');
    await s().setResolved(note.id, true);
    expect(await events()).toHaveLength(2);
    await s().setResolved(note.id, false);
    expect(await last()).toMatchObject({ kind: 'reopen', note: note.id });
    expect(s().notes[0]!.status).toBe('open');
    expect(requestSync).toHaveBeenCalledTimes(2);
  });

  it('setTrashed on the note and on one reply, and nothing when it is already so', async () => {
    await s().load(pid);
    const note = await s().add({ target: null, on: '', text: 'Q' });
    await s().reply(note.id, 'A');
    const reply = s().notes[0]!.replies[0]!;
    await s().setTrashed(note.id, true, reply.id);
    expect(await last()).toMatchObject({ kind: 'trash', note: note.id, about: reply.id });
    expect(s().notes[0]!.replies[0]!.trashed).toBe(true);
    expect(s().notes[0]!.trashed).toBe(false);
    await s().setTrashed(note.id, true);
    expect(await last()).toMatchObject({ kind: 'trash', note: note.id });
    expect((await last()).about).toBeUndefined();
    const count = (await events()).length;
    await s().setTrashed(note.id, true);
    expect(await events()).toHaveLength(count);
    await s().setTrashed(note.id, false);
    expect(await last()).toMatchObject({ kind: 'restore', note: note.id });
    await s().setTrashed(note.id, false, reply.id);
    expect(await last()).toMatchObject({ kind: 'restore', about: reply.id });
    expect(s().notes[0]).toMatchObject({ trashed: false, replies: [{ trashed: false }] });
  });

  it('attach moves the note or makes it loose; setColour changes the colour once', async () => {
    await s().load(pid);
    const note = await s().add({ target: scene, on: '2.3 Night ferry', text: 'Q' });
    await s().attach(note.id, { kind: 'folder', id: 'f1' }, 'Chapter 2: The Storm');
    expect(await last()).toMatchObject({ kind: 'attach', target: { kind: 'folder', id: 'f1' }, on: 'Chapter 2: The Storm' });
    expect((await last()).extra).toBeUndefined();
    expect(s().notes[0]).toMatchObject({ target: { kind: 'folder', id: 'f1' }, on: 'Chapter 2: The Storm' });
    await s().attach(note.id, null, '');
    expect(s().notes[0]!.target).toBeNull();

    await s().setColour(note.id, 'green');
    expect(await last()).toMatchObject({ kind: 'colour', colour: 'green' });
    const count = (await events()).length;
    await s().setColour(note.id, 'green');
    expect(await events()).toHaveLength(count);
    expect(s().notes[0]!.colour).toBe('green');
  });

  it('refreshAnchors writes one refresh event per note, keeping its `on`, and asks for one sync', async () => {
    await s().load(pid);
    const a = await s().add({ target: scene, on: '2.3 Night ferry', text: 'a' });
    const b = await s().add({ target: { kind: 'entry', id: 'mara' }, on: 'Mara', text: 'b' });
    vi.mocked(requestSync).mockClear();
    const moved = (start: number): NoteTarget => ({ kind: 'scene', id: 'scene1', anchor: { quote: 'the lighthouse', prefix: '', suffix: '', start } });
    const entryAnchor: NoteTarget = { kind: 'entry', id: 'mara', anchor: { quote: 'grey', prefix: '', suffix: '', start: 3 } };
    await s().refreshAnchors([
      { noteId: a.id, target: moved(5) },
      { noteId: b.id, target: entryAnchor },
      { noteId: a.id, target: moved(9) },
      { noteId: 'unknown00000', target: moved(1) },
    ]);
    const refreshes = (await events()).filter((e) => e.kind === 'attach');
    expect(refreshes).toHaveLength(2);
    expect(refreshes.find((e) => e.note === a.id)).toMatchObject({ target: moved(9), on: '2.3 Night ferry', extra: { refresh: true } });
    expect(refreshes.find((e) => e.note === b.id)).toMatchObject({ target: entryAnchor, on: 'Mara', extra: { refresh: true } });
    expect(requestSync).toHaveBeenCalledTimes(1);
    expect(s().notes.map((x) => x.target)).toEqual([moved(9), entryAnchor]);
    await s().refreshAnchors([]);
    expect(requestSync).toHaveBeenCalledTimes(1);
  });

  it('events written in the same millisecond keep the order they were written in (never by chance)', async () => {
    await s().load(pid);
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-06T09:00:00.000Z') });
    try {
      const made: string[] = [];
      for (let i = 0; i < 8; i++) made.push((await s().add({ target: scene, on: '', text: `n${i}` })).id);
      expect(s().notes.map((x) => x.id)).toEqual(made);
      // A refresh in the same millisecond as the note it refreshes still applies.
      const moved: NoteTarget = { kind: 'scene', id: 'scene1', anchor: { quote: 'the lighthouse', prefix: '', suffix: '', start: 7 } };
      for (const id of made) await s().refreshAnchors([{ noteId: id, target: moved }]);
      expect(s().notes.map((x) => x.target)).toEqual(made.map(() => moved));
      // Resolve then reopen in the same millisecond: the later one wins.
      for (const id of made) {
        await s().setResolved(id, true);
        await s().setResolved(id, false);
      }
      expect(s().notes.map((x) => x.status)).toEqual(made.map(() => 'open'));
      const times = (await events()).map((e) => e.at);
      expect(new Set(times).size).toBe(times.length);
    } finally {
      vi.useRealTimers();
    }
  });

  it('the same action asked for twice while it is written writes once; a different one still writes', async () => {
    await s().load(pid);
    const note = await s().add({ target: scene, on: '', text: 'a' });
    await Promise.all([s().setResolved(note.id, true), s().setResolved(note.id, true), s().setColour(note.id, 'pink'), s().setColour(note.id, 'pink')]);
    await Promise.all([s().reply(note.id, 'r'), s().reply(note.id, 'r'), s().reply(note.id, 'other')]);
    const kinds = (await events()).map((e) => e.kind);
    expect(kinds.filter((k) => k === 'resolve')).toHaveLength(1);
    expect(kinds.filter((k) => k === 'colour')).toHaveLength(1);
    expect(kinds.filter((k) => k === 'reply')).toHaveLength(2);
    // Once written, the same action may be asked for again.
    await s().setResolved(note.id, false);
    await s().setResolved(note.id, true);
    expect((await events()).filter((e) => e.kind === 'resolve')).toHaveLength(2);
  });

  it('an edit or trash of a reply whose note is missing names that note, so it applies when the note arrives', async () => {
    await store.addNoteEvent(pid, { id: 'reply0000000', kind: 'reply', note: 'missing00000', source: 'writer', at: '2026-12-06T09:00:00Z', text: 'A' });
    await s().load(pid);
    expect(s().notes[0]).toMatchObject({ id: 'reply0000000', missingNote: true });
    await s().edit('reply0000000', 'reply0000000', 'A2');
    expect(await last()).toMatchObject({ kind: 'edit', note: 'missing00000', about: 'reply0000000', base: ['reply0000000'] });
    await s().setTrashed('reply0000000', true);
    expect(await last()).toMatchObject({ kind: 'trash', note: 'missing00000', about: 'reply0000000' });
    expect(s().notes[0]).toMatchObject({ text: 'A2', trashed: true, missingNote: true });
  });

  it('actions on a note it does not hold throw and write nothing', async () => {
    await s().load(pid);
    await expect(s().reply('nothing00000', 'x')).rejects.toThrow();
    await expect(s().edit('nothing00000', 'nothing00000', 'x')).rejects.toThrow();
    await expect(s().setResolved('nothing00000', true)).rejects.toThrow();
    await expect(s().setTrashed('nothing00000', true)).rejects.toThrow();
    await expect(s().attach('nothing00000', null, '')).rejects.toThrow();
    await expect(s().setColour('nothing00000', 'pink')).rejects.toThrow();
    expect(await events()).toEqual([]);
  });

  /**
   * Constraint 2: a note action writes exactly one new file under notes/ and nothing else. The book
   * has two scenes, an entry, a trashed scene and its manifest, all pushed once.
   */
  it('no note action changes any other file row, scene-index row, tombstone or the book row', async () => {
    const one = await store.createScene(pid, null, 'One');
    await store.writeScene(pid, one, 'The lighthouse was dark.');
    const two = await store.createScene(pid, null, 'Two');
    const gone = await store.createScene(pid, null, 'Gone');
    await store.createBibleEntry(pid, 'character', 'Mara');
    for (const f of await store.syncSnapshot(pid).then((x) => x.files)) await store.markPushed(pid, f.path, f.localRev, `rev-${f.path}`, f.text);
    await store.trash(pid, gone.id);
    await store.writeScene(pid, { ...two, synopsis: 'dirty, unpushed' }, 'words');

    const snapshot = async () => ({
      files: (await store.db.files.where('projectId').equals(pid).toArray()).filter((r) => !r.path.startsWith('notes/')),
      index: await store.db.sceneIndex.where('projectId').equals(pid).toArray(),
      tombstones: await store.db.tombstones.where('projectId').equals(pid).toArray(),
      project: await store.db.projects.get(pid),
    });
    const before = await snapshot();
    expect(before.files.map((f) => f.path).sort()).toHaveLength(5);
    expect(before.tombstones).toHaveLength(1);

    await s().load(pid);
    const target: NoteTarget = { kind: 'scene', id: one.id, anchor: { quote: 'lighthouse', prefix: 'The ', suffix: ' was', start: 4 } };
    let count = 0;
    const step = async (what: string, action: () => Promise<unknown>) => {
      await action();
      count++;
      expect(await snapshot(), what).toEqual(before);
      expect(await store.listNoteFiles(pid), what).toHaveLength(count);
    };
    const note = await s().add({ target, on: 'One', text: 'Q' });
    count = 1;
    expect(await snapshot()).toEqual(before);
    await step('reply', () => s().reply(note.id, 'A'));
    await step('edit', () => s().edit(note.id, note.id, 'Q2'));
    await step('resolve', () => s().setResolved(note.id, true));
    await step('reopen', () => s().setResolved(note.id, false));
    await step('trash', () => s().setTrashed(note.id, true));
    await step('restore', () => s().setTrashed(note.id, false));
    await step('trash a reply', () => s().setTrashed(note.id, true, s().notes[0]!.replies[0]!.id));
    await step('attach', () => s().attach(note.id, { kind: 'scene', id: gone.id }, 'Gone'));
    await step('make loose', () => s().attach(note.id, null, ''));
    await step('colour', () => s().setColour(note.id, 'blue'));
    await step('attach back', () => s().attach(note.id, target, 'One'));
    await step('refresh', () => s().refreshAnchors([{ noteId: note.id, target: { ...target, anchor: { ...target.anchor!, start: 5 } } }]));
    for (const f of await store.listNoteFiles(pid)) expect(f.path).toMatch(/^notes\/[a-z0-9]{12}\.md$/);
  });
});

describe('an action in flight never switches the open book (Task 2 review I1)', () => {
  /** Holds addNoteEvent until `release` is called, so another book can open meanwhile. */
  function holdWrites() {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const real = store.addNoteEvent.bind(store);
    vi.spyOn(store, 'addNoteEvent').mockImplementation(async (projectId, event) => {
      await gate;
      return real(projectId, event);
    });
    return () => {
      release();
    };
  }

  it('an add on book A still writing while book B opens leaves B open, with B’s notes, and the next note goes into B', async () => {
    await s().load(pid);
    const other = (await store.createProject('Q', 'novel')).id;
    const release = holdWrites();
    const inFlight = s().add({ target: null, on: '', text: 'Written in A' });
    await s().load(other);
    release();
    await inFlight;
    expect(s().projectId).toBe(other);
    expect(s().notes).toEqual([]);
    vi.mocked(store.addNoteEvent).mockRestore();
    await s().add({ target: null, on: '', text: 'Written in B' });
    expect((await events(pid)).map((e) => e.text)).toEqual(['Written in A']);
    expect((await events(other)).map((e) => e.text)).toEqual(['Written in B']);
    expect(s().notes.map((x) => x.text)).toEqual(['Written in B']);
  });

  it('an action still writing when the book is closed (resetNotes) does not bring its notes back', async () => {
    await s().load(pid);
    const release = holdWrites();
    const inFlight = s().add({ target: null, on: '', text: 'Late' });
    resetNotes();
    release();
    await inFlight;
    expect(s().projectId).toBeNull();
    expect(s().notes).toEqual([]);
    expect((await events(pid)).map((e) => e.text)).toEqual(['Late']);
  });
});

describe('an event from another device with a later clock (final review I2)', () => {
  const ahead = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();
  const other = (id: string, more: Partial<NoteEvent>): NoteEvent => ({ id, kind: 'resolve', note: '', source: 'writer', at: ahead(5), text: '', ...more });

  it('Reopen after a resolve stamped ahead takes effect, one file per click', async () => {
    await s().load(pid);
    const note = await s().add({ target: null, on: '', text: 'Q' });
    await store.addNoteEvent(pid, other('fastresolve1', { kind: 'resolve', note: note.id }));
    await s().load(pid);
    expect(s().notes[0]!.status).toBe('resolved');
    const count = (await events()).length;
    await s().setResolved(note.id, false);
    expect(s().notes[0]!.status).toBe('open');
    await s().setResolved(note.id, false);
    expect((await events()).length).toBe(count + 1);
  });

  it('Restore after a trash stamped ahead takes effect, one file per click', async () => {
    await s().load(pid);
    const note = await s().add({ target: null, on: '', text: 'Q' });
    await store.addNoteEvent(pid, other('fasttrash001', { kind: 'trash', note: note.id }));
    await s().load(pid);
    expect(s().notes[0]!.trashed).toBe(true);
    const count = (await events()).length;
    await s().setTrashed(note.id, false);
    expect(s().notes[0]!.trashed).toBe(false);
    await s().setTrashed(note.id, false);
    expect((await events()).length).toBe(count + 1);
  });

  it('Attach to… and the anchor refresh on a note stamped ahead take effect', async () => {
    const id = 'fastnote0001';
    await store.addNoteEvent(pid, { id, kind: 'note', note: id, target: null, on: '', source: 'writer', at: ahead(5), text: 'From the fast device' });
    await s().load(pid);
    await s().attach(id, scene, 'Scene 1');
    expect(s().notes[0]!.target).toEqual(scene);
    const moved: NoteTarget = { kind: 'scene', id: 'scene1', anchor: { quote: 'the lighthouse', prefix: 'at ', suffix: '', start: 3 } };
    const count = (await events()).length;
    await s().refreshAnchors([{ noteId: id, target: moved }]);
    expect(s().notes[0]!.target).toEqual(moved);
    expect((await events()).length).toBe(count + 1);
  });

  it('after a reload with the clock set back, Reopen still takes effect', async () => {
    await s().load(pid);
    const note = await s().add({ target: null, on: '', text: 'Q' });
    // Written by this device before its clock was set back an hour and the page reloaded.
    await store.addNoteEvent(pid, other('beforereload', { kind: 'resolve', note: note.id, at: new Date(Date.now() + 10_000).toISOString() }));
    resetNotes();
    vi.useFakeTimers({ now: Date.now() - 60 * 60_000, toFake: ['Date'] });
    try {
      await s().load(pid);
      await s().setResolved(note.id, false);
    } finally {
      vi.useRealTimers();
    }
    expect(s().notes[0]!.status).toBe('open');
  });
});

describe('two identical adds in flight (final review M1)', () => {
  it('both return the one note written', async () => {
    await s().load(pid);
    const [a, b] = await Promise.all([s().add({ target: null, on: '', text: 'Once' }), s().add({ target: null, on: '', text: 'Once' })]);
    expect((await events()).filter((e) => e.kind === 'note')).toHaveLength(1);
    expect(b.id).toBe(a.id);
    expect(s().notes.map((x) => x.id)).toEqual([a.id]);
  });
});

// Step 11, preflight section E.
describe('a note in the trash deleted for good', () => {
  it('deleteForGood removes the note’s files through the store, asks for a sync and folds again; refused for a note that is not in the trash', async () => {
    await s().load(pid);
    const note = await s().add({ target: null, on: '', text: 'Q' });
    await s().reply(note.id, 'A');
    const other = await s().add({ target: null, on: '', text: 'Kept' });
    const count = (await events()).length;
    await expect(s().deleteForGood(note.id)).rejects.toBeInstanceOf(NotInTrashError);
    expect(await events()).toHaveLength(count);
    await s().setTrashed(note.id, true);
    vi.mocked(requestSync).mockClear();
    await s().deleteForGood(note.id);
    expect(requestSync).toHaveBeenCalledTimes(1);
    expect(s().notes.map((x) => x.id)).toEqual([other.id]);
    const left = await events();
    expect(left.map((e) => e.kind).sort()).toEqual(['note', 'trash']);
    expect(left.find((e) => e.kind === 'trash')!.extra).toMatchObject({ forGood: true });
    // Asked for twice while it runs (a double click): done once, and both calls resolve.
    const second = await s().add({ target: null, on: '', text: 'Second' });
    await s().setTrashed(second.id, true);
    await Promise.all([s().deleteForGood(second.id), s().deleteForGood(second.id)]);
    expect((await events()).filter((e) => e.extra?.forGood === true)).toHaveLength(2);
  });

  it('deleteAllForGood deletes the notes it is given that are in the trash and says how many; with none it writes nothing and asks for no sync', async () => {
    await s().load(pid);
    const a = await s().add({ target: null, on: '', text: 'A' });
    const b = await s().add({ target: scene, on: 'Scene 1', text: 'B' });
    const kept = await s().add({ target: null, on: '', text: 'Kept' });
    await s().setTrashed(a.id, true);
    await s().setTrashed(b.id, true);
    vi.mocked(requestSync).mockClear();
    expect(await s().deleteAllForGood([a.id, b.id])).toBe(2);
    expect(requestSync).toHaveBeenCalledTimes(1);
    expect(s().notes.map((x) => x.id)).toEqual([kept.id]);
    vi.mocked(requestSync).mockClear();
    const count = (await events()).length;
    expect(await s().deleteAllForGood([a.id, b.id, kept.id])).toBe(0);
    expect(await s().deleteAllForGood([])).toBe(0);
    expect(await events()).toHaveLength(count);
    expect(requestSync).not.toHaveBeenCalled();
  });

  // Fix round 1 (review I2): one sync pass first, so a restore already in the storage is seen.
  it('deleteForGood syncs first; a note restored on another device meanwhile is refused, kept, and shown out of the trash', async () => {
    await s().load(pid);
    const note = await s().add({ target: null, on: '', text: 'Restored elsewhere' });
    await s().reply(note.id, 'Its reply');
    await s().setTrashed(note.id, true);
    // The pass brings the other device's restore.
    vi.mocked(syncFirst).mockImplementationOnce(async (projectId) => {
      expect(projectId).toBe(pid);
      await store.addNoteEvent(pid, { id: 'restore00000', kind: 'restore', note: note.id, source: 'writer', at: await later(), text: '' });
    });
    vi.mocked(requestSync).mockClear();
    const count = (await events()).length;
    await expect(s().deleteForGood(note.id)).rejects.toBeInstanceOf(NotInTrashError);
    expect(syncFirst).toHaveBeenCalledTimes(1);
    expect((await events()).length).toBe(count + 1);
    expect((await events()).some((e) => e.extra?.forGood === true)).toBe(false);
    // The list is read again, so the note is no longer shown in the trash (review M6).
    expect(s().notes.map((x) => [x.text, x.trashed, x.replies.length])).toEqual([['Restored elsewhere', false, 1]]);
    expect(requestSync).not.toHaveBeenCalled();
    // With nothing new in the storage the deletion goes ahead after the pass.
    await s().setTrashed(note.id, true);
    await s().deleteForGood(note.id);
    expect(syncFirst).toHaveBeenCalledTimes(2);
    expect(s().notes).toEqual([]);
  });

  it('deleteAllForGood syncs first and deletes only what is still in the trash after it', async () => {
    await s().load(pid);
    const a = await s().add({ target: null, on: '', text: 'A' });
    const b = await s().add({ target: null, on: '', text: 'B' });
    await s().setTrashed(a.id, true);
    await s().setTrashed(b.id, true);
    vi.mocked(syncFirst).mockImplementationOnce(async () => {
      await store.addNoteEvent(pid, { id: 'restore00001', kind: 'restore', note: b.id, source: 'writer', at: await later(), text: '' });
    });
    expect(await s().deleteAllForGood([a.id, b.id])).toBe(1);
    expect(s().notes.map((x) => [x.text, x.trashed])).toEqual([['B', false]]);
    // All of them restored meanwhile: nothing is deleted, nothing written.
    await s().setTrashed(b.id, true);
    vi.mocked(syncFirst).mockImplementationOnce(async () => {
      await store.addNoteEvent(pid, { id: 'restore00002', kind: 'restore', note: b.id, source: 'writer', at: await later(), text: '' });
    });
    expect(await s().deleteAllForGood([b.id])).toBe(0);
    expect(s().notes.map((x) => [x.text, x.trashed])).toEqual([['B', false]]);
  });

  // Fix round 2 (re-review N1): the sync that runs first must not widen what one press deletes.
  it('deleteAllForGood never deletes a note that came into the trash during its sync: one restored, one newly arrived', async () => {
    await s().load(pid);
    const a = await s().add({ target: null, on: '', text: 'A' });
    const b = await s().add({ target: null, on: '', text: 'B' });
    await s().setTrashed(a.id, true);
    await s().setTrashed(b.id, true);
    const asked = s().notes.filter((x) => x.trashed).map((x) => x.id);
    // The pass brings another device's restore of B, and a note that device moved to its trash.
    vi.mocked(syncFirst).mockImplementationOnce(async () => {
      await store.addNoteEvent(pid, { id: 'restore00003', kind: 'restore', note: b.id, source: 'writer', at: await later(), text: '' });
      await store.addNoteEvent(pid, { id: 'arrived00000', kind: 'note', note: 'arrived00000', target: null, on: '', source: 'writer', at: await later(), text: 'Trashed on the laptop, to think about' });
      await store.addNoteEvent(pid, { id: 'arrivedtrash', kind: 'trash', note: 'arrived00000', source: 'writer', at: await later(), text: '' });
    });
    expect(await s().deleteAllForGood(asked)).toBe(1);
    expect(s().notes.map((x) => [x.text, x.trashed]).sort()).toEqual([['B', false], ['Trashed on the laptop, to think about', true]]);
    expect((await events()).filter((e) => e.extra?.forGood === true).map((e) => e.note)).toEqual([a.id]);
  });

  it('deleteAllForGood leaves alone notes trashed elsewhere since the last pull: only the ones asked about go', async () => {
    await s().load(pid);
    const a = await s().add({ target: null, on: '', text: 'A' });
    const other = await s().add({ target: null, on: '', text: 'Open here, trashed on the laptop an hour ago' });
    await s().setTrashed(a.id, true);
    vi.mocked(syncFirst).mockImplementationOnce(async () => {
      await store.addNoteEvent(pid, { id: 'elsetrash000', kind: 'trash', note: other.id, source: 'writer', at: await later(), text: '' });
    });
    expect(await s().deleteAllForGood([a.id])).toBe(1);
    expect(s().notes.map((x) => [x.id, x.trashed])).toEqual([[other.id, true]]);
    expect((await events()).map((e) => e.id)).toContain(other.id);
  });

  it('a pass that fails or never ends does not stop the deletion', async () => {
    await s().load(pid);
    const note = await s().add({ target: null, on: '', text: 'Q' });
    await s().setTrashed(note.id, true);
    vi.mocked(syncFirst).mockRejectedValueOnce(new Error('offline'));
    await s().deleteForGood(note.id);
    expect(s().notes).toEqual([]);
  });

  it('with no book open both throw and nothing is written', async () => {
    await expect(s().deleteForGood('nothing00000')).rejects.toThrow();
    await expect(s().deleteAllForGood(['nothing00000'])).rejects.toThrow();
  });
});
