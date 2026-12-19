// The shapes of a note event (plan D1–D3). A note is a set of write-once files under notes/,
// one per event: the note itself, each reply, each edit, resolve, reopen, trash, restore,
// attach and colour. Nothing here reads or writes files; see noteFile.ts for the format.

/** Where a note sits in a scene's or entry's text (plan D3, step 11 D2). */
export interface TextAnchor {
  /** The exact words as the writer sees them, without Markdown marks. */
  quote: string;
  /** Up to 32 characters before the quote, cut at a paragraph edge. */
  prefix: string;
  /** Up to 32 characters after the quote, cut at a paragraph edge. */
  suffix: string;
  /** The quote's offset in the plain text. */
  start: number;
}

/** What a note is on. A loose note has no target (`null`). */
export type NoteTarget =
  | { kind: 'scene'; id: string; anchor?: TextAnchor }
  | { kind: 'folder'; id: string }
  | { kind: 'entry'; id: string; anchor?: TextAnchor }
  | { kind: 'cell'; scene: string; line: string }
  /**
   * A plot line of the old grid, which is a storyline of the board (same id); with `happening`, a
   * happening of the board (src/plot/notes.ts). An older build does not read `happening` and shows
   * the note on the plot line.
   */
  | { kind: 'plotline'; id: string; happening?: string };

export type PostitColour = 'yellow' | 'green' | 'blue' | 'pink';
export const POSTIT_COLOURS: readonly PostitColour[] = ['yellow', 'green', 'blue', 'pink'];

export type NoteEventKind = 'note' | 'reply' | 'edit' | 'resolve' | 'reopen' | 'trash' | 'restore' | 'attach' | 'colour';
export const NOTE_EVENT_KINDS: readonly NoteEventKind[] = ['note', 'reply', 'edit', 'resolve', 'reopen', 'trash', 'restore', 'attach', 'colour'];

export interface NoteEvent {
  id: string;
  kind: NoteEventKind;
  /** The note's id (equal to `id` for kind 'note'). */
  note: string;
  /** edit/trash/restore of a reply: the reply's id; absent = the note itself. */
  about?: string;
  /** edit: the wordings it replaces (D2). */
  base?: string[];
  /** Required on 'note' and 'attach'; null = loose. */
  target?: NoteTarget | null;
  /** 'note' and 'attach': the target's name then (D3); '' for loose. */
  on?: string;
  /** 'note' (optional) and 'colour' (required). */
  colour?: PostitColour;
  author?: string;
  source: 'writer' | 'claude';
  /** ISO time. */
  at: string;
  /** 'note', 'reply', 'edit'; '' for the rest. */
  text: string;
  /** Unknown front-matter keys, preserved. */
  extra?: Record<string, unknown>;
}
