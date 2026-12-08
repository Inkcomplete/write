// The Wordict database (step 10, preflight F3): device-only, beside the main database, made with
// all its tables at version 1; the device id lives in its `local` table.
import { describe, expect, it } from 'vitest';
import { WordictDb, clearBook, type PromiseRow } from './wordictDb';
import { deviceId } from './device';
import { ProjectStore } from '../store/projectStore';
import { STATS_PATH_RE } from './stats';

let n = 0;
const name = () => `wordict-test-${Date.now()}-${n++}`;

const promiseRow = (projectId: string, id: string): PromiseRow => ({
  id,
  projectId,
  day: '2026-12-08',
  madeAt: '2026-12-08T10:00:00.000Z',
  minutes: 30,
  words: null,
  typedMs: 0,
  wordsDone: 0,
  owedMs: 0,
  overtimeMs: 0,
  state: 'open',
  endedAt: null,
  excuse: null,
  standing: false,
});

describe('the Wordict database', () => {
  it('is <main name>-wordict at version 1 with the tables local, promises and time', async () => {
    const store = new ProjectStore(name());
    await store.wordict.open();
    expect(store.wordict.name).toBe(`${store.db.name}-wordict`);
    expect(store.wordict.verno).toBe(1);
    expect(store.wordict.tables.map((t) => t.name).sort()).toEqual(['local', 'promises', 'time']);
  });

  it('clearBook removes one book’s promises, times and standing promise, and nothing else', async () => {
    const db = new WordictDb(name());
    await db.local.bulkPut([
      { key: 'deviceId', value: 'abcdefabcdef' },
      { key: 'standing:aaaaaaaaaaaa', value: { minutes: 10 } },
      { key: 'standing:bbbbbbbbbbbb', value: { minutes: 20 } },
    ]);
    await db.promises.bulkPut([promiseRow('aaaaaaaaaaaa', 'p1'), promiseRow('bbbbbbbbbbbb', 'p2')]);
    await db.time.bulkPut([
      { projectId: 'aaaaaaaaaaaa', day: '2026-12-08', book: 1, notes: 2, sideworld: 0, planning: 0, game: 0 },
      { projectId: 'bbbbbbbbbbbb', day: '2026-12-08', book: 3, notes: 0, sideworld: 0, planning: 0, game: 0 },
    ]);
    await clearBook(db, 'aaaaaaaaaaaa');
    expect((await db.local.toArray()).map((r) => r.key).sort()).toEqual(['deviceId', 'standing:bbbbbbbbbbbb']);
    expect((await db.promises.toArray()).map((r) => r.id)).toEqual(['p2']);
    expect((await db.time.toArray()).map((r) => r.projectId)).toEqual(['bbbbbbbbbbbb']);
  });
});

describe('deviceId', () => {
  it('is made once per database, has the record’s grammar, and is the same for a new store on that database', async () => {
    const dbName = name();
    const a = new ProjectStore(dbName);
    const [first, again] = await Promise.all([deviceId(a), deviceId(a)]);
    expect(first).toBe(again);
    expect(STATS_PATH_RE.test(`stats/${first}.json`)).toBe(true);
    expect(await deviceId(new ProjectStore(dbName))).toBe(first);
  });

  it('two database names are two devices', async () => {
    expect(await deviceId(new ProjectStore(name()))).not.toBe(await deviceId(new ProjectStore(name())));
  });

  it('two stores on one new database agree on a single id', async () => {
    const dbName = name();
    const [a, b] = await Promise.all([deviceId(new ProjectStore(dbName)), deviceId(new ProjectStore(dbName))]);
    expect(a).toBe(b);
  });

  it('replaces a stored value that is not an id of the right shape', async () => {
    const store = new ProjectStore(name());
    await store.wordict.local.put({ key: 'deviceId', value: 'Not An Id' });
    const id = await deviceId(store);
    expect(id).toMatch(/^[a-z0-9]{12}$/);
    expect((await store.wordict.local.get('deviceId'))?.value).toBe(id);
  });
});
