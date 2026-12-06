// Fix requests in flight, per open scene, so Continue can wait for them: a fix landing changes the
// text, which would throw away a continuation asked for meanwhile. In memory only.

type Listener = (settled: { lastParagraph: boolean }) => void;

const inFlight = new Map<string, number>();
const listeners = new Map<string, Set<Listener>>();

const keyOf = (projectId: string, sceneId: string) => `${projectId}/${sceneId}`;

/** A fix request about the scene went out. */
export function fixStarted(projectId: string, sceneId: string): void {
  const key = keyOf(projectId, sceneId);
  inFlight.set(key, (inFlight.get(key) ?? 0) + 1);
}

/** A fix request about the scene settled (applied, discarded, failed or cancelled). */
export function fixSettled(projectId: string, sceneId: string, lastParagraph: boolean): void {
  const key = keyOf(projectId, sceneId);
  const n = (inFlight.get(key) ?? 1) - 1;
  if (n > 0) inFlight.set(key, n);
  else inFlight.delete(key);
  for (const l of [...(listeners.get(key) ?? [])]) l({ lastParagraph });
}

export function fixInFlight(projectId: string, sceneId: string): boolean {
  return inFlight.has(keyOf(projectId, sceneId));
}

/** Scenes with a fix check waiting for its turn (not yet sent). */
const due = new Set<string>();

/** Whether the scene has a fix check waiting to be sent; the fix plugin keeps this up to date. */
export function setFixesDue(projectId: string, sceneId: string, waiting: boolean): void {
  if (waiting) due.add(keyOf(projectId, sceneId));
  else due.delete(keyOf(projectId, sceneId));
}

/** While Claude is busy, a fix check waiting for the one probe goes before a continuation. */
export function fixesDue(projectId: string, sceneId: string): boolean {
  return due.has(keyOf(projectId, sceneId));
}

export function subscribeFixSettled(projectId: string, sceneId: string, listener: Listener): () => void {
  const key = keyOf(projectId, sceneId);
  let set = listeners.get(key);
  if (!set) listeners.set(key, (set = new Set()));
  set.add(listener);
  return () => set.delete(listener);
}

// Continuation requests in flight, per open scene, so notes can wait for them in the same way.

const continuing = new Map<string, number>();
const continueListeners = new Map<string, Set<() => void>>();

/** A continuation request about the scene went out. */
export function continueStarted(projectId: string, sceneId: string): void {
  const key = keyOf(projectId, sceneId);
  continuing.set(key, (continuing.get(key) ?? 0) + 1);
}

/** A continuation request about the scene settled (answered, failed or cancelled). */
export function continueSettled(projectId: string, sceneId: string): void {
  const key = keyOf(projectId, sceneId);
  const n = (continuing.get(key) ?? 1) - 1;
  if (n > 0) continuing.set(key, n);
  else continuing.delete(key);
  for (const l of [...(continueListeners.get(key) ?? [])]) l();
}

export function continueInFlight(projectId: string, sceneId: string): boolean {
  return continuing.has(keyOf(projectId, sceneId));
}

export function subscribeContinueSettled(projectId: string, sceneId: string, listener: () => void): () => void {
  const key = keyOf(projectId, sceneId);
  let set = continueListeners.get(key);
  if (!set) continueListeners.set(key, (set = new Set()));
  set.add(listener);
  return () => set.delete(listener);
}
