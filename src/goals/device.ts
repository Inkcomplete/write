import { isAppId, newId } from '../project/ids';
import type { ProjectStore } from '../store/projectStore';

// This device's id (step 10, preflight F3): the name of its word record, stats/<id>.json. One per
// database, kept in the Wordict database's `local` table; a store on another database name is
// another device (as the sync tests need). Clearing the browser's data makes a new id; the old
// record stays in the book and still counts (section I).

const DEVICE_KEY = 'deviceId';
const known = new WeakMap<ProjectStore, Promise<string>>();

/** Reads this device's id, or makes it the first time. Two callers at once get the same id. */
export function deviceId(store: ProjectStore): Promise<string> {
  let id = known.get(store);
  if (!id) {
    id = readOrMake(store);
    known.set(store, id);
    // A failure (the database out of reach) is not remembered: the next call tries again.
    id.catch(() => known.delete(store));
  }
  return id;
}

async function readOrMake(store: ProjectStore): Promise<string> {
  const db = store.wordict;
  return db.transaction('rw', db.local, async () => {
    const row = await db.local.get(DEVICE_KEY);
    if (typeof row?.value === 'string' && isAppId(row.value)) return row.value;
    const id = newId();
    await db.local.put({ key: DEVICE_KEY, value: id });
    return id;
  });
}
