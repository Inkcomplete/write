// A note as the writer sees it, folded from its write-once events (plan D2). Pure: every device
// that holds the same event files computes the same notes, whatever order the files arrived in.
// For each field the newest event wins, ordered by `at` (as a time) and then by `id`.
//
// One thing is final whatever the order (step 11, preflight section E): a note deleted for good.
// Its marker is a `trash` event of the note with two more keys, `forGood: true` and `gone: [ids]`,
// the ids of every event file of the note the deleting device held. A note with a marker is in no
// list and no count, and a later `restore` does not bring it back. An event of that note the
// marker does not name was written where the deleting device could not see it: when it carries
// text (a reply, an edit) it is shown on its own as a loose note, so the writer's words are never
// lost; when it carries none it is a leftover, which the sync engine removes (deletedForGood).
import type { NoteEvent, NoteTarget, PostitColour } from './types';

/** One wording of a message: the message itself or an edit of it. */
export interface Wording {
  id: string;
  text: string;
  author?: string;
  at: string;
}

/** A note or a reply, with its edits folded in. */
export interface Message {
  id: string;
  /** The shown wording: the newest leaf (D2). */
  text: string;
  /** Who wrote the message (its first wording). */
  author?: string;
  source: 'writer' | 'claude';
  /** When the message was written. */
  at: string;
  /** The time of the shown wording when it is an edit. */
  edited?: string;
  /** Ids to name in `base` on the next edit: every wording no edit replaces, oldest first. */
  leaves: string[];
  /** The other leaves, oldest first: shown as "Another wording, from another device". */
  others: Wording[];
  trashed: boolean;
}

export interface Note extends Message {
  target: NoteTarget | null;
  /** The target's name when it was attached (D3); '' for a loose note. */
  on: string;
  colour: PostitColour;
  status: 'open' | 'resolved';
  resolvedAt?: string;
  trashedAt?: string;
  /** By `at`, then id; trashed replies included with `trashed: true`. */
  replies: Message[];
  /** A reply whose note has not arrived or is gone: shown on its own. */
  missingNote?: boolean;
  /**
   * With `missingNote`: its note was deleted for good before the deleting device had seen these
   * words. Such a note can itself be deleted for good from the trash; a reply whose note has only
   * not arrived yet cannot.
   */
  noteDeleted?: boolean;
  /** The newest event's time. */
  updated: string;
}

/** Whether an `attach` event is an anchor refresh (D5): it may change only the anchor (preflight F14). */
export const isRefresh = (e: NoteEvent): boolean => e.kind === 'attach' && e.extra?.refresh === true;

const timeOf = (at: string): number => {
  const t = Date.parse(at);
  return Number.isNaN(t) ? -Infinity : t;
};

