// What the editor's assistant plugins have to show in the assistant panel, per scene, and the
// actions the panel can ask of the editor that holds that scene. In memory only: an entry lives
// while its scene is open in an editor.
import { create } from 'zustand';
import type { NoteKind } from './notes';
import type { TextAnchor } from '../notes/types';

export type FixKind = 'spelling' | 'typo' | 'punctuation';

/** A fix in the open scene, as the panel lists it. */
export interface FixItem {
  id: string;
  /** The word (with any punctuation touching it) before and after the fix. */
  before: string;
  after: string;
  kind: FixKind;
  /** `applied`: in the text, Undo takes it out. `suggested` ("ask" mode): Accept puts it in. */
  status: 'applied' | 'suggested';
  /** The word is no longer the one this fix is about: Undo and Accept do nothing, and the row says so. */
  changed: boolean;
}

export interface SceneAssist {
  fixes: FixItem[];
  /** A plain note about fixes, such as a paragraph skipped for its length. */
  notice: string | null;
  /** A plain note about continuations, such as the scene being too long to send. */
  continueNotice?: string | null;
  /** A suggested next sentence is showing in the text (the editor shows Accept and Dismiss). */
  continueShown?: boolean;
}

/** What the continuation buttons do; registered by the editor holding the scene. */
export interface ContinueActions {
  accept(): void;
  dismiss(): void;
  /** Asks for a next sentence now, at the end of the scene (the panel's button). */
  suggest(): void;
}

/** What the panel's buttons do; registered by the editor holding the scene. */
export interface FixActions {
  /** Takes an applied fix out, or dismisses a suggestion. */
  undo(id: string): void;
  /** Puts a suggested fix into the text. */
  accept(id: string): void;
}

/** Said in the panel's row for a fix whose word has changed since (Undo then does nothing). */
export const CHANGED_TEXT = 'This text has changed since the fix.';

const EMPTY: SceneAssist = { fixes: [], notice: null };

/** A margin note on the open scene, as the panel lists it. */
export interface NoteItem {
  id: string;
  /** Its number in the margin and in the panel. */
  number: number;
  kind: NoteKind;
  /** The passage the note is about, as Claude quoted it. */
  quote: string;
  note: string;
  /** What the note's button would put in place of `find` (a piece of the quote). */
  suggestion?: { find: string; replace: string };
  /** The quote was found exactly once in the scene: it is marked in the text, and can be shown. */
  anchored: boolean;
  /** The passage is no longer exactly the quote: the button does nothing, and the row says so. */
  changed: boolean;
  /** Kept as one of the writer's notes ("Keep as a note") this session; absent until then. */
  kept?: boolean;
  /** A world note's rule: the card of Rule the World the scene breaks. */
  rule?: { cardId: string; title: string };
}

export interface SceneNotes {
  notes: NoteItem[];
  /** A plain note about notes, such as Claude declining to comment. */
  notice: string | null;
  /** A notes request for the scene is on its way. */
  running: boolean;
}

/** What the notes' buttons do; registered by the editor holding the scene. */
export interface NotesActions {
  /** Puts a note's suggestion into the text, if its passage is still exactly as quoted. */
  apply(id: string): void;
  dismiss(id: string): void;
  /** Moves the caret to the note's passage (the writer asked). */
  show(id: string): void;
  /** "Check this scene": asks for notes now. */
  checkNow(): void;
  /**
   * Where the note's passage is now, as an anchor in the plain text of the editor's document
   * (preflight F39); null when the passage is not marked in the text (its words are gone).
   */
  anchorOf(id: string): TextAnchor | null;
  /** The note was kept as one of the writer's notes: the panel says so instead of offering it again. */
  markKept(id: string): void;
}

const NO_NOTES: SceneNotes = { notes: [], notice: null, running: false };

interface State {
  /** Per book: the one sentence said when a request first left Settled cards out (Rule the World). */
  worldNotice: Record<string, string>;
  scenes: Record<string, SceneAssist>;
  /** Notes per scene, apart from the fixes (the fix plugin clears its own part when it starts). */
  notes: Record<string, SceneNotes>;
  /** The latest thing to say politely to screen readers; `n` grows with each one. */
  announcement: { text: string; n: number } | null;
}

const useStore = create<State>(() => ({ worldNotice: {}, scenes: {}, notes: {}, announcement: null }));
const actions = new Map<string, FixActions>();

function update(sceneId: string, change: Partial<SceneAssist>): void {
  useStore.setState((s) => ({ scenes: { ...s.scenes, [sceneId]: { ...(s.scenes[sceneId] ?? EMPTY), ...change } } }));
}

export function setSceneFixes(sceneId: string, fixes: FixItem[]): void {
  update(sceneId, { fixes });
}

