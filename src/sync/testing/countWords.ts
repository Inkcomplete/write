// For tests only: a device counting words into its own record, stats/<device id>.json, as the app
// does after a save (step 10: read this device's file, add the edit with recordDelta, write it as a
// local edit). A record that cannot be read is left alone, and nothing is counted.
import type { ProjectStore } from '../../store/projectStore';
import { emptyStats, parseStats, recordDelta, serializeStats, statsPath, type StatsFile } from '../../goals/stats';
import type { Day } from '../../goals/days';

/** Adds `delta` words (negative: taken out) on `day` to `device`'s record in the book. Resolves whether it counted. */
export async function countWords(store: ProjectStore, projectId: string, device: string, day: Day, delta: number): Promise<boolean> {
  const path = statsPath(device);
  const row = await store.db.files.get([projectId, path]);
  let file: StatsFile;
  try {
    file = row ? parseStats(row.text) : emptyStats(device);
  } catch {
    return false;
  }
  await store.writeRawFile(projectId, path, serializeStats(recordDelta(file, day, delta)));
  return true;
}

/** A device's record as the store holds it, or null when it has none or cannot read it. */
export async function recordOf(store: ProjectStore, projectId: string, device: string): Promise<StatsFile | null> {
  const row = await store.db.files.get([projectId, statsPath(device)]);
  try {
    return row ? parseStats(row.text) : null;
  } catch {
    return null;
  }
}