/** Event order: by time, then by id. A total order, so sorting never depends on the input order. Every list of notes sorts by it (compareByTime). */
function compare(a: { at: string; id: string }, b: { at: string; id: string }): number {
  const ta = timeOf(a.at);
  const tb = timeOf(b.at);
  if (ta !== tb) return ta < tb ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** The fold's own time order, for any list of notes or events: oldest first. */
export const compareByTime = compare;

const newest = <T extends { at: string; id: string }>(list: T[]): T | undefined =>
  list.reduce<T | undefined>((best, e) => (best === undefined || compare(e, best) > 0 ? e : best), undefined);

/** Same target, the anchor aside. */
function sameTarget(a: NoteTarget | null | undefined, b: NoteTarget | null): boolean {
  if (!a || !b || a.kind !== b.kind) return false;
  if (a.kind === 'cell') return b.kind === 'cell' && a.scene === b.scene && a.line === b.line;
  return b.kind !== 'cell' && a.id === b.id;
}

/** `target` with the anchor of `from` (scene and entry targets only have one). */
function withAnchor(target: NoteTarget, from: NoteTarget): NoteTarget {
  if (target.kind !== 'scene' && target.kind !== 'entry') return target;
  const anchor = from.kind === target.kind ? from.anchor : undefined;
  return anchor ? { kind: target.kind, id: target.id, anchor } : { kind: target.kind, id: target.id };
}

/** Whether an event is the marker of a note deleted for good (section E): a `trash` of the note itself with `forGood: true`. */
export const isForGood = (e: NoteEvent): boolean => e.kind === 'trash' && e.extra?.forGood === true && (e.about === undefined || e.about === e.note);

/** The event ids a marker names (`gone`); anything in the list that is not text is not an id. */
export function goneOf(marker: NoteEvent): string[] {
  const gone = marker.extra?.gone;
  return Array.isArray(gone) ? gone.filter((id): id is string => typeof id === 'string' && id !== '') : [];
}

/**
 * A short sum of an event's words, written into a marker beside each id it names (`sums`, in step
 * with `gone`), so that every device can tell whether the file at a named path still holds the
 * words the deleting device saw. Not a secret and not proof against intent: it only has to tell a
 * hand edit or a duplicate from the event itself. It starts with a letter so no file reads it as a number.
 */
export function wordsSum(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `s${text.length.toString(36)}x${h.toString(36)}`;
}

/** The sum a marker gives for each id it names; none for a marker without `sums` (hand-made), or one out of step with `gone`. */
export function sumsOf(marker: NoteEvent): Map<string, string> {
  const gone = marker.extra?.gone;
  const sums = marker.extra?.sums;
  const out = new Map<string, string>();
  if (!Array.isArray(gone) || !Array.isArray(sums) || gone.length !== sums.length) return out;
  gone.forEach((id, i) => {
    const sum: unknown = sums[i];
    if (typeof id === 'string' && id !== '' && typeof sum === 'string') out.set(id, sum);
  });
  return out;
}

/** An event that holds words of the writer's: a note, a reply or an edit; or anything else with text in its file. */
const hasWords = (e: NoteEvent): boolean => e.kind === 'note' || e.kind === 'reply' || e.kind === 'edit' || e.text.trim() !== '';

/** Message `m` with its edits and trash events from `list` (its note's events, in order). `mine` (optional) says which events are about it. */
function foldMessage(
  m: NoteEvent,
  list: NoteEvent[],
  isNote: boolean,
  mine?: (e: NoteEvent) => boolean,
): { message: Message; trashedAt?: string; events: NoteEvent[] } {
  const about = mine ?? ((e: NoteEvent) => (isNote ? e.about === undefined || e.about === m.id : e.about === m.id));
  const edits = list.filter((e) => e.kind === 'edit' && about(e));
  const wordings = [m, ...edits].sort(compare);
  const replaced = new Set(edits.flatMap((e) => e.base ?? []));
  let leaves = wordings.filter((w) => !replaced.has(w.id));
  // Edits that name each other in a ring leave no leaf: show the newest wording.
  if (leaves.length === 0) leaves = [wordings[wordings.length - 1]!];
  const shown = leaves[leaves.length - 1]!;
  const trash = newest(list.filter((e) => (e.kind === 'trash' || e.kind === 'restore') && about(e)));
  const message: Message = {
    id: m.id,
    text: shown.text,
    ...(m.author !== undefined ? { author: m.author } : {}),
    source: m.source,
    at: m.at,
    ...(shown !== m ? { edited: shown.at } : {}),
    leaves: leaves.map((w) => w.id),
    others: leaves
      .filter((w) => w !== shown)
      .map((w) => ({ id: w.id, text: w.text, ...(w.author !== undefined ? { author: w.author } : {}), at: w.at })),
    trashed: trash?.kind === 'trash',
  };
  return { message, ...(trash?.kind === 'trash' ? { trashedAt: trash.at } : {}), events: [m, ...edits, ...(trash ? [trash] : [])] };
}

/** A note from its `note` event and every other event naming it. */
function foldNote(head: NoteEvent, list: NoteEvent[]): Note {
  const { message, trashedAt } = foldMessage(head, list, true);
  const placed = newest(list.filter((e) => e === head || (e.kind === 'attach' && !isRefresh(e))))!;
  let target = placed.target ?? null;
  const refresh = newest(list.filter((e) => isRefresh(e) && compare(e, placed) > 0 && sameTarget(e.target, target)));
  if (target && refresh?.target) target = withAnchor(target, refresh.target);
  const colour = newest(list.filter((e) => (e === head && e.colour !== undefined) || (e.kind === 'colour' && e.colour !== undefined)))?.colour;
  const status = newest(list.filter((e) => e.kind === 'resolve' || e.kind === 'reopen'));
  return {
    ...message,
    target,
    on: placed.on ?? '',
    colour: colour ?? 'yellow',
    status: status?.kind === 'resolve' ? 'resolved' : 'open',
    ...(status?.kind === 'resolve' ? { resolvedAt: status.at } : {}),
    ...(trashedAt !== undefined ? { trashedAt } : {}),
    replies: list.filter((e) => e.kind === 'reply').map((r) => foldMessage(r, list, false).message),
    updated: newest(list)!.at,
  };
}

/** A reply whose note is missing, shown on its own: loose, open, yellow, with its own edits and trash. */
function foldOrphan(reply: NoteEvent, list: NoteEvent[]): Note {
  const { message, trashedAt, events } = foldMessage(reply, list, false);
  return {
    ...message,
    target: null,
    on: '',
    colour: 'yellow',
    status: 'open',
    ...(trashedAt !== undefined ? { trashedAt } : {}),
    replies: [],
    missingNote: true,
    updated: newest(events)!.at,
  };
}

/**
 * What is left of a note deleted for good (`list`: its events in order, at least one a marker).
 * `roots`: each event with text that no marker names, with the events about it: shown as a loose
 * note of its own. A reply or the note itself is a root; so is an edit of something that is not
 * one (the reply it edits was named, and is gone). `leftovers`: the unnamed events without words
 * that are about no root (a resolve, a colour, a trash or restore of what is gone).
 */
function leftOf(list: NoteEvent[]): { roots: { root: NoteEvent; events: NoteEvent[] }[]; leftovers: NoteEvent[] } {
  const gone = new Set(list.filter(isForGood).flatMap(goneOf));
  const unnamed = list.filter((e) => !gone.has(e.id) && !isForGood(e));
  const worded = unnamed.filter((e) => e.kind === 'note' || e.kind === 'reply' || e.kind === 'edit');
  const ids = new Set(worded.map((e) => e.id));
  /** The message an edit, trash or restore is about. */
  const aboutOf = (e: NoteEvent) => e.about ?? e.note;
  const rootIds = new Set(worded.filter((e) => e.kind !== 'edit' || !ids.has(aboutOf(e)) || aboutOf(e) === e.id).map((e) => e.id));
  // An edit of an edit that is itself folded into something stands alone: nothing with words is dropped.
  const roots = worded.filter((e) => rootIds.has(e.id) || !rootIds.has(aboutOf(e)));
  const isRoot = new Set(roots.map((e) => e.id));
  const taken = new Set<NoteEvent>();
  const out = roots.map((root) => {
    const events = unnamed.filter(
      (e) => e !== root && !isRoot.has(e.id) && (e.kind === 'edit' || e.kind === 'trash' || e.kind === 'restore') && aboutOf(e) === root.id,
    );
    for (const e of [root, ...events]) taken.add(e);
    return { root, events };
  });
  return { roots: out, leftovers: unnamed.filter((e) => !taken.has(e) && !hasWords(e)) };
}

/** What the events fold to: the notes, and the event files each note that may be deleted for good is made of. */
function fold(events: NoteEvent[]): { notes: Note[]; files: Map<string, { note: string; ids: string[] }>; forGood: ForGood } {
  const byId = new Map<string, NoteEvent>();
  const text = new Map<NoteEvent, string>();
  const key = (e: NoteEvent) => text.get(e) ?? (text.set(e, JSON.stringify(e)), text.get(e)!);
  for (const e of events) {
    const had = byId.get(e.id);
    if (!had || (had !== e && key(e) < key(had))) byId.set(e.id, e);
  }
  const byNote = new Map<string, NoteEvent[]>();
  for (const e of [...byId.values()].sort(compare)) {
    const list = byNote.get(e.note);
    if (list) list.push(e);
    else byNote.set(e.note, [e]);
  }
  const notes: Note[] = [];
  const files = new Map<string, { note: string; ids: string[] }>();
  const forGood: ForGood = { named: new Map(), notes: new Set(), leftovers: new Set(), sums: new Map(), restored: new Set() };
  for (const [noteId, list] of byNote) {
    const markers = list.filter(isForGood);
    if (markers.length) {
      // Deleted for good: final. Only words no marker names are shown, each as a loose note.
      forGood.notes.add(noteId);
      const gone = new Set<string>();
      for (const marker of markers) {
        const sums = sumsOf(marker);
        for (const id of goneOf(marker)) {
          // A marker is never removed, whatever names it; nor a file that reads as another note's event.
          const held = byId.get(id);
          if (held && (isForGood(held) || held.note !== noteId)) continue;
          gone.add(id);
          const by = forGood.named.get(id);
          if (by) by.add(noteId);
          else forGood.named.set(id, new Set([noteId]));
          // Unknown (a marker without sums) is told apart from known: null.
          const known = forGood.sums.get(id) ?? forGood.sums.set(id, new Set()).get(id)!;
          known.add(sums.get(id) ?? null);
        }
      }
      // A restore of the note itself that no marker names: the deleting device had not seen it.
      if (list.some((e) => e.kind === 'restore' && !gone.has(e.id) && (e.about === undefined || e.about === noteId))) forGood.restored.add(noteId);
      const { roots, leftovers } = leftOf(list);
      for (const e of leftovers) forGood.leftovers.add(e.id);
      for (const { root, events } of roots) {
        const { message, trashedAt } = foldMessage(root, events, false, () => true);
        notes.push({
          ...message,
          target: null,
          on: '',
          colour: 'yellow',
          status: 'open',
          ...(trashedAt !== undefined ? { trashedAt } : {}),
          replies: [],
          missingNote: true,
          noteDeleted: true,
          updated: newest([root, ...events])!.at,
        });
        files.set(root.id, { note: noteId, ids: [root, ...events].map((e) => e.id) });
      }
      continue;
    }
    const head = list.find((e) => e.kind === 'note' && e.id === noteId);
    if (head) {
      notes.push(foldNote(head, list));
      files.set(noteId, { note: noteId, ids: list.map((e) => e.id) });
    } else for (const reply of list.filter((e) => e.kind === 'reply')) notes.push(foldOrphan(reply, list));
  }
  return { notes: notes.sort(compare), files, forGood };
}

/** What the markers of notes deleted for good say about the event files of a book (section E). */
export interface ForGood {
  /** Every event id a marker names, with the notes whose markers name it. A marker itself is never named. */
  named: Map<string, Set<string>>;
  /** The notes deleted for good. */
  notes: Set<string>;
  /** The ids of events of those notes that no marker names, hold no words and are about nothing still shown. */
  leftovers: Set<string>;
  /** For each named id, the sums its markers give for its words (wordsSum); null for a marker that gives none. */
  sums: Map<string, Set<string | null>>;
  /**
   * The deleted notes that hold a restore of the note itself which no marker names: the note was
   * restored somewhere the deleting device had not seen. The sync engine keeps the words of such
   * a note as loose notes before its files go (fix round 1, I2).
   */
  restored: Set<string>;
}

/**
 * For the sync engine and the store: which event files the markers among `events` name, and which
 * unnamed ones are leftovers. An event with words that no marker names is in neither: it is never removed.
 */
export function deletedForGood(events: NoteEvent[]): ForGood {
  return fold(events).forGood;
}

/**
 * The event files the shown note `id` is made of, and the note they belong to (for a reply or an
 * edit shown on its own: the note that was deleted for good). Null when `id` is not a note that
 * can be deleted for good: not shown, or a reply whose note has not arrived.
 */
export function filesOfNote(events: NoteEvent[], id: string): { note: string; ids: string[] } | null {
  return fold(events).files.get(id) ?? null;
}

/**
 * Every note the events make, in order of when each was written (then id). A note deleted for
 * good (a marker, see the header) is not among them; words of it that its marker does not name are. Events whose note has
 * not arrived are held back, except replies, which are shown on their own (`missingNote`) until it
 * does. Two events with the same id (which the app never writes) are settled the same way on
 * every device, so the result never depends on the order of `events`, and repeating an event
 * changes nothing.
 */
export function foldNotes(events: NoteEvent[]): Note[] {
  return fold(events).notes;
}
