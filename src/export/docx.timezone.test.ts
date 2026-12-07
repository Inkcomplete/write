import { afterAll, describe, expect, it } from 'vitest';
import { unzipSync } from 'fflate';
import { buildDocx } from './docx';

// zip stores a file's time as local calendar fields, and fflate refuses a local year before 1980.
// Node applies a change of process.env.TZ at once, so one run can try several time zones.
const ZONES = ['UTC', 'America/Los_Angeles', 'America/New_York', 'Europe/Stockholm', 'Pacific/Kiritimati', 'Pacific/Pago_Pago'];
const before = process.env.TZ;
afterAll(() => {
  if (before === undefined) delete process.env.TZ;
  else process.env.TZ = before;
});

const build = () => buildDocx([{ kind: 'para', first: true, runs: [{ text: 'The river dropped overnight.' }] }], { paper: 'a4', title: 'The Salt Road' });

describe('the Word export in every time zone', () => {
  it('builds the same file east and west of UTC', () => {
    const files = ZONES.map((zone) => {
      process.env.TZ = zone;
      expect(new Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(zone);
      const bytes = build();
      expect(Object.keys(unzipSync(bytes))).toContain('word/document.xml');
      return Array.from(bytes).join(',');
    });
    for (const f of files) expect(f).toBe(files[0]);
  });
});
