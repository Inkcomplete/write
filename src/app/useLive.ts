// A read of the on-device databases that follows their changes (Dexie's liveQuery): the screen
// shows the answer and reads again whenever a row it read is written, by this tab, a sync pass or
// another tab. Only reads; the querier must await Dexie calls only.
import { useEffect, useState } from 'react';
import { liveQuery } from 'dexie';

/** The query's newest answer; `undefined` until the first one. A failed read keeps what is shown. */
export function useLive<T>(query: () => Promise<T>, deps: readonly unknown[]): T | undefined {
  const [value, setValue] = useState<{ deps: readonly unknown[]; value: T } | undefined>(undefined);
  useEffect(() => {
    const sub = liveQuery(query).subscribe({
      next: (v) => setValue({ deps, value: v }),
      error: (e: unknown) => console.error(e),
    });
    return () => sub.unsubscribe();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  // An answer for other inputs (another scene) is not shown while the new one is read.
  return value && value.deps.length === deps.length && value.deps.every((d, i) => Object.is(d, deps[i])) ? value.value : undefined;
}
