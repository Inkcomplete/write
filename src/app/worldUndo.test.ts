// The board's undo stack (Task 6): steps undone and redone in order, a new step dropping what could
// be redone, a limit of 100 steps, and nothing to undo or redo said as false.
import { describe, expect, it } from 'vitest';
import { createUndoStack, type UndoStep } from './worldUndo';

const step = (log: string[], name: string): UndoStep => ({
  undo: async () => void log.push(`undo ${name}`),
  redo: async () => void log.push(`redo ${name}`),
});

describe('the undo stack', () => {
  it('undo then redo runs the step’s two halves in order', async () => {
    const log: string[] = [];
    const stack = createUndoStack();
    stack.push(step(log, 'a'));
    stack.push(step(log, 'b'));
    expect(await stack.undo()).toBe(true);
    expect(await stack.undo()).toBe(true);
    expect(await stack.redo()).toBe(true);
    expect(await stack.redo()).toBe(true);
    expect(log).toEqual(['undo b', 'undo a', 'redo a', 'redo b']);
    expect(await stack.redo()).toBe(false);
  });

  it('a new step after an undo drops what could be redone', async () => {
    const log: string[] = [];
    const stack = createUndoStack();
    stack.push(step(log, 'a'));
    await stack.undo();
    stack.push(step(log, 'b'));
    expect(await stack.redo()).toBe(false);
    expect(await stack.undo()).toBe(true);
    expect(log).toEqual(['undo a', 'undo b']);
  });

  it('the 101st step drops the first', async () => {
    const log: string[] = [];
    const stack = createUndoStack();
    for (let i = 1; i <= 101; i++) stack.push(step(log, String(i)));
    let n = 0;
    while (await stack.undo()) n++;
    expect(n).toBe(100);
    expect(log.at(-1)).toBe('undo 2');
  });

  it('undo with nothing to undo resolves false', async () => {
    const stack = createUndoStack();
    expect(await stack.undo()).toBe(false);
    expect(await stack.redo()).toBe(false);
    stack.push(step([], 'a'));
    stack.clear();
    expect(await stack.undo()).toBe(false);
  });

  it('a step still running is not run twice: undo waits for it', async () => {
    const log: string[] = [];
    let release = () => {};
    const stack = createUndoStack();
    stack.push({ undo: () => new Promise<void>((r) => (release = () => (log.push('undo slow'), r()))), redo: async () => void log.push('redo slow') });
    stack.push(step(log, 'b'));
    const first = stack.undo();
    const second = stack.undo();
    await first;
    release();
    expect(await second).toBe(true);
    expect(log).toEqual(['undo b', 'undo slow']);
  });

  it('undo waits for a change on its way and undoes that one', async () => {
    const log: string[] = [];
    const stack = createUndoStack();
    stack.push(step(log, 'a'));
    let finish = () => {};
    stack.after(new Promise<void>((r) => (finish = () => (stack.push(step(log, 'b')), r()))));
    const undone = stack.undo();
    finish();
    expect(await undone).toBe(true);
    expect(log).toEqual(['undo b']);
    // A change that fails does not stop the stack.
    stack.after(Promise.reject(new Error('no')));
    expect(await stack.undo()).toBe(true);
    expect(log).toEqual(['undo b', 'undo a']);
  });

  it('a step that can no longer apply is said to have failed and leaves the stack', async () => {
    const stack = createUndoStack();
    stack.push({ undo: async () => false, redo: async () => true });
    expect(await stack.undo()).toBe('failed');
    expect(await stack.redo()).toBe(false);
  });

  it('undo(step) undoes only that step, and only while it is the latest', async () => {
    const log: string[] = [];
    const stack = createUndoStack();
    stack.push(step(log, 'a'));
    const a = stack.latest()!;
    stack.push(step(log, 'b'));
    expect(await stack.undo(a)).toBe(false);
    expect(log).toEqual([]);
    expect(await stack.undo()).toBe(true);
    expect(await stack.undo(a)).toBe(true);
    expect(log).toEqual(['undo b', 'undo a']);
  });
});
