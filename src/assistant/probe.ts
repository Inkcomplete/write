// While Claude is busy or at its usage limit, the editor of a scene sends one probe request at a
// time, whatever kind (a fix or notes), and waits longer after each busy answer: the Retry-After
// the API gave, but never less than the backoff (30 s, doubling to 10 minutes) and never under
// 1 s. A success, or the status going back to ok, resets the wait. Shared by the assistant plugins
// of one editor; in memory only, and gone once no plugin of the scene holds it.
import { TIMINGS } from './defaults';

export class Probe {
  /** The current wait between probes; null while Claude is not busy. */
  backoffMs: number | null = null;
  /** When the next probe may go. */
  probeAt = 0;
  /** Requests out for this scene, of every kind. */
  out = 0;
  private readonly listeners = new Set<() => void>();

  reset(): void {
    this.backoffMs = null;
    this.probeAt = 0;
  }

  /** A request went out; give its result `token` to failed(). */
  started(): number | null {
    this.out++;
    return this.backoffMs;
  }

  /** A request settled, however it ended: the others may look whether they can go now. */
  settled(): void {
    this.out = Math.max(0, this.out - 1);
    for (const l of [...this.listeners]) l();
  }

  /**
   * A request sent with `token` (from started()) found Claude busy or at its limit. Requests
   * already out when Claude first said so do not make the wait grow.
   */
  busy(token: number | null, retryAfterMs: number | undefined): void {
    if (this.backoffMs !== token) return;
    this.backoffMs = this.backoffMs === null ? TIMINGS.fixRetryMs : Math.min(this.backoffMs * 2, TIMINGS.fixRetryMaxMs);
    // Retry-After is a floor: never sooner than the backoff, and never under 1 s.
    this.probeAt = Date.now() + Math.max(retryAfterMs ?? 0, this.backoffMs, 1_000);
  }

  /** Calls `listener` whenever a request of the scene settles. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}

const probes = new Map<string, { probe: Probe; holders: number }>();

/** The scene's shared probe; call the returned release when the plugin goes. */
export function holdProbe(projectId: string, sceneId: string): { probe: Probe; release(): void } {
  const key = `${projectId}/${sceneId}`;
  let entry = probes.get(key);
  if (!entry) probes.set(key, (entry = { probe: new Probe(), holders: 0 }));
  entry.holders++;
  const held = entry;
  let released = false;
  return {
    probe: held.probe,
    release: () => {
      if (released) return;
      released = true;
      held.holders--;
      if (held.holders === 0 && probes.get(key) === held) probes.delete(key);
    },
  };
}
