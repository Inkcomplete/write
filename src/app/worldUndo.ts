// Undo and redo on Rule the World (Task 6; spec "Moving around"): what was done in this visit to
// the view (moves, resizes, new and deleted cards and areas, state changes; lines and merges from
// Tasks 7 and 8). Each step knows how to undo and redo itself through the store. Typing in a card
// is the editor's own undo, never this one. One stack per mounted WorldView, gone when it unmounts.
import { useEffect, useState } from 'react';

export interface UndoStep {
  /** False when it could not be applied at all; 'partly' when only some of it could. */
  undo(): Promise<boolean | void | 'partly'>;
  redo(): Promise<boolean | void | 'partly'>;
}

/**
 * What an undo or redo did: true, false (nothing to do), 'failed' (the step could not be applied;
 * it is dropped), or 'partly' (some of it could not be applied: what could was, and the step moves on).
 */
export type UndoResult = boolean | 'failed' | 'partly';

export interface UndoStack {
  push(step: UndoStep): void;
  /** A change on its way (it pushes its step when done): undo and redo wait for it first. */
  after(pending: Promise<unknown>): void;
  /** Undoes the latest step (with `only`, only while that step is the latest); false when there is none. Calls run one after another, never at once. */
  undo(only?: UndoStep): Promise<UndoResult>;
  redo(): Promise<UndoResult>;
  /** The latest step, or null. */
  latest(): UndoStep | null;
  clear(): void;
}

export function createUndoStack(limit = 100): UndoStack {
  let done: UndoStep[] = [];
  let undone: UndoStep[] = [];
  // Each undo or redo waits for the one before it, so a quick Ctrl+Z Ctrl+Z undoes two steps in order.
  let queue: Promise<unknown> = Promise.resolve();
  const run = (from: () => UndoStep[], to: () => UndoStep[], half: 'undo' | 'redo', only?: UndoStep): Promise<UndoResult> => {
    const next = queue.then(async (): Promise<UndoResult> => {
      const list = from();
      if (only && list[list.length - 1] !== only) return false;
      const step = list.pop();
      if (!step) return false;
      let got: boolean | void | 'partly' = true;
      try {
        got = await step[half]();
      } catch (e) {
        console.error(e);
        got = false;
      }
      if (got === false) return 'failed';
      to().push(step);
      return got === 'partly' ? 'partly' : true;
    });
    queue = next;
    return next;
  };
  return {
    push(step) {
      done.push(step);
      if (done.length > limit) done = done.slice(done.length - limit);
      undone = [];
    },
    after(pending) {
      queue = queue.then(() => pending).catch(() => undefined);
    },
    undo: (only) => run(() => done, () => undone, 'undo', only),
    latest: () => done[done.length - 1] ?? null,
    redo: () => run(() => undone, () => done, 'redo'),
    clear() {
      done = [];
      undone = [];
    },
  };
}

/** The undo stack of the WorldView that calls it: made when it mounts, cleared when it unmounts. */
export function useWorldUndo(): UndoStack {
  const [stack] = useState(() => createUndoStack());
  useEffect(() => () => stack.clear(), [stack]);
  return stack;
}
