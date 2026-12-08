import type { PictureExt } from './paths';

export type ProjectKind = 'novel' | 'screenplay';
export type FolderLevel = 'act' | 'part' | 'chapter' | 'section';
/** A scene is part of the book ('text'); a note page is in the binder but not in the book. */
export type PageKind = 'text' | 'note';
export type SceneStatus = 'to-write' | 'outline' | 'first-draft' | 'revised' | 'final';

export type BinderNode =
  | {
      id: string;
      type: 'folder';
      title: string;
      level?: FolderLevel;
      children: BinderNode[];
      /** Label ids, in the order applied. Omitted when none. An id not in the book's labels is kept and not shown. */
      labels?: string[];
      /** The writer's own complete mark (separate from scene status). Omitted when not complete. */
      done?: boolean;
      /** A short note per label id (for example "sent to Anna 3 March"). Omitted when none. */
      labelNotes?: Record<string, string>;
    }
  | { id: string; type: 'scene' };

export type LabelColour = 'teal' | 'amber' | 'red' | 'blue' | 'violet' | 'grey';
export const LABEL_COLOURS: readonly LabelColour[] = ['teal', 'amber', 'red', 'blue', 'violet', 'grey'];

/** A label the writer puts on scenes and chapters, alongside (never instead of) a scene's status. */
export interface Label {
  id: string;
  title: string;
  /** One of LABEL_COLOURS; a colour from a newer version is kept in the file and shown as grey. */
  colour: LabelColour;
}

export interface PlotLine {
  id: string;
  title: string;
}

export interface Manifest {
  /** 1 for a novel; 2 for a screenplay (an older version of the app refuses it rather than lose its .fountain scenes). */
  formatVersion: 1 | 2;
  id: string;
  title: string;
  kind: ProjectKind;
  /**
   * A screenplay's author, printed on the PDF title page. Absent (and not written) when empty, and never
   * in a novel. Read it with authorOf: a hand-edited file may hold something other than text here.
   */
  author?: unknown;
  binder: BinderNode[];
  plotLines: PlotLine[];
  /** Plot grid notes, keyed `cellKey(sceneId, plotLineId)`; never empty or whitespace-only. */
  cells: Record<string, string>;
  /** A `BeatTemplate` id, or an id from a newer version, which this version treats as none. */
  beatTemplate: string | null;
  /** Scene id → beat id. Optional: absent until a beat is first set; read it with `beatsOf`. */
  beats?: Record<string, string>;
  /** The book's labels. Optional: absent until a label is first changed; read it with `labelsOf`. */
  labels?: Label[];
  /**
   * The book's pictures (step 7, preflight F17): written at the first picture, never removed after
   * (an empty list means the book had pictures). Read it with `picturesOf`: a hand-edited file may
   * hold something else here, which is ignored and left in the file.
   */
  pictures?: unknown;
  /** The cover's picture id; absent when there is none. Read it with `coverOf`. */
  cover?: unknown;
  /**
   * A novel's details (step 9, preflight F14): subtitle, author, language and the rest, each written
   * only when filled in; absent in a book that never filled one in, and never in a screenplay. Read
   * it with `detailsOf` (src/project/details.ts): a hand-edited file may hold something else here.
   */
  details?: unknown;
  /**
   * The book's goals (step 10, preflight F13): target, deadline, daily goal and the day the daily
   * goal counts from, each written only when set; absent in a book that never set one. Read it with
   * `goalsOf` (src/goals/goals.ts): a hand-edited file may hold something else here.
   */
  goals?: unknown;
}

/** A picture of the book, as its list in project.json has it. `width`, `height` and `bytes` are as they were when added. */
export interface Picture {
  id: string;
  ext: PictureExt;
  /** The picture's own description (preflight F18); a use in a scene has its own. */
  description: string;
  width: number;
  height: number;
  bytes: number;
}

export interface SceneMeta {
  id: string;
  title: string;
  synopsis: string;
  status: SceneStatus;
  pov: string;
  place: string;
  wordTarget: number | null;
  updated: string;
  /** Short facts the scene establishes (names, looks, places), shown on the card and sent to the assistant. */
  facts: string[];
  /** The facts the writer added or edited; the assistant never replaces these. */
  factsEdited: string[];
  /** Label ids. Absent (and not written) when none; read with `sceneLabels`. */
  labels?: string[];
  /** The writer's own complete mark, separate from status. Absent (and not written) when not complete. */
  done?: boolean;
  /** 'note' for a note page. Absent (and not written) for a scene; read with `scenePage`. */
  page?: PageKind;
  /** Unknown front-matter keys, preserved on round trip. */
  extra?: Record<string, unknown>;
}

export const SCENE_STATUSES: readonly SceneStatus[] = ['to-write', 'outline', 'first-draft', 'revised', 'final'];

export type BibleType = 'character' | 'place' | 'note' | 'research';
export const BIBLE_TYPES: readonly BibleType[] = ['character', 'place', 'note', 'research'];

export interface BibleMeta {
  id: string;
  title: string;
  type: BibleType;
  /** Other names the entry goes by; used to spot it in a scene. */
  aliases: string[];
  updated: string;
  /** Unknown front-matter keys, preserved on round trip. */
  extra?: Record<string, unknown>;
}
