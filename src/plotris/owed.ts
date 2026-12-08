// Time in the game is added to today's promise (addOwedTime, src/goals/plotris.ts). This clock
// counts while the game runs (not paused, not over, the page visible) and hands each counted ms
// over once: `take` gives what is counted and starts again from nothing.
//
// It counts in beats, each at most 2 s: the game calls `beat` on every input it applies, each time
// the fall timer is started again, and on each row the timer drops, so a running game beats at least
// every 800 ms. A machine put to sleep with the game running, and no hidden-page event, would
// otherwise hand the whole sleep over as played time on waking.

/** The most one beat (or a stop) can add. */
export const OWED_BEAT_CAP_MS = 2000;

export class OwedClock {
  private since: number | null = null;
  private counted = 0;

  get running(): boolean {
    return this.since !== null;
  }

  /** Starts counting at `now` (nothing if already counting). */
  run(now: number): void {
    if (this.since === null) this.since = now;
  }

  /** Adds the time since the last beat, at most 2 s; a clock set back adds nothing. Counting goes on. */
  beat(now: number): void {
    if (this.since === null) return;
    this.counted += Math.min(OWED_BEAT_CAP_MS, Math.max(0, now - this.since));
    this.since = now;
  }

  /** Stops counting at `now` (the last stretch, too, at most 2 s). */
  stop(now: number): void {
    if (this.since === null) return;
    this.beat(now);
    this.since = null;
  }

  /** What is counted up to `now`, handed over: it is never given again. Counting goes on if it was running. */
  take(now: number): number {
    const wasRunning = this.running;
    this.stop(now);
    const ms = this.counted;
    this.counted = 0;
    if (wasRunning) this.run(now);
    return ms;
  }
}
