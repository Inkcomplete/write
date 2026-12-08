// Marks the moment the editor puts Claude's text into the writer's (an accepted continuation, a
// fix, a note's suggestion): step 8, preflight F11. Such a change is an editor transaction saved
// like typing, so the save path has no other way to know that the stored text must be kept as a
// version first ("Before Claude's change"). The editor wraps the dispatch; the save path asks,
// while it schedules the save the dispatch causes, whether it is inside one. Nothing here knows
// the editor or the store, and nothing is sent anywhere.

let depth = 0;
const before = new Set<() => void>();

/** Calls `fn` just before each change of Claude's is applied (the save path writes what is unsaved first). Returns the way to stop. */
export function onBeforeClaudesChange(fn: () => void): () => void {
  before.add(fn);
  return () => void before.delete(fn);
}

/** Runs `apply`, the dispatch that puts Claude's text in; saves scheduled while it runs are Claude's change. */
export function asClaudesChange<T>(apply: () => T): T {
  for (const fn of before) {
    try {
      fn();
    } catch (e) {
      console.error(e);
    }
  }
  depth++;
  try {
    return apply();
  } finally {
    depth--;
  }
}

/** Whether a change of Claude's is being applied right now. */
export function isClaudesChange(): boolean {
  return depth > 0;
}
