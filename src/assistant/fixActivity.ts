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

export function subscribeFixSettled(projectId: string, sceneId: string, listener: Listener): () => void {
  const key = keyOf(projectId, sceneId);
  let set = listeners.get(key);
  if (!set) listeners.set(key, (set = new Set()));
  set.add(listener);
  return () => set.delete(listener);
}
