// The open book's storyline board (Plotris storylines): load, act (a failure surfaced), the carry-over.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setStore } from './store';
import { resetPlot, usePlot } from './usePlot';
import { ProjectStore } from '../store/projectStore';
import { requestSync } from '../sync/syncScheduler';

vi.mock('../sync/syncScheduler', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../sync/syncScheduler')>()),
  requestSync: vi.fn(),
}));

let n = 0;
let store: ProjectStore;
let pid: string;

beforeEach(async () => {
  store = new ProjectStore(`plot-test-${Date.now()}-${n++}`);
  await store.open();
  setStore(store);
  resetPlot();
  vi.mocked(requestSync).mockClear();
  pid = (await store.createProject('P', 'novel')).id;
});

afterEach(() => vi.restoreAllMocks());

const p = () => usePlot.getState();

describe('usePlot', () => {
  it('load builds the board; a failed read keeps what is shown', async () => {
    const c = await store.addPlotColumn(pid, { name: 'Opening' });
    await p().load(pid);
    expect(p()).toMatchObject({ projectId: pid, loaded: 'ready' });
    expect(p().plot.columns.map((x) => x.id)).toEqual([c]);
    vi.spyOn(store, 'plotFiles').mockRejectedValueOnce(new Error('disk'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await p().load(pid);
    expect(p().plot.columns.map((x) => x.id)).toEqual([c]);
  });

  it('act runs one change, reads the board again and asks for a sync', async () => {
    await p().load(pid);
    const c = await p().act((s, id) => s.addPlotColumn(id, { name: 'Opening' }));
    expect(c).toMatch(/^[a-z0-9]{12}$/);
    expect(p().plot.columns.map((x) => x.name)).toEqual(['Opening']);
    expect(requestSync).toHaveBeenCalledWith('edit');
    expect(p().failure).toBeNull();
  });

  it('a change that cannot be made resolves null, says why in `failure`, and asks for no sync', async () => {
    await p().load(pid);
    const c = (await p().act((s, id) => s.addPlotColumn(id, { name: 'Opening' })))!;
    const s = (await p().act((st, id) => st.addStoryline(id, { name: 'Mira' })))!;
    vi.mocked(requestSync).mockClear();
    expect(await p().act((st, id) => st.addHappening(id, { columnId: c, storylineId: s, title: '' }))).toBeNull();
    expect(p().failure).toBe('title-required');
    expect(requestSync).not.toHaveBeenCalled();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(store, 'addHappening').mockRejectedValueOnce(new Error('disk full'));
    expect(await p().act((st, id) => st.addHappening(id, { columnId: c, storylineId: s, title: 'x' }))).toBeNull();
    expect(p().failure).toBe('failed');
    expect(await p().act((st, id) => st.addHappening(id, { columnId: c, storylineId: s, title: 'x' }))).not.toBeNull();
    expect(p().failure).toBeNull();
  });

  it('commitHappening saves a title or text once, when the writer is done with it; unchanged is held already: no write, no sync', async () => {
    await p().load(pid);
    const c = (await p().act((s, id) => s.addPlotColumn(id, { name: 'Opening' })))!;
    const s = (await p().act((st, id) => st.addStoryline(id, { name: 'Mira' })))!;
    const h = (await p().act((st, id) => st.addHappening(id, { columnId: c, storylineId: s, title: 'Leaves', text: 'At dawn.' })))!;
    vi.mocked(requestSync).mockClear();
    const edit = vi.spyOn(store, 'editHappening');
    expect(await p().commitHappening(h, { title: 'Leaves', text: 'At dawn.' })).toBe(true);
    expect(edit).not.toHaveBeenCalled();
    expect(requestSync).not.toHaveBeenCalled();
    expect(await p().commitHappening(h, { text: 'At dawn, alone.' })).toBe(true);
    expect(p().plot.happenings.get(h)?.text).toBe('At dawn, alone.');
    expect(requestSync).toHaveBeenCalledTimes(1);
    expect(await p().commitHappening(h, { title: '' })).toBe(false);
    expect(p().failure).toBe('title-required');
  });

  it('commitHappening: a title or text that only differs by the white space the board drops is held already, so it is a success with no write', async () => {
    await p().load(pid);
    const c = (await p().act((s, id) => s.addPlotColumn(id, { name: 'Opening' })))!;
    const s = (await p().act((st, id) => st.addStoryline(id, { name: 'Mira' })))!;
    const h = (await p().act((st, id) => st.addHappening(id, { columnId: c, storylineId: s, title: 'Leaves', text: 'At dawn.' })))!;
    const edit = vi.spyOn(store, 'editHappening');
    expect(await p().commitHappening(h, { text: 'At dawn.\n' })).toBe(true);
    expect(await p().commitHappening(h, { text: 'At dawn. ' })).toBe(true);
    expect(await p().commitHappening(h, { title: ' Leaves ' })).toBe(true);
    expect(edit).not.toHaveBeenCalled();
    // A real change with trailing white space is saved trimmed.
    expect(await p().commitHappening(h, { text: 'At dusk.\n\n' })).toBe(true);
    expect(p().plot.happenings.get(h)?.text).toBe('At dusk.');
    expect(p().failure).toBeNull();
  });

  it('carryOver: once, for a book with plot lines and no board; asks for a sync when it wrote', async () => {
    await store.addPlotLine(pid, 'Debt');
    await p().load(pid);
    expect(p().plot.exists).toBe(false);
    expect(await p().carryOver()).toBe(true);
    expect(p().plot.storylines.map((x) => x.name)).toEqual(['Debt']);
    expect(requestSync).toHaveBeenCalledTimes(1);
    expect(await p().carryOver()).toBe(false);
    expect(requestSync).toHaveBeenCalledTimes(1);
  });
});
