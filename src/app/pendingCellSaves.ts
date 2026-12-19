// Storyline board saves of a happening's title or text that are still running (src/app/keptEdits.ts).
// flushPendingSave waits for them (for a bounded time), so the book lock is not let go, and an export
// or trash does not start, while one is being written.
interface Running {
  /** Called if the save is still not done when a flush gives up waiting: the words go to the kept store. */
  onStuck(): void;
}
const running = new Map<Promise<unknown>, Running>();

export const CELL_SAVE_WAIT_MS = 5_000;

export function trackCellSave<T>(save: Promise<T>, onStuck: () => void): Promise<T> {
  running.set(save, { onStuck });
  const done = () => void running.delete(save);
  save.then(done, done);
  return save;
}

/** Resolves when the running saves are done, or after CELL_SAVE_WAIT_MS: then the stuck ones are kept and let go. */
export async function cellSavesSettled(): Promise<void> {
  if (!running.size) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<'stuck'>((r) => {
    timer = setTimeout(() => r('stuck'), CELL_SAVE_WAIT_MS);
  });
  const outcome = await Promise.race([Promise.allSettled([...running.keys()]).then(() => 'done' as const), timedOut]);
  clearTimeout(timer);
  if (outcome === 'stuck') {
    for (const [save, r] of [...running]) {
      r.onStuck();
      running.delete(save);
    }
  }
}
