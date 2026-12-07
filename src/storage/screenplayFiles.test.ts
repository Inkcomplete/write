// Screenplay scene files (.fountain) in the three storages (preflight F2): listed, typed as plain
// text, and a Drive duplicate's other words kept in the trash with the extension.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GDriveProvider } from './gdriveProvider';
import { OneDriveProvider } from './onedriveProvider';
import { LocalProvider, type DirectoryHandleLike } from './localProvider';
import { fakeDrive } from './testing/fakeDrive';
import { fakeGraph } from './testing/fakeGraph';
import { createFakeDirectory } from './testing/fakeDirectory';
import { getProvider, setProviders, useStorageNotices } from './providers';
import { setStore } from '../app/store';
import { ProjectStore } from '../store/projectStore';

let store: ProjectStore;
let n = 0;
beforeEach(async () => {
  store = new ProjectStore(`script-files-${Date.now()}-${n++}`);
  await store.open();
  setStore(store);
  setProviders(null);
});
afterEach(() => {
  setProviders(null);
  useStorageNotices.setState({ duplicates: {}, seen: [] });
});

describe('Google Drive and a .fountain file', () => {
  it('is uploaded as plain text, updated as plain text, listed and read back', async () => {
    const drive = fakeDrive();
    const p = new GDriveProvider(drive.auth(), drive.fetch, { sleep: async () => {} });
    await p.connect();
    const ref = await p.createProject('Script');
    const first = await p.write(ref, 'manuscript/s1.fountain', 'INT. DOCK\n', null);
    const file = [...drive.files.values()].find((f) => f.name === 's1.fountain')!;
    expect(file.mimeType).toBe('text/plain');
    await p.write(ref, 'manuscript/s1.fountain', 'INT. DOCK - NIGHT\n', first.revision);
    const update = drive.requests.filter((r) => r.method === 'PATCH' && r.url.includes('/upload/')).at(-1)!;
    expect(update.contentType).toBe('text/plain; charset=UTF-8');
    expect((await p.list(ref)).map((f) => f.path)).toEqual(['manuscript/s1.fountain']);
    expect((await p.read(ref, 'manuscript/s1.fountain')).text).toBe('INT. DOCK - NIGHT\n');
  });

  it('a Markdown scene is still uploaded as Markdown', async () => {
    const drive = fakeDrive();
    const p = new GDriveProvider(drive.auth(), drive.fetch, { sleep: async () => {} });
    await p.connect();
    const ref = await p.createProject('Book');
    await p.write(ref, 'manuscript/n1.md', 'Words.', null);
    expect([...drive.files.values()].find((f) => f.name === 'n1.md')!.mimeType).toBe('text/markdown');
  });

  it('other files in a book folder are still left alone', async () => {
    const drive = fakeDrive();
    const p = new GDriveProvider(drive.auth(), drive.fetch, { sleep: async () => {} });
    await p.connect();
    const ref = await p.createProject('Script');
    await p.write(ref, 'manuscript/s1.fountain', 'x', null);
    const folder = [...drive.files.values()].find((f) => f.name === 'manuscript')!;
    drive.addFile({ name: '.s1.fountain.swp', parents: [folder.id] }, 'swap');
    drive.addFile({ name: 'notes.txt', parents: [folder.id] }, 'mine');
    expect((await p.list(ref)).map((f) => f.path)).toEqual(['manuscript/s1.fountain']);
    await expect(p.read(ref, 'manuscript/notes.txt')).rejects.toThrow('Invalid path');
  });
});

describe('OneDrive and a .fountain file', () => {
  it('is written, listed and read back', async () => {
    const graph = fakeGraph();
    const p = new OneDriveProvider(graph.auth(), (i, init) => graph.fetch(i, init), { sleep: async () => {} });
    await p.connect();
    const ref = await p.createProject('Script');
    await p.write(ref, 'manuscript/s1.fountain', 'INT. DOCK\n', null);
    expect((await p.list(ref)).map((f) => f.path)).toEqual(['manuscript/s1.fountain']);
    expect((await p.read(ref, 'manuscript/s1.fountain')).text).toBe('INT. DOCK\n');
  });
});

describe('a local folder and a .fountain file', () => {
  it('is listed; a lock file beside it is not', async () => {
    const { root } = createFakeDirectory();
    let saved: DirectoryHandleLike | null = null;
    const p = new LocalProvider({ pick: async () => root, handles: { load: async () => saved, save: async (h) => void (saved = h) } });
    await p.connect();
    const ref = await p.createProject('Script');
    await p.write(ref, 'manuscript/s1.fountain', 'INT. DOCK\n', null);
    await p.write(ref, 'manuscript/~s1.fountain', 'lock', null).catch(() => undefined);
    expect((await p.list(ref)).map((f) => f.path)).toEqual(['manuscript/s1.fountain']);
  });
});

describe('a Drive duplicate of a .fountain scene with other words', () => {
  it('keeps the other words in the bound book’s trash as a .fountain scene', async () => {
    type Handler = (r: unknown) => Promise<boolean | void> | boolean | void;
    const handler = (getProvider('gdrive') as unknown as { options: { onDuplicate: Handler } }).options.onDuplicate;
    const m = await store.createProject('Dup', 'screenplay');
    const s = await store.createScene(m.id, null, 'One');
    await store.setBinding(m.id, 'gdrive', { id: 'ref-9', title: 'Dup' });
    const other = `---\nid: ${s.id}\ntitle: One\n---\nINT. ONLY IN THE OTHER COPY\n`;
    expect(await handler({ project: { id: 'ref-9', title: 'Dup' }, path: `manuscript/${s.id}.fountain`, keptId: 'a', ignoredIds: ['b'], differingTexts: [other] })).toBe(true);
    const trash = (await store.listFiles(m.id)).filter((f) => f.path.startsWith('trash/'));
    expect(trash).toHaveLength(1);
    expect(trash[0]!.path.endsWith('.fountain')).toBe(true);
    expect(trash[0]!.text).toContain('INT. ONLY IN THE OTHER COPY');
    expect(trash[0]!.text).toContain('(duplicate in Google Drive)');
  });
});
