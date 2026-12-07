import { afterAll, describe, expect, it } from 'vitest';
import { unzipSync } from 'fflate';
import { buildDocx } from './docx';
import { buildMarkdownZip } from './markdown';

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

describe('pictures in every time zone (step 7)', () => {
  const JPG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
  const path = 'images/abcdefghijkl.jpg';
  const builds = {
    word: () =>
      buildDocx([{ kind: 'picture', id: 'abcdefghijkl', ext: 'jpg', description: 'A heron', caption: 'At dawn', scene: 's' }], {
        paper: 'a4',
        title: 'The Salt Road',
        pictures: new Map([[path, { bytes: JPG, width: 10, height: 10 }]]),
        cover: { path, bytes: JPG, width: 10, height: 10, description: 'A heron' },
      }),
    markdown: () => buildMarkdownZip('![A heron](images/abcdefghijkl.jpg)\n', [{ path, bytes: JPG }]),
  };
  for (const [name, build] of Object.entries(builds)) {
    it(`the ${name} export with pictures is the same file east and west of UTC`, () => {
      const files = ZONES.map((zone) => {
        process.env.TZ = zone;
        const bytes = build();
        expect([...unzipSync(bytes)[path.replace('images/', name === 'word' ? 'word/media/' : 'images/')]!]).toEqual([...JPG]);
        return Array.from(bytes).join(',');
      });
      for (const f of files) expect(f).toBe(files[0]);
    });
  }
});
