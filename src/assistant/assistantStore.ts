// What the editor's assistant plugins have to show in the assistant panel, per scene, and the
// actions the panel can ask of the editor that holds that scene. In memory only: an entry lives
// while its scene is open in an editor.
import { create } from 'zustand';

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

interface State {
  scenes: Record<string, SceneAssist>;
  /** The latest thing to say politely to screen readers; `n` grows with each one. */
  announcement: { text: string; n: number } | null;
}

const useStore = create<State>(() => ({ scenes: {}, announcement: null }));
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

export function resetAssistantStoreForTests(): void {
  useStore.setState({ scenes: {}, announcement: null });
  actions.clear();
}
