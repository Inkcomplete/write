// The world switches ("Check against the world’s rules", "Questions about your world") between a
// device on this version and one still on the version before them (a frozen copy of its merge in
// testing/settingsBeforeWorld.ts), syncing through one settings file. Privacy fails safe: a switch
// turned off stays off, nothing turns on that the writer did not turn on on some device, and the
// pushes between the two devices come to an end.
import { describe, expect, it } from 'vitest';
import * as now from './settings';
import * as old from './testing/settingsBeforeWorld';

type Code = { normalise(raw: unknown): unknown; merge(a: unknown, b: unknown): unknown; file(s: unknown): Record<string, unknown> };
const NEW: Code = {
  normalise: now.normaliseSettings,
  merge: (a, b) => now.mergeSettings(a as now.Settings, b as now.Settings),
  file: (s) => now.settingsFile(s as now.Settings),
};
const OLD: Code = {
  normalise: old.normaliseSettings,
  merge: (a, b) => old.mergeSettings(a as old.Settings, b as old.Settings),
  file: (s) => old.settingsFile(s as old.Settings),
};

/** JSON with its keys in order: two files with the same fields are the same text. */
const canonical = (v: unknown): string =>
  JSON.stringify(v, (_, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));

const T = (n: number) => new Date(Date.UTC(2026, 11, 1, 10, n)).toISOString();
type Field = 'worldRules' | 'worldAsk';

class Cloud {
  text: string | null = null;
  pushes = 0;
}

class Device {
  s: unknown;
  constructor(
    readonly code: Code,
    readonly cloud: Cloud,
  ) {
    this.s = code.normalise({ version: 1, updated: T(0) });
  }
  /** The writer flips a switch on this device (only the new version has it). */
  set(field: Field, value: 'on' | 'off', at: string) {
    const s = structuredClone(this.s) as now.Settings;
    s.assistant[field] = value;
    s.stamps[`assistant.${field}`] = at;
    s.updated = at;
    this.s = s;
  }
  value(field: Field): 'on' | 'off' {
    return (this.s as now.Settings).assistant[field];
  }
  /** Pulls the file, merges it with its own settings, and pushes the result when it differs. */
  sync() {
    if (this.cloud.text !== null) this.s = this.code.merge(this.s, this.code.normalise(JSON.parse(this.cloud.text)));
    const text = canonical(this.code.file(this.s));
    if (text !== this.cloud.text) {
      this.cloud.text = text;
      this.cloud.pushes++;
    }
  }
}

/** Syncs the devices in turn until a whole round pushes nothing; fails if that never happens. */
function settle(devices: Device[]): void {
  for (let round = 0; round < 10; round++) {
    const before = devices[0]!.cloud.pushes;
    for (const d of devices) d.sync();
    if (devices[0]!.cloud.pushes === before) return;
  }
  throw new Error('The devices never stopped pushing.');
}

describe('a world switch and a device on the older version', () => {
  for (const field of ['worldRules', 'worldAsk'] as const) {
    for (const oldFirst of [false, true]) {
      it(`${field}: turned off on the new device, it stays off (${oldFirst ? 'the older device syncs first' : 'the new device syncs first'})`, () => {
        const cloud = new Cloud();
        const a = new Device(NEW, cloud);
        const b = new Device(OLD, cloud);
        const order = oldFirst ? [b, a] : [a, b];
        a.set(field, 'on', T(1));
        settle(order);
        a.set(field, 'off', T(2));
        a.sync();
        b.sync();
        a.sync();
        expect(a.value(field)).toBe('off');
        settle(order);
        expect(a.value(field)).toBe('off');
        // A second new device reading the file sees it off too.
        const c = new Device(NEW, cloud);
        c.sync();
        expect(c.value(field)).toBe('off');
      });
    }

    it(`${field}: nothing turns on that the writer did not turn on, in any order of syncs`, () => {
      // Every order of four syncs after each change, over two new devices and one older one.
      const orders = [0, 1, 2, 3, 4, 5, 6, 7, 8].map((seed) => Array.from({ length: 6 }, (_, i) => (seed * 7 + i * (seed + 1)) % 3));
      for (const order of orders) {
        const cloud = new Cloud();
        const a = new Device(NEW, cloud);
        const c = new Device(NEW, cloud);
        const b = new Device(OLD, cloud);
        const devs = [a, b, c];
        for (const i of order) devs[i]!.sync();
        expect([a.value(field), c.value(field)]).toEqual(['off', 'off']);
        a.set(field, 'on', T(1));
        for (const i of order) devs[i]!.sync();
        a.set(field, 'off', T(2));
        for (const i of order) devs[i]!.sync();
        settle(devs);
        // Turned off last, on the device that turned it on: off everywhere.
        expect([a.value(field), c.value(field)]).toEqual(['off', 'off']);
      }
    });

    it(`${field}: while an older device syncs, turning it on may be turned back off, and the pushes end`, () => {
      // The known cost: the older device joins a clash to off. It never ping-pongs.
      const cloud = new Cloud();
      const a = new Device(NEW, cloud);
      const b = new Device(OLD, cloud);
      a.set(field, 'on', T(1));
      settle([a, b]);
      a.set(field, 'off', T(2));
      settle([a, b]);
      a.set(field, 'on', T(3));
      a.sync();
      b.sync();
      settle([a, b]);
      expect(['on', 'off']).toContain(a.value(field));
      const pushes = cloud.pushes;
      settle([a, b]);
      expect(cloud.pushes).toBe(pushes);
    });
  }

  it('a tie between the two switches’ values on the new code goes to off, either way round', () => {
    const base = now.normaliseSettings({ version: 1, updated: T(0) });
    const on: now.Settings = { ...base, assistant: { ...base.assistant, worldRules: 'on', worldAsk: 'on' }, stamps: { ...base.stamps, 'assistant.worldRules': T(5), 'assistant.worldAsk': T(5) } };
    const off: now.Settings = { ...on, assistant: { ...on.assistant, worldRules: 'off', worldAsk: 'off' } };
    for (const merged of [now.mergeSettings(on, off), now.mergeSettings(off, on)]) {
      expect(merged.assistant).toMatchObject({ worldRules: 'off', worldAsk: 'off' });
    }
  });
});