export function setSceneNotice(sceneId: string, notice: string | null): void {
  update(sceneId, { notice });
}

export function setSceneContinueNotice(sceneId: string, continueNotice: string | null): void {
  update(sceneId, { continueNotice });
}

export function setSceneContinueShown(sceneId: string, continueShown: boolean): void {
  if ((useStore.getState().scenes[sceneId]?.continueShown ?? false) !== continueShown) update(sceneId, { continueShown });
}

const continueActions = new Map<string, ContinueActions>();

/** Registers the continuation actions for a scene; returns a function that removes them (only if still these). */
export function registerContinueActions(sceneId: string, a: ContinueActions): () => void {
  continueActions.set(sceneId, a);
  return () => {
    if (continueActions.get(sceneId) === a) continueActions.delete(sceneId);
  };
}

export function getContinueActions(sceneId: string): ContinueActions | null {
  return continueActions.get(sceneId) ?? null;
}

/** Takes back `text` if it is still the latest thing said (it no longer holds). */
export function withdrawAnnouncement(text: string): void {
  const now = useStore.getState().announcement;
  if (now?.text === text) useStore.setState({ announcement: { text: '', n: now.n + 1 } });
}

/** Forgets the scene's fixes and notice (its editor closed). */
export function clearScene(sceneId: string): void {
  useStore.setState((s) => {
    const { [sceneId]: _gone, ...rest } = s.scenes;
    return { scenes: rest };
  });
}

/** Says `text` once through the assistant's polite live region. */
export function announce(text: string): void {
  useStore.setState((s) => ({ announcement: { text, n: (s.announcement?.n ?? 0) + 1 } }));
}

export function getAnnouncement(): { text: string; n: number } | null {
  return useStore.getState().announcement;
}

export function useAnnouncement(): { text: string; n: number } | null {
  return useStore((s) => s.announcement);
}

export function getSceneAssist(sceneId: string): SceneAssist {
  return useStore.getState().scenes[sceneId] ?? EMPTY;
}

/** The scene's fixes and notice; re-renders when they change. */
export function useSceneAssist(sceneId: string | null): SceneAssist {
  return useStore((s) => (sceneId ? s.scenes[sceneId] : undefined) ?? EMPTY);
}

/** Registers the panel actions for a scene; returns a function that removes them (only if still these). */
export function registerFixActions(sceneId: string, a: FixActions): () => void {
  actions.set(sceneId, a);
  return () => {
    if (actions.get(sceneId) === a) actions.delete(sceneId);
  };
}

export function getFixActions(sceneId: string): FixActions | null {
  return actions.get(sceneId) ?? null;
}

export function setSceneNotes(sceneId: string, change: Partial<SceneNotes>): void {
  useStore.setState((s) => ({ notes: { ...s.notes, [sceneId]: { ...(s.notes[sceneId] ?? NO_NOTES), ...change } } }));
}

/** Forgets what the panel shows of the scene's notes (its editor closed; the notes plugin keeps them). */
export function clearSceneNotes(sceneId: string): void {
  useStore.setState((s) => {
    const { [sceneId]: _gone, ...rest } = s.notes;
    return { notes: rest };
  });
}

export function getSceneNotes(sceneId: string): SceneNotes {
  return useStore.getState().notes[sceneId] ?? NO_NOTES;
}

/** The scene's notes; re-renders when they change. */
export function useSceneNotes(sceneId: string | null): SceneNotes {
  return useStore((s) => (sceneId ? s.notes[sceneId] : undefined) ?? NO_NOTES);
}

const notesActions = new Map<string, NotesActions>();

/** Registers the notes actions for a scene; returns a function that removes them (only if still these). */
export function registerNotesActions(sceneId: string, a: NotesActions): () => void {
  notesActions.set(sceneId, a);
  return () => {
    if (notesActions.get(sceneId) === a) notesActions.delete(sceneId);
  };
}

export function getNotesActions(sceneId: string): NotesActions | null {
  return notesActions.get(sceneId) ?? null;
}

/**
 * Says, once per book in a session, that a request left Settled cards out (they did not fit):
 * shown in the assistant panel and announced politely. A later call for the same book does nothing.
 */
export function setWorldNotice(projectId: string, text: string): void {
  if (useStore.getState().worldNotice[projectId] !== undefined) return;
  useStore.setState((s) => ({ worldNotice: { ...s.worldNotice, [projectId]: text } }));
  announce(text);
}

/** The book's sentence about Settled cards left out, or null. */
export function useWorldNotice(projectId: string): string | null {
  return useStore((s) => s.worldNotice[projectId] ?? null);
}

export function resetAssistantStoreForTests(): void {
  useStore.setState({ worldNotice: {}, scenes: {}, notes: {}, announcement: null });
  actions.clear();
  continueActions.clear();
  notesActions.clear();
}
