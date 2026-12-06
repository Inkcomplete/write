// Plot grid note saves that are still running. flushPendingSave waits for them, so the book lock is
// not let go, and an export or trash does not start, while a note is being written.
const running = new Set<Promise<unknown>>();

export function trackCellSave<T>(save: Promise<T>): Promise<T> {
  running.add(save);
  const done = () => void running.delete(save);
  save.then(done, done);
  return save;
}

export async function cellSavesSettled(): Promise<void> {
  while (running.size) await Promise.allSettled([...running]);
}
