// A happening's title or text that did not save is kept, with the reason, and dropped once it saves.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dropEdit, keepEdit, keptEditFor, resetKeptEdits, saveEdit, useKeptEdits } from './keptEdits';
import { usePlot } from './usePlot';
import type { Plot, PlotHappening } from '../plot/model';

const happening = (title: string, text = ''): PlotHappening =>
  ({ id: 'h1', title, text, columnId: 'c1', home: 's1', storylines: ['s1'], rank: 1, sceneId: null }) as PlotHappening;

function board(h: PlotHappening, commit: (id: string, change: { title?: string; text?: string }) => Promise<boolean>, failure: string | null = null) {
  usePlot.setState({
    projectId: 'p1',
    plot: { ...usePlot.getState().plot, exists: true, happenings: new Map([[h.id, h]]) } as Plot,
    failure: failure as never,
    commitHappening: commit as never,
  });
}

beforeEach(() => resetKeptEdits());
afterEach(() => {
  resetKeptEdits();
  vi.restoreAllMocks();
});

describe('kept edits', () => {
  it('keeps each field apart and drops one field at a time', () => {
    keepEdit({ projectId: 'p1', id: 'h1', title: 'Leaves', problem: 'failed', label: 'Leaves home' });
    keepEdit({ projectId: 'p1', id: 'h1', text: 'At night.', problem: 'failed', label: 'Leaves home' });
    expect(keptEditFor(useKeptEdits.getState().edits, 'p1', 'h1')).toMatchObject({ title: 'Leaves', text: 'At night.' });
    dropEdit({ projectId: 'p1', id: 'h1' }, 'title');
    expect(keptEditFor(useKeptEdits.getState().edits, 'p1', 'h1')).toMatchObject({ text: 'At night.' });
    expect(keptEditFor(useKeptEdits.getState().edits, 'p1', 'h1')!.title).toBeUndefined();
    dropEdit({ projectId: 'p1', id: 'h1' }, 'text');
    expect(useKeptEdits.getState().edits).toEqual([]);
  });

  it('are kept in sessionStorage, so a reload shows them again', () => {
    keepEdit({ projectId: 'p1', id: 'h1', text: 'At night.', problem: 'text-too-long', label: 'Leaves home' });
    expect(JSON.parse(sessionStorage.getItem('inkcomplete:plot-kept-happenings')!)).toEqual([
      { projectId: 'p1', id: 'h1', text: 'At night.', problem: 'text-too-long', label: 'Leaves home' },
    ]);
  });
});

describe('saveEdit', () => {
  it('a save that fails keeps the words with the reason; a later save that works drops them', async () => {
    const commit = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    board(happening('Leaves home'), commit, 'title-too-long');
    expect(await saveEdit('p1', 'h1', 'title', 'Leaves home at last', 'Leaves home')).toBe(false);
    expect(keptEditFor(useKeptEdits.getState().edits, 'p1', 'h1')).toMatchObject({ title: 'Leaves home at last', problem: 'title-too-long' });
    usePlot.setState({ failure: null });
    expect(await saveEdit('p1', 'h1', 'title', 'Leaves at dawn', 'Leaves home')).toBe(true);
    expect(useKeptEdits.getState().edits).toEqual([]);
  });

  it('a save that throws keeps the words', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    board(happening('Leaves home'), vi.fn().mockRejectedValue(new Error('disk')));
    expect(await saveEdit('p1', 'h1', 'text', 'At night.', 'Leaves home')).toBe(false);
    expect(keptEditFor(useKeptEdits.getState().edits, 'p1', 'h1')).toMatchObject({ text: 'At night.', problem: 'failed' });
  });

  it('a value the board already holds is saved, without a write', async () => {
    const commit = vi.fn();
    board(happening('Leaves home', 'At night.'), commit);
    expect(await saveEdit('p1', 'h1', 'text', 'At night.', 'Leaves home')).toBe(true);
    expect(commit).not.toHaveBeenCalled();
  });

  it('for a book that is no longer open, keeps the words and writes nothing', async () => {
    const commit = vi.fn();
    board(happening('Leaves home'), commit);
    expect(await saveEdit('p2', 'h1', 'text', 'At night.', 'Leaves home')).toBe(false);
    expect(commit).not.toHaveBeenCalled();
    expect(keptEditFor(useKeptEdits.getState().edits, 'p2', 'h1')).toMatchObject({ text: 'At night.', problem: 'failed' });
  });

  it('saves of one happening run one after another', async () => {
    const order: string[] = [];
    let release!: () => void;
    const first = new Promise<void>((r) => (release = r));
    const commit = vi.fn(async (_id: string, change: { title?: string; text?: string }) => {
      order.push(`start ${change.title ?? change.text}`);
      if (change.title === 'One') await first;
      order.push(`end ${change.title ?? change.text}`);
      return true;
    });
    board(happening('Leaves home'), commit);
    const a = saveEdit('p1', 'h1', 'title', 'One', 'Leaves home');
    const b = saveEdit('p1', 'h1', 'text', 'Two', 'Leaves home');
    await Promise.resolve();
    release();
    await Promise.all([a, b]);
    expect(order).toEqual(['start One', 'end One', 'start Two', 'end Two']);
  });
});
