// The open book's notes (plan D10): read from its notes/ files, parsed and folded. Every action
// writes exactly one new note event file (constraint 2), asks for a sync as any other change of
// the book does, and folds again. Nothing here changes a note file, and one thing only deletes
// any: a note in the trash deleted for good (step 11, preflight section E), through the store.
import { create } from 'zustand';
import type { StoreApi, UseBoundStore } from 'zustand';
import { getStore } from '../app/store';
import { NotFoundError } from '../store/projectStore';
import { isAppId, newId } from '../project/ids';
import { noteIdOf } from '../project/paths';
import { requestSync, syncFirst } from '../sync/syncScheduler';
import { foldNotes } from './fold';
import type { Message, Note } from './fold';
import { parseNoteFile } from './noteFile';
import { getNoteName } from './noteName';
import type { NoteEvent, NoteTarget, PostitColour } from './types';

/** The most characters a note, reply or edit may hold (D22). */
export const NOTE_MAX_LENGTH = 10_000;

/** A note, reply or edit is longer than NOTE_MAX_LENGTH characters (preflight F47). */
export class NoteTooLongError extends Error {
  constructor(message = `A note can be at most ${NOTE_MAX_LENGTH} characters`) {
    super(message);
    this.name = 'NoteTooLongError';
  }
}

export interface NotesState {
  /** The book whose notes these are; null when no book is open. */
  projectId: string | null;
  notes: Note[];
  /** Files under notes/ that cannot be read as a note event; kept untouched. */
  unreadable: number;
  /** Reads and folds the book's notes. Never rejects: a failed read keeps what is shown. */
  load(projectId: string): Promise<void>;
  add(input: { target: NoteTarget | null; on: string; text: string; colour?: PostitColour; source?: 'writer' | 'claude'; author?: string }): Promise<Note>;
  reply(noteId: string, text: string): Promise<void>;
  /** Edits the note (`messageId` = `noteId`) or one of its replies; `base` is the message's current leaves. */
  edit(noteId: string, messageId: string, text: string): Promise<void>;
  /** No event when it is already so. */
  setResolved(noteId: string, resolved: boolean): Promise<void>;
  /** The note, or with `replyId` one reply. No event when it is already so. */
  setTrashed(noteId: string, trashed: boolean, replyId?: string): Promise<void>;
  /** Moves the note to `target` (null: a loose note); `on` names it as it is now. */
  attach(noteId: string, target: NoteTarget | null, on: string): Promise<void>;
  /** No event when it is already that colour. */
  setColour(noteId: string, colour: PostitColour): Promise<void>;
  /** D5: one refresh event per note (the last change given for it), keeping its `on`; unknown notes are skipped. */
  refreshAnchors(changes: { noteId: string; target: NoteTarget }[]): Promise<void>;
  /**
   * Deletes a note in the trash for good, its replies with it (section E): from this device now,
   * from the storage and the writer's other devices by the sync it asks for. It cannot be undone.
   * Rejects with NotInTrashError, changing nothing, for a note that is not in the trash. It syncs
   * once first when it can (syncFirst), so that also holds for a note another device has restored
   * and pushed; the notes are read again either way.
   */
  deleteForGood(noteId: string): Promise<void>;
  /**
   * Deletes for good those of `noteIds` (the notes the writer was asked about) that are still in
   * the trash after the same sync; resolves how many went. No other note goes, whatever came into
   * the trash meanwhile. Nothing is written, and nothing synced, when there is none.
   */
  deleteAllForGood(noteIds: readonly string[]): Promise<number>;
}

/** The parsed events of the loaded book, by path, with the text they were parsed from. */
let parsed = new Map<string, { text: string; event: NoteEvent | null }>();
let loadToken = 0;

const tooLong = (text: string) => Array.from(text).length > NOTE_MAX_LENGTH;

/** Writes under way, by what they write (ids and times aside). */
const writing = new Map<string, Promise<NoteEvent[]>>();

/** The time of the last event this tab wrote (ms). */
let lastAt = -Infinity;

/**
 * The time for a new event: now, but always later than the last event this tab wrote and than
 * every event of the book it can see (`after`, ms). Events are ordered by time and then by their
 * random id (fold.ts), so two written in the same millisecond would otherwise take an order by
 * chance: a refresh could be ignored as older than the note it refreshes, or a reopen lose to the
 * resolve just before it. And an event from another device with a clock ahead, or one this
 * device wrote before its clock was set back, would otherwise win over the writer's next action
 * (final review I2).
 */
function nextAt(after = -Infinity): string {
  const t = Math.max(Date.now(), lastAt + 1, after + 1);
  lastAt = t;
  return new Date(t).toISOString();
}

