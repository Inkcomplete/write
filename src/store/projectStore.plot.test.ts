// Plotris storylines: the board's records in the store. Each change is one transaction that writes
// only the records whose text changed; a change that cannot be made throws and writes nothing. A
// record is merged by rule: never a conflict, never kept in History, never deleted by sync. The
// old grid is carried over once, the same bytes on every device, and project.json is left alone.
import { describe, expect, it, vi } from 'vitest';
import { NotFoundError, ProjectStore } from './projectStore';
import { isPlotRecordPath, storylinePath } from '../project/paths';
import { buildPlot } from '../plot/model';
import { PlotError } from '../plot/ops';
import { carriedHappeningId } from '../plot/carryOver';

let n = 0;
async function fresh() {
  const store = new ProjectStore(`plot-${Date.now()}-${n++}`);
  await store.open();
  const m = await store.createProject('The Salt Road', 'novel');
  const id = m.id;
  const plot = async () => buildPlot(await store.plotFiles(id));
  const history = async () => JSON.stringify([await store.history.db.versions.toArray(), await store.history.db.texts.toArray()]);
  return { store, id, plot, history };
}

/** A book with a chapter of two scenes, two plot lines and two cell notes. */
async function oldGrid(store: ProjectStore, id: string) {
  const ch = await store.createFolder(id, null, 'The ford', 'chapter');
  const a = await store.createScene(id, ch, 'Dawn');
  const b = await store.createScene(id, ch, 'Dusk');
  const debt = await store.addPlotLine(id, 'Debt');
  const love = await store.addPlotLine(id, 'Romance');
  await store.setCell(id, b.id, debt.id, 'Father signs.\nIn red ink.');
  await store.setCell(id, a.id, debt.id, 'The debt is named.');
  return { a: a.id, b: b.id, debt: debt.id, love: love.id };
}

