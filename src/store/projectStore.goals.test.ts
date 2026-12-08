// Step 10, T2 (preflight F13): a book's goals, each change one read-modify-write of project.json.
import { describe, expect, it } from 'vitest';
import { ProjectStore } from './projectStore';
import { goalsOf } from '../goals/goals';
import { parseManifest } from '../project/manifest';

let n = 0;
async function fresh(kind: 'novel' | 'screenplay' = 'novel') {
  const name = `goals-${Date.now()}-${n++}`;
  const store = new ProjectStore(name);
  await store.open();
  const m = await store.createProject('The Salt Road', kind);
  const file = async () => (await store.db.files.get([m.id, 'project.json']))!;
  const goals = async () => goalsOf(await store.loadManifest(m.id));
  return { store, id: m.id, file, goals, name };
}

const TODAY = '2026-12-08';

describe('setGoals', () => {
  it('a book that never set a goal has no key; removing goals it does not have, or changing nothing, writes nothing', async () => {
    for (const kind of ['novel', 'screenplay'] as const) {
      const { store, id, file } = await fresh(kind);
      const before = await file();
      expect(before.text).not.toContain('goals');
      expect(await store.setGoals(id, {}, TODAY)).toBe(false);
      expect(await store.setGoals(id, { target: null, deadline: null, daily: null }, TODAY)).toBe(false);
      expect(await store.setGoals(id, { dailySince: TODAY }, TODAY)).toBe(false);
      expect(await file()).toEqual(before);
    }
  });

  it('writes the goal under `goals`, at the end of the file, and leaves the rest byte for byte; the format stays', async () => {
    const { store, id, file } = await fresh();
    const before = (await file()).text;
    expect(await store.setGoals(id, { target: 80000 }, TODAY)).toBe(true);
    const after = (await file()).text;
    expect(after).toBe(before.replace(/\n}\n$/, ',\n  "goals": {\n    "target": 80000\n  }\n}\n'));
    expect(parseManifest(after).formatVersion).toBe(1);
  });

  it('is an ordinary edit: dirty with a new revision; the same value again writes nothing', async () => {
    const { store, id, file } = await fresh();
    const { localRev } = await file();
    await store.setGoals(id, { target: 80000, deadline: '2027-03-01' }, TODAY);
    expect(await file()).toMatchObject({ dirty: true, localRev: localRev + 1 });
    expect(await store.setGoals(id, { target: 80000 }, TODAY)).toBe(false);
    expect(await store.setGoals(id, { deadline: '2027-03-01', daily: null }, TODAY)).toBe(false);
    expect((await file()).localRev).toBe(localRev + 1);
  });

  it('a key not named is left alone, null removes one, and the last one takes `goals` with it', async () => {
    const { store, id, file, goals } = await fresh();
    const before = (await file()).text;
    await store.setGoals(id, { target: 80000, deadline: '2027-03-01' }, TODAY);
    await store.setGoals(id, { target: 90000 }, TODAY);
    expect(await goals()).toEqual({ target: 90000, deadline: '2027-03-01' });
    await store.setGoals(id, { deadline: null }, TODAY);
    expect(await goals()).toEqual({ target: 90000 });
    expect(await store.setGoals(id, { target: null }, TODAY)).toBe(true);
    expect((await file()).text).toBe(before);
  });

  it('dailySince is the day the daily goal was set or changed; it goes with the daily goal', async () => {
    const { store, id, goals } = await fresh();
    await store.setGoals(id, { daily: 500 }, '2026-12-08');
    expect(await goals()).toEqual({ daily: 500, dailySince: '2026-12-08' });
    // Another goal changed on a later day: the daily goal's day stays.
    await store.setGoals(id, { target: 80000, daily: 500 }, '2026-12-20');
    expect(await goals()).toEqual({ daily: 500, dailySince: '2026-12-08', target: 80000 });
    await store.setGoals(id, { daily: 600 }, '2026-12-21');
    expect(await goals()).toEqual({ daily: 600, dailySince: '2026-12-21', target: 80000 });
    // A day given with a changed daily goal does not beat the day of the change.
    await store.setGoals(id, { daily: 700, dailySince: '2026-01-01' }, '2026-12-22');
    expect((await goals()).dailySince).toBe('2026-12-22');
    await store.setGoals(id, { daily: null }, '2026-12-23');
    expect(await goals()).toEqual({ target: 80000 });
  });

  it('the debt is cleared by giving the day alone; with no daily goal there is no day to give', async () => {
    const { store, id, goals } = await fresh();
    await store.setGoals(id, { daily: 500 }, '2026-12-08');
    expect(await store.setGoals(id, { dailySince: '2026-12-30' }, '2026-12-30')).toBe(true);
    expect(await goals()).toEqual({ daily: 500, dailySince: '2026-12-30' });
    await store.setGoals(id, { daily: null }, '2026-12-31');
    expect(await store.setGoals(id, { dailySince: '2027-01-01' }, '2027-01-01')).toBe(false);
    expect(Object.hasOwn(await store.loadManifest(id), 'goals')).toBe(false);
  });

  it('refuses a value out of range or of the wrong type, writing nothing', async () => {
    const { store, id, file } = await fresh();
    const before = await file();
    const bad = [{ target: 0 }, { target: 1.5 }, { target: 10_000_001 }, { daily: 100_001 }, { daily: -5 }, { deadline: '2026-02-30' }, { dailySince: 'soon' }, { target: '80000' }];
    for (const change of bad) await expect(store.setGoals(id, change as never, TODAY)).rejects.toBeInstanceOf(RangeError);
    await expect(store.setGoals(id, { daily: 500 }, 'today')).rejects.toBeInstanceOf(RangeError);
    expect(await file()).toEqual(before);
  });

  it('keeps keys of `goals` it does not know, and a hand-written value it cannot read until that goal is set', async () => {
    const { store, id, goals } = await fresh();
    const m = await store.loadManifest(id);
    await store.saveManifest(id, { ...m, goals: { perChapter: { ch1: 3000 }, target: 'lots' } });
    await store.setGoals(id, { daily: 500 }, TODAY);
    expect((await store.loadManifest(id)).goals).toEqual({ perChapter: { ch1: 3000 }, target: 'lots', daily: 500, dailySince: TODAY });
    await store.setGoals(id, { target: 80000, daily: null }, TODAY);
    expect((await store.loadManifest(id)).goals).toEqual({ perChapter: { ch1: 3000 }, target: 80000 });
    // Removing the last goal this version knows leaves the key another version wrote.
    await store.setGoals(id, { target: null }, TODAY);
    expect((await store.loadManifest(id)).goals).toEqual({ perChapter: { ch1: 3000 } });
    expect(await goals()).toEqual({});
  });

  it('a `goals` that is not an object is replaced when a goal is set, and left when one is only removed', async () => {
    const { store, id } = await fresh();
    const m = await store.loadManifest(id);
    await store.saveManifest(id, { ...m, goals: 5 });
    expect(await store.setGoals(id, { target: null }, TODAY)).toBe(false);
    expect((await store.loadManifest(id)).goals).toBe(5);
    expect(await store.setGoals(id, { target: 80000 }, TODAY)).toBe(true);
    expect((await store.loadManifest(id)).goals).toEqual({ target: 80000 });
  });

  it('two store instances on one database, each setting a different goal: both land', async () => {
    const { store, id, goals, name } = await fresh();
    const other = new ProjectStore(name);
    await other.open();
    await Promise.all([store.setGoals(id, { target: 80000 }, TODAY), other.setGoals(id, { daily: 500 }, TODAY), store.setGoals(id, { deadline: '2027-03-01' }, TODAY)]);
    expect(await goals()).toEqual({ target: 80000, daily: 500, dailySince: TODAY, deadline: '2027-03-01' });
  });

  it('a screenplay takes goals the same way, in words; its format stays 2', async () => {
    const { store, id, file, goals } = await fresh('screenplay');
    expect(await store.setGoals(id, { target: 20000, daily: 300 }, TODAY)).toBe(true);
    expect(await goals()).toEqual({ target: 20000, daily: 300, dailySince: TODAY });
    expect(parseManifest((await file()).text).formatVersion).toBe(2);
  });

  it('with no day given, the day is this device’s today', async () => {
    const { store, id, goals } = await fresh();
    await store.setGoals(id, { daily: 500 });
    expect((await goals()).dailySince).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});