export const useNotes: UseBoundStore<StoreApi<NotesState>> = create<NotesState>()((set, get) => {
  /**
   * `reload`: an action folding again after its write. It never changes which book is open: when
   * another book opened, or the book was closed, while the action wrote, it does nothing
   * (Task 2 review I1).
   */
  const load = async (projectId: string, reload = false): Promise<void> => {
    if (reload && get().projectId !== projectId) return;
    const token = ++loadToken;
    if (get().projectId !== projectId) {
      parsed = new Map();
      set({ projectId, notes: [], unreadable: 0 });
    }
    try {
      const files = await getStore().listNoteFiles(projectId);
      if (token !== loadToken) return;
      let changed = files.length !== parsed.size;
      const next = new Map<string, { text: string; event: NoteEvent | null }>();
      for (const { path, text } of files) {
        const had = parsed.get(path);
        if (had && had.text === text) next.set(path, had);
        else {
          changed = true;
          next.set(path, { text, event: parseNoteFile(path, text) });
        }
      }
      if (!changed) return; // the same files: keep the same notes, so nothing redraws
      parsed = next;
      const events = [...next.values()].flatMap((p) => (p.event ? [p.event] : []));
      // Only a file named as the app names note files counts as unreadable; a writer's own file in notes/ is not a note (ruling 4).
      const unreadable = [...next].filter(([path, p]) => !p.event && isAppId(noteIdOf(path) ?? '')).length;
      set({ notes: foldNotes(events), unreadable });
    } catch (e) {
      console.error(e);
    }
  };

  /** The time of the newest event among the book's folded notes (ms), or -Infinity. */
  const latestAt = (): number =>
    get().notes.reduce((t, note) => {
      const u = Date.parse(note.updated);
      return Number.isNaN(u) ? t : Math.max(t, u);
    }, -Infinity);

  const book = (): string => {
    const projectId = get().projectId;
    if (!projectId) throw new Error('No book is open');
    return projectId;
  };

  const noteOf = (noteId: string): Note => {
    const note = get().notes.find((x) => x.id === noteId);
    if (!note) throw new NotFoundError(`Note ${noteId} not found`);
    return note;
  };

  /** A note to add a reply or a note-wide event to: not a reply shown alone because its note is missing. */
  const wholeNote = (noteId: string): Note => {
    const note = noteOf(noteId);
    if (note.missingNote) throw new NotFoundError(`Note ${noteId} is missing`);
    return note;
  };

  /** The message, and the `note` and `about` its events carry (a reply shown alone keeps its missing note's id). */
  const messageOf = (noteId: string, messageId: string): { message: Message; note: string; about?: string } => {
    const note = noteOf(noteId);
    const message = messageId === noteId ? note : note.replies.find((r) => r.id === messageId);
    if (!message) throw new NotFoundError(`Message ${messageId} not found`);
    if (note.missingNote) {
      const owner = [...parsed.values()].find((p) => p.event?.id === messageId)?.event?.note;
      if (!owner) throw new NotFoundError(`Message ${messageId} not found`);
      return { message, note: owner, about: messageId };
    }
    return { message, note: noteId, ...(messageId === noteId ? {} : { about: messageId }) };
  };

  /**
   * Writes events (each a new file), asks for a sync and folds again. The same write asked for again
   * while it is under way (a double click, a key held down: the state it was checked against is not
   * yet folded) is not written twice; the caller waits for the first (Task 10 review I1). Resolves
   * with the events written: the first call's, for a call that waited for it (final review M1).
   */
  const write = (projectId: string, events: NoteEvent[]): Promise<NoteEvent[]> => {
    if (events.length === 0) return Promise.resolve(events);
    const key = JSON.stringify([projectId, events.map(({ id: _id, at: _at, ...rest }) => (rest.kind === 'note' ? { ...rest, note: '' } : rest))]);
    const running = writing.get(key);
    if (running) return running;
    const done = (async () => {
      for (const event of events) await getStore().addNoteEvent(projectId, event);
      requestSync('edit');
      await load(projectId, true);
      return events;
    })().finally(() => writing.delete(key));
    writing.set(key, done);
    return done;
  };

  /**
   * A new event: a fresh id, the time now, and the name on notes when one is set. An event from
   * Claude always carries the author Claude, never the writer's name or another given one (Task 2 M2).
   */
  const event = (fields: Omit<NoteEvent, 'id' | 'at' | 'source' | 'text'> & Partial<Pick<NoteEvent, 'id' | 'source' | 'text'>>): NoteEvent => {
    const at = nextAt(latestAt());
    if (fields.source === 'claude') return { id: newId(), at, text: '', ...fields, source: 'claude', author: 'Claude' };
    const author = getNoteName();
    return { id: newId(), source: 'writer', at, text: '', ...(author ? { author } : {}), ...fields };
  };

  /** A deletion for good under way, by what it deletes: asked for again meanwhile, the caller waits for the first. */
  const deleting = new Map<string, Promise<number>>();
  const forGood = (projectId: string, noteId: string | readonly string[]): Promise<number> => {
    if (typeof noteId !== 'string' && noteId.length === 0) return Promise.resolve(0);
    const key = JSON.stringify([projectId, typeof noteId === 'string' ? noteId : [...noteId].sort()]);
    const running = deleting.get(key);
    if (running) return running;
    const done = (async () => {
      const store = getStore();
      // One sync pass first, when the book is linked and online: a note restored on another
      // device is then out of the trash here too, and is not deleted (the store refuses it; with
      // several, it is not among them). The pass may also bring notes into the trash: none of
      // those goes, only what was asked about. Best effort: bounded, and a failure changes nothing.
      await syncFirst(projectId).catch((e: unknown) => console.error(e));
      try {
        const removed = typeof noteId === 'string' ? (await store.deleteNoteForGood(projectId, noteId), 1) : (await store.deleteTrashedNotesForGood(projectId, noteId)).removed;
        if (removed > 0) requestSync('edit');
        return removed;
      } finally {
        // Read again whatever happened: the notes are gone, or the refused one is shown where it now is.
        // A failure to read is not a failure to delete.
        await load(projectId, true).catch((e: unknown) => console.error(e));
      }
    })().finally(() => deleting.delete(key));
    deleting.set(key, done);
    return done;
  };

  return {
    projectId: null,
    notes: [],
    unreadable: 0,
    load: (projectId) => load(projectId),

    async deleteForGood(noteId) {
      await forGood(book(), noteId);
    },

    async deleteAllForGood(noteIds) {
      return forGood(book(), noteIds);
    },

    async add({ target, on, text, colour, source, author }) {
      const projectId = book();
      if (tooLong(text)) throw new NoteTooLongError();
      const id = newId();
      const e = event({ id, kind: 'note', note: id, target, on, text, ...(colour ? { colour } : {}), ...(source ? { source } : {}), ...(author ? { author } : {}) });
      const [written = e] = await write(projectId, [e]);
      return get().notes.find((x) => x.id === written.id) ?? foldNotes([written])[0]!;
    },

    async reply(noteId, text) {
      const projectId = book();
      if (tooLong(text)) throw new NoteTooLongError();
      wholeNote(noteId);
      await write(projectId, [event({ kind: 'reply', note: noteId, text })]);
    },

    async edit(noteId, messageId, text) {
      const projectId = book();
      if (tooLong(text)) throw new NoteTooLongError();
      const { message, note, about } = messageOf(noteId, messageId);
      await write(projectId, [event({ kind: 'edit', note, ...(about ? { about } : {}), base: [...message.leaves], text })]);
    },

    async setResolved(noteId, resolved) {
      const projectId = book();
      const note = wholeNote(noteId);
      if ((note.status === 'resolved') === resolved) return;
      await write(projectId, [event({ kind: resolved ? 'resolve' : 'reopen', note: noteId })]);
    },

    async setTrashed(noteId, trashed, replyId) {
      const projectId = book();
      const { message, note, about } = messageOf(noteId, replyId ?? noteId);
      if (message.trashed === trashed) return;
      await write(projectId, [event({ kind: trashed ? 'trash' : 'restore', note, ...(about ? { about } : {}) })]);
    },

    async attach(noteId, target, on) {
      const projectId = book();
      wholeNote(noteId);
      await write(projectId, [event({ kind: 'attach', note: noteId, target, on })]);
    },

    async setColour(noteId, colour) {
      const projectId = book();
      if (wholeNote(noteId).colour === colour) return;
      await write(projectId, [event({ kind: 'colour', note: noteId, colour })]);
    },

    async refreshAnchors(changes) {
      const projectId = book();
      const latest = new Map<string, NoteTarget>();
      for (const { noteId, target } of changes) latest.set(noteId, target);
      const events: NoteEvent[] = [];
      for (const [noteId, target] of latest) {
        const note = get().notes.find((x) => x.id === noteId && !x.missingNote);
        if (note) events.push(event({ kind: 'attach', note: noteId, target, on: note.on, extra: { refresh: true } }));
      }
      await write(projectId, events);
    },
  };
});

/** Forgets the open book's notes (the book is closed). */
export function resetNotes(): void {
  loadToken++;
  parsed = new Map();
  useNotes.setState({ projectId: null, notes: [], unreadable: 0 });
}
