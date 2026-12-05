// One book is editable in one tab at a time: a tab holds the book's Web Lock
// while the book is open. Without Web Locks (old browsers, jsdom) every book is
// granted, as before.

/** The part of navigator.locks used here; tests inject a fake with setBookLocks. */
export interface BookLocks {
  request<T>(name: string, options: { ifAvailable: true }, callback: (lock: object | null) => T | Promise<T>): Promise<T>;
}

let override: BookLocks | null | undefined;

/** Test-only: a fake lock manager, null for "no Web Locks", undefined for the browser's own. */
export function setBookLocks(locks: BookLocks | null | undefined): void {
  override = locks;
}

function locks(): BookLocks | null {
  if (override !== undefined) return override;
  return typeof navigator !== 'undefined' && navigator.locks ? (navigator.locks as unknown as BookLocks) : null;
}

export const bookLockName = (projectId: string) => `inkcomplete:book:${projectId}`;

export interface BookHold {
  /** True once the book is held by this tab; false if another tab holds it. */
  granted: Promise<boolean>;
  /** Lets go of this hold; the lock is released when the last hold in this tab lets go. */
  release(): void;
}

interface Held {
  refs: number;
  granted: Promise<boolean>;
  unlock(): void;
  done: boolean;
}

/** Holds in this tab, shared per book so a re-run effect does not fight itself for the lock. */
const held = new Map<string, Held>();

export function holdBook(projectId: string): BookHold {
  let entry = held.get(projectId);
  if (!entry) {
    const e: Held = { refs: 0, granted: Promise.resolve(true), unlock: () => {}, done: false };
    const lm = locks();
    if (lm) {
      e.granted = new Promise<boolean>((resolve) => {
        lm.request(bookLockName(projectId), { ifAvailable: true }, (lock) => {
          if (!lock || e.done) return resolve(false);
          resolve(true);
          return new Promise<void>((unlock) => (e.unlock = unlock));
        }).catch((err: unknown) => {
          console.error(err);
          resolve(true); // the lock itself failed: behave as without Web Locks
        });
      });
      void e.granted.then((ok) => {
        if (!ok && held.get(projectId) === e) held.delete(projectId);
      });
    }
    held.set(projectId, e);
    entry = e;
  }
  const e = entry;
  e.refs++;
  let released = false;
  return {
    granted: e.granted,
    release() {
      if (released) return;
      released = true;
      if (--e.refs > 0) return;
      e.done = true;
      if (held.get(projectId) === e) held.delete(projectId);
      e.unlock();
    },
  };
}

/** Runs `fn` while holding the book's lock. Resolves false, without running it, if another tab holds the book. */
export async function whileBookFree(projectId: string, fn: () => Promise<void>): Promise<boolean> {
  const lm = locks();
  if (!lm) {
    await fn();
    return true;
  }
  return lm.request(bookLockName(projectId), { ifAvailable: true }, async (lock) => {
    if (!lock) return false;
    await fn();
    return true;
  });
}
