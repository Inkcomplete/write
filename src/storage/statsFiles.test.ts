// Step 10, T2 (preflight F10): the word records, stats/<device id>.json, in the storages that make
// folders of their own. The contract suite (providerContract.ts) covers writing, listing and the
// revision rules for every provider; here: what Google Drive is told the file is, that the stats
// folder is made once, and that a provider with the folder list of the build before this step
// neither lists nor touches the folder.
import { describe, expect, it } from 'vitest';
import { GDriveProvider } from './gdriveProvider';
import { OneDriveProvider } from './onedriveProvider';
import { fakeDrive } from './testing/fakeDrive';
import { fakeGraph } from './testing/fakeGraph';

const A = 'stats/k3j4h5g6f7d8.json';
const B = 'stats/zz9yy8xx7ww6.json';
/** SYNCED_FOLDERS before step 10. */
const OLD_FOLDERS = ['manuscript', 'bible', 'trash', 'notes', 'images'] as const;
const FOLDER_MIME = 'application/vnd.google-apps.folder';

describe('Google Drive and a word record', () => {
  it('is uploaded and updated as JSON in UTF-8, into one stats folder made once and found again by another device', async () => {
    const drive = fakeDrive();
    const make = async () => {
      const p = new GDriveProvider(drive.auth(), drive.fetch, { sleep: async () => {} });
      await p.connect();
      return p;
    };
    const a = await make();
    const ref = await a.createProject('Book');
    const first = await a.write(ref, A, '{"days":{}}', null);
    const created = drive.requests.filter((r) => r.url.includes('/upload/')).at(-1)!;
    expect(created.contentType).toContain('multipart/related');
    expect([...drive.files.values()].find((f) => f.name === 'k3j4h5g6f7d8.json')!.mimeType).toBe('application/json');
    await a.write(ref, A, '{"days":{"2026-12-08":{"added":1,"removed":0}}}', first.revision);
    const update = drive.requests.filter((r) => r.method === 'PATCH' && r.url.includes('/upload/')).at(-1)!;
    expect(update.contentType).toBe('application/json; charset=UTF-8');
    const b = await make();
    await b.write(ref, B, '{"days":{}}', null);
    await a.write(ref, 'stats/000000000000.json', '{}', null);
    const folders = [...drive.files.values()].filter((f) => f.name === 'stats' && f.mimeType === FOLDER_MIME);
    expect(folders).toHaveLength(1);
    expect((await b.list(ref)).map((f) => f.path).sort()).toEqual(['stats/000000000000.json', A, B]);
  });

  it('a provider with the folder list of the build before this step does not see the folder, and refuses its paths', async () => {
    const drive = fakeDrive();
    const now = new GDriveProvider(drive.auth(), drive.fetch, { sleep: async () => {} });
    await now.connect();
    const ref = await now.createProject('Book');
    await now.write(ref, 'manuscript/n1.md', 'Words.', null);
    const w = await now.write(ref, A, 'record', null);
    const old = new GDriveProvider(drive.auth(), drive.fetch, { sleep: async () => {}, folders: OLD_FOLDERS });
    await old.connect();
    expect((await old.list(ref)).map((f) => f.path)).toEqual(['manuscript/n1.md']);
    await expect(old.read(ref, A)).rejects.toThrow('Invalid path');
    await expect(old.write(ref, A, 'x', w.revision)).rejects.toThrow('Invalid path');
    await expect(old.remove(ref, A, w.revision)).rejects.toThrow('Invalid path');
    expect(await now.read(ref, A)).toEqual({ text: 'record', revision: w.revision });
  });
});

describe('OneDrive and a word record', () => {
  it('goes into one stats folder made once; the older folder list does not see it', async () => {
    const graph = fakeGraph();
    const make = async (folders?: readonly string[]) => {
      const p = new OneDriveProvider(graph.auth(), (i, init) => graph.fetch(i, init), { sleep: async () => {}, folders });
      await p.connect();
      return p;
    };
    const a = await make();
    const ref = await a.createProject('Book');
    await a.write(ref, 'manuscript/n1.md', 'Words.', null);
    const w = await a.write(ref, A, 'record', null);
    const b = await make();
    await b.write(ref, B, 'other', null);
    expect(graph.children(ref.id).filter((i) => i.name === 'stats')).toHaveLength(1);
    expect((await a.list(ref)).map((f) => f.path).sort()).toEqual(['manuscript/n1.md', A, B]);
    const old = await make(OLD_FOLDERS);
    expect((await old.list(ref)).map((f) => f.path)).toEqual(['manuscript/n1.md']);
    expect(await a.read(ref, A)).toEqual({ text: 'record', revision: w.revision });
  });
});
