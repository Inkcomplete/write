// Undo and redo on Rule the World (Task 6; spec "Moving around"): what was done in this visit to
// the view (moves, resizes, new and deleted cards and areas, state changes; lines and merges from
// Tasks 7 and 8). Each step knows how to undo and redo itself through the store. Typing in a card
// is the editor's own undo, never this one. One stack per mounted WorldView, gone when it unmounts.
import { useEffect, useState } from 'react';

export interface UndoStep {
  undo(): Promise<void>;
  redo(): Promise<void>;
}

export interface UndoStack {
  push(step: UndoStep): void;
  /** A change on its way (it pushes its step when done): undo and redo wait for it first. */
  after(pending: Promise<unknown>): void;
  /** Undoes the latest step; false when there is none. Calls run one after another, never at once. */
  undo(): Promise<boolean>;
  redo(): Promise<boolean>;
  clear(): void;
}

export function createUndoStack(limit = 100): UndoStack {
  let done: UndoStep[] = [];
  let undone: UndoStep[] = [];
  // Each undo or redo waits for the one before it, so a quick Ctrl+Z Ctrl+Z undoes two steps in order.
  let queue: Promise<unknown> = Promise.resolve();
  const run = (from: () => UndoStep[], to: () => UndoStep[], half: 'undo' | 'redo'): Promise<boolean> => {
    const next = queue.then(async () => {
      const step = from().pop();
      if (!step) return false;
      try {
        await step[half]();
      } catch (e) {
        console.error(e);
      }
      to().push(step);
      return true;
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
    undo: () => run(() => done, () => undone, 'undo'),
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
