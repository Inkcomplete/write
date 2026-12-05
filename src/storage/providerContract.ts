// Reusable contract suite: every StorageProvider must pass it. Not a test file
// itself (no .test suffix); call it from a provider's own *.test.ts.
import { describe, expect, it } from 'vitest';
import { ConflictError, type StorageProvider } from './types';

/** Two providers over the same backing storage, as two devices would see it. */
export interface ProviderPair {
  a: StorageProvider;
  b: StorageProvider;
}

export function providerContract(name: string, make: () => Promise<ProviderPair>): void {
  describe(`${name} storage provider contract`, () => {
    async function fresh() {
      const { a, b } = await make();
      await a.connect();
      await b.connect();
      const project = await a.createProject('My Book');
      return { a, b, project };
    }

    it('creates and lists projects', async () => {
      const { a, project } = await fresh();
      expect(project.title).toBe('My Book');
      expect(await a.listProjects()).toEqual([project]);
    });

    it('reads back exactly what was written, including non-ASCII text', async () => {
      const { a, project } = await fresh();
      const text = 'é — 😀 日本';
      const { revision } = await a.write(project, 'manuscript/abc.md', text, null);
      expect(await a.read(project, 'manuscript/abc.md')).toEqual({ text, revision });
    });

    it('lists paths including sub-folders, with the revision write returned', async () => {
      const { a, project } = await fresh();
      const w1 = await a.write(project, 'project.json', '{}', null);
      const w2 = await a.write(project, 'manuscript/one.md', 'one', null);
      const w3 = await a.write(project, 'bible/two.md', 'two', null);
      const files = await a.list(project);
      expect(files.map((f) => f.path).sort()).toEqual([
        'bible/two.md',
        'manuscript/one.md',
        'project.json',
      ]);
      const byPath = Object.fromEntries(files.map((f) => [f.path, f.revision]));
      expect(byPath).toEqual({
        'project.json': w1.revision,
        'manuscript/one.md': w2.revision,
        'bible/two.md': w3.revision,
      });
      for (const f of files) expect(Number.isNaN(Date.parse(f.modified))).toBe(false);
    });

    it('changes the revision on every write', async () => {
      const { a, project } = await fresh();
      const first = await a.write(project, 'project.json', 'same', null);
      const second = await a.write(project, 'project.json', 'same', first.revision);
      expect(second.revision).not.toBe(first.revision);
      const third = await a.write(project, 'project.json', 'other', second.revision);
      expect(third.revision).not.toBe(second.revision);
    });

    it('rejects a write with a stale revision and leaves the text', async () => {
      const { a, project } = await fresh();
      const first = await a.write(project, 'project.json', 'v1', null);
      await a.write(project, 'project.json', 'v2', first.revision);
      await expect(a.write(project, 'project.json', 'v3', first.revision)).rejects.toBeInstanceOf(
        ConflictError,
      );
      expect((await a.read(project, 'project.json')).text).toBe('v2');
    });

    it('rejects create when the path already exists', async () => {
      const { a, project } = await fresh();
      await a.write(project, 'project.json', 'v1', null);
      await expect(a.write(project, 'project.json', 'v2', null)).rejects.toBeInstanceOf(
        ConflictError,
      );
      expect((await a.read(project, 'project.json')).text).toBe('v1');
    });

    it('removes with the current revision', async () => {
      const { a, project } = await fresh();
      const { revision } = await a.write(project, 'trash/x.md', 'x', null);
      await a.remove(project, 'trash/x.md', revision);
      expect(await a.list(project)).toEqual([]);
    });

    it('rejects remove with a stale revision and keeps the file', async () => {
      const { a, project } = await fresh();
      const first = await a.write(project, 'trash/x.md', 'x', null);
      await a.write(project, 'trash/x.md', 'y', first.revision);
      await expect(a.remove(project, 'trash/x.md', first.revision)).rejects.toBeInstanceOf(
        ConflictError,
      );
      expect((await a.read(project, 'trash/x.md')).text).toBe('y');
    });

    it('treats removing a missing path as a no-op', async () => {
      const { a, project } = await fresh();
      await expect(a.remove(project, 'trash/missing.md', 'anything')).resolves.toBeUndefined();
    });

    it('lists all 250 files', async () => {
      const { a, project } = await fresh();
      for (let i = 0; i < 250; i++) await a.write(project, `manuscript/s${i}.md`, `t${i}`, null);
      expect(await a.list(project)).toHaveLength(250);
    });

    it('lets two instances over the same storage see each other', async () => {
      const { a, b, project } = await fresh();
      const { revision } = await a.write(project, 'project.json', 'from a', null);
      expect(await b.listProjects()).toEqual([project]);
      expect(await b.read(project, 'project.json')).toEqual({ text: 'from a', revision });
      await expect(b.write(project, 'project.json', 'from b', null)).rejects.toBeInstanceOf(
        ConflictError,
      );
      await b.write(project, 'project.json', 'from b', revision);
      expect((await a.read(project, 'project.json')).text).toBe('from b');
    });
  });
}
