// Time in the game is added to today's promise (addOwedTime, src/goals/plotris.ts). This clock
// counts while the game runs (not paused, not over, the page visible) and hands each counted ms
// over once: `take` gives what is counted and starts again from nothing.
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

  /** Stops counting at `now`; a clock set back counts nothing for that stretch. */
  stop(now: number): void {
    if (this.since === null) return;
    this.counted += Math.max(0, now - this.since);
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
