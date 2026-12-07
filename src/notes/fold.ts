// A note as the writer sees it, folded from its write-once events (plan D2). Pure: every device
// that holds the same event files computes the same notes, whatever order the files arrived in.
// For each field the newest event wins, ordered by `at` (as a time) and then by `id`.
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

/** Message `m` with its edits and trash events from `list` (its note's events, in order). */
function foldMessage(m: NoteEvent, list: NoteEvent[], isNote: boolean): { message: Message; trashedAt?: string; events: NoteEvent[] } {
  const about = (e: NoteEvent) => (isNote ? e.about === undefined || e.about === m.id : e.about === m.id);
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
 * Every note the events make, in order of when each was written (then id). Events whose note has
 * not arrived are held back, except replies, which are shown on their own (`missingNote`) until it
 * does. Two events with the same id (which the app never writes) are settled the same way on
 * every device, so the result never depends on the order of `events`, and repeating an event
 * changes nothing.
 */
export function foldNotes(events: NoteEvent[]): Note[] {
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
  for (const [noteId, list] of byNote) {
    const head = list.find((e) => e.kind === 'note' && e.id === noteId);
    if (head) notes.push(foldNote(head, list));
    else for (const reply of list.filter((e) => e.kind === 'reply')) notes.push(foldOrphan(reply, list));
  }
  return notes.sort(compare);
}