describe('the storyline board in the store', () => {
  it('a change writes its records dirty; the board reads back; nothing else of the book is written', async () => {
    const { store, id, plot } = await fresh();
    const manifest = (await store.db.files.get([id, 'project.json']))!.text;
    const c = await store.addPlotColumn(id, { name: 'Opening' });
    const s = await store.addStoryline(id, { name: 'Mira' });
    const h = await store.addHappening(id, { columnId: c, storylineId: s, title: 'Leaves home' });
    expect((await plot()).happenings.get(h)).toMatchObject({ title: 'Leaves home', columnId: c, home: s });
    const files = await store.plotFiles(id);
    expect(files).toHaveLength(3);
    for (const f of files) expect((await store.db.files.get([id, f.path]))?.dirty).toBe(true);
    expect((await store.db.files.get([id, 'project.json']))!.text).toBe(manifest);
    // An unchanged rename writes nothing.
    const rev = (await store.db.files.get([id, storylinePath(s)]))!.localRev;
    expect(await store.renameStoryline(id, s, 'Mira')).toBe(false);
    expect((await store.db.files.get([id, storylinePath(s)]))!.localRev).toBe(rev);
  });

  it('a change that cannot be made throws PlotError and writes nothing; an unknown book is NotFoundError', async () => {
    const { store, id } = await fresh();
    const c = await store.addPlotColumn(id, { name: 'Opening' });
    const s = await store.addStoryline(id, { name: 'Mira' });
    const before = JSON.stringify(await store.plotFiles(id));
    await expect(store.addHappening(id, { columnId: c, storylineId: s, title: '' })).rejects.toMatchObject({ problem: 'title-required' });
    await expect(store.addHappening(id, { columnId: c, storylineId: s, title: 'x'.repeat(201) })).rejects.toBeInstanceOf(PlotError);
    expect(JSON.stringify(await store.plotFiles(id))).toBe(before);
    await expect(store.addPlotColumn('nobook', { name: 'x' })).rejects.toBeInstanceOf(NotFoundError);
  });

  it('remove a happening, and Undo puts it back', async () => {
    const { store, id, plot } = await fresh();
    const c = await store.addPlotColumn(id, { name: 'Opening' });
    const s = await store.addStoryline(id, { name: 'Mira' });
    const h = await store.addHappening(id, { columnId: c, storylineId: s, title: 'Leaves home' });
    await store.removeHappening(id, h);
    expect((await plot()).happenings.has(h)).toBe(false);
    expect(await store.restoreHappening(id, h)).toBe(true);
    expect((await plot()).happenings.get(h)?.title).toBe('Leaves home');
  });

  it('the old grid is carried over once, the same bytes on two devices, project.json untouched', async () => {
    const one = await fresh();
    const g = await oldGrid(one.store, one.id);
    const manifest = (await one.store.db.files.get([one.id, 'project.json']))!.text;
    expect(await one.store.carryOverPlotGrid(one.id)).toBe(true);
    expect(await one.store.carryOverPlotGrid(one.id)).toBe(false);
    expect((await one.store.db.files.get([one.id, 'project.json']))!.text).toBe(manifest);
    const p = await one.plot();
    expect(p.storylines.map((s) => [s.id, s.name])).toEqual([[g.debt, 'Debt'], [g.love, 'Romance']]);
    expect(p.columns.map((c) => c.name)).toEqual(['The ford']);
    expect(p.happenings.get(carriedHappeningId(g.b, g.debt))).toMatchObject({ title: 'Father signs.', text: 'Father signs.\nIn red ink.', sceneId: g.b });

    // A second device holding the same book carries it over on its own: byte for byte the same files.
    const two = new ProjectStore(`plot-two-${Date.now()}-${n++}`);
    await two.open();
    for (const f of await one.store.listFiles(one.id)) if (!isPlotRecordPath(f.path)) await two.writeRawFile(one.id, f.path, f.text);
    await two.db.projects.put((await one.store.db.projects.get(one.id))!);
    expect(await two.carryOverPlotGrid(one.id)).toBe(true);
    expect(await two.plotFiles(one.id)).toEqual(await one.store.plotFiles(one.id));
  });

  it('no carry-over for a book with no plot lines, or one that has a board (even one it cannot read)', async () => {
    const { store, id } = await fresh();
    expect(await store.carryOverPlotGrid(id)).toBe(false);
    expect(await store.plotFiles(id)).toEqual([]);
    const g = await oldGrid(store, id);
    await store.writeRawFile(id, storylinePath('s0000000000x'), 'damaged');
    expect(await store.carryOverPlotGrid(id)).toBe(false);
    expect((await store.plotFiles(id)).map((f) => f.path)).toEqual([storylinePath('s0000000000x')]);
    void g;
  });

  it('a record is never a conflict, never kept in History, never deleted by sync; its snapshot is plot/ alone', async () => {
    const { store, id, history } = await fresh();
    const c = await store.addPlotColumn(id, { name: 'Opening' });
    await store.createScene(id, null, 'One');
    const [f] = await store.plotFiles(id);
    const row = (await store.db.files.get([id, f!.path]))!;
    await store.markPushed(id, f!.path, row.localRev, 'r1', row.text);
    const kept = await history();
    const spy = vi.spyOn(store.db.conflicts, 'put');
    await store.recordConflict(id, f!.path, 'other', 'r2');
    expect(spy).not.toHaveBeenCalled();
    expect(await store.applyPull(id, f!.path, row.text.replace('Opening', 'Start'), 'r2', row.localRev)).toBe(true);
    expect(await history()).toBe(kept);
    expect(await store.applyRemoteDelete(id, f!.path, row.localRev + 1)).toBe(false);
    expect((await store.plotSnapshot(id)).files.map((x) => x.path)).toEqual([f!.path]);
    const now = (await store.db.files.get([id, f!.path]))!;
    expect(await store.saveMergedPlot(id, f!.path, now.text, now.localRev - 1, { text: now.text, remoteRev: 'r3' })).toBe(false);
    expect(await store.saveMergedPlot(id, f!.path, now.text, now.localRev, { text: now.text, remoteRev: 'r3' })).toBe(true);
    expect((await store.db.files.get([id, f!.path]))).toMatchObject({ remoteRev: 'r3', dirty: false });
    await expect(store.saveMergedPlot(id, 'project.json', '', 0, { text: '', remoteRev: 'x' })).rejects.toThrow();
    void c;
  });
});
