export type ProjectKind = 'novel' | 'screenplay';
export type FolderLevel = 'act' | 'part' | 'chapter';
export type SceneStatus = 'to-write' | 'outline' | 'first-draft' | 'revised' | 'final';

export type BinderNode =
  | { id: string; type: 'folder'; title: string; level?: FolderLevel; children: BinderNode[] }
  | { id: string; type: 'scene' };

export interface PlotLine {
  id: string;
  title: string;
}

export interface Manifest {
  formatVersion: 1;
  id: string;
  title: string;
  kind: ProjectKind;
  binder: BinderNode[];
  plotLines: PlotLine[];
  cells: Record<string, string>;
  beatTemplate: string | null;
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
