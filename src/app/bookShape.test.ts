// The open book as the notes see it: with its storyline board once read, so a note on a plot line
// or a cell is named and placed on the board (src/notes/place.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { freshStore, addScene } from './testing';
import { useProject } from './useProject';
import { usePlot } from './usePlot';
import { bookShapeNow, trashedIds } from './bookShape';
import { describeTarget } from '../notes/place';
import type { ProjectStore } from '../store/projectStore';

vi.mock('../sync/syncScheduler', async (original) => ({ ...(await original<typeof import('../sync/syncScheduler')>()), requestSync: vi.fn() }));

let store: ProjectStore;
let pid: string;
beforeEach(async () => {
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
});
afterEach(() => vi.restoreAllMocks());

describe('bookShapeNow', () => {
  it('holds the board once read for the open book; a note on the old plot line is then named on the storyline', async () => {
    const sid = await addScene(store, pid, null, 'Dawn', 'Words.');
    const line = await store.addPlotLine(pid, 'Debt');
    await store.setCell(pid, sid, line.id, 'Owes the ferryman.');
    await useProject.getState().load(pid);
    expect(bookShapeNow().plot?.exists).toBe(false);
    expect(describeTarget({ kind: 'plotline', id: line.id }, bookShapeNow())).toBe('On the storyline “Debt”');
    await usePlot.getState().carryOver();
    expect(describeTarget({ kind: 'plotline', id: line.id }, bookShapeNow())).toBe('On the storyline “Debt”');
    expect(describeTarget({ kind: 'cell', scene: sid, line: line.id }, bookShapeNow())).toBe('On the happening “Owes the ferryman.”');
    usePlot.setState({ projectId: 'another' });
    expect(bookShapeNow().plot).toBeNull();
  });

  it('trashedIds', () => {
    expect([...trashedIds(['trash/a.md', 'manuscript/b.md'])]).toEqual(['a']);
  });
});
