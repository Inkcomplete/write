// Reusable contract suite: every StorageProvider must pass it. Not a test file
// itself (no .test suffix); call it from a provider's own *.test.ts.
import { describe, expect, it } from 'vitest';
import {
  AppDataUnavailableError,
  AuthRequiredError,
  ConflictError,
  FileMissingError,
  MAX_PICTURE_BYTES,
  OfflineError,
  PictureTooLargeError,
  RemoteGoneError,
  type ProjectRef,
  type StorageProvider,
} from './types';

/** Every byte value, twice over, in an order that is not sorted. */
function everyByte(): Uint8Array {
  const out = new Uint8Array(512);
  for (let i = 0; i < 512; i++) out[i] = (i * 167 + 13) & 0xff;
  return out;
}

/** `length` bytes that look like a compressed picture (no long runs), the same on every run. */
export function pictureBytes(length: number, seed = 1): Uint8Array {
  const out = new Uint8Array(length);
  let x = seed >>> 0 || 1;
  for (let i = 0; i < length; i++) {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    out[i] = x & 0xff;
  }
  return out;
}

/** Equal bytes, without asking the matcher to print four million of them when they are not. */
function expectSameBytes(actual: Uint8Array, expected: Uint8Array): void {
  expect(actual).toBeInstanceOf(Uint8Array);
  expect(actual.byteLength).toBe(expected.byteLength);
  let first = -1;
  for (let i = 0; i < expected.byteLength && first < 0; i++) if (actual[i] !== expected[i]) first = i;
  expect(first, 'first differing byte').toBe(-1);
}

/** Refused with a plain Error (not a conflict, a missing file, a missing book, sign-in or offline). */
async function expectRefusedPlainly(call: Promise<unknown>): Promise<void> {
  const error = await call.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(Error);
  for (const kind of [ConflictError, FileMissingError, RemoteGoneError, AuthRequiredError, OfflineError, AppDataUnavailableError]) {
    expect(error).not.toBeInstanceOf(kind);
  }
}

/** Two providers over the same backing storage, as two devices would see it. */
export interface ProviderPair {
  a: StorageProvider;
  b: StorageProvider;
  /** Test-only: make the project vanish from the backing storage. */
  deleteProject(ref: ProjectRef): Promise<void>;
  /**
   * Test-only: put a file straight into the backing storage at a book path (folders made as
   * needed), as another tool or the writer by hand would. Needed by the picture cases.
   */
  putRaw?(ref: ProjectRef, path: string, bytes: Uint8Array): Promise<void>;
}

/**
 * `appData`: whether the provider has app files (AppDataStore); the folder provider has none.
 * `bytes: false`: the provider does not carry pictures yet (Google Drive and OneDrive until
 * Task 2b of step 7); it must then refuse every picture path with a plain Error.
 * `contentRevisions`: the revision is a hash of the content (an S3 ETag), so writing the same text
 * again may keep it; other text always changes it. The sync engine tells lost writes by their text
 * (pre-flight ruling F2), so nothing relies on a new revision for the same text.
 */
export function providerContract(
  name: string,
  make: () => Promise<ProviderPair>,
  options: { appData: boolean; contentRevisions?: boolean; bytes?: boolean } = { appData: false },
): void {
  describe(`${name} storage provider contract`, () => {
    async function fresh() {
      const { a, b, deleteProject, putRaw } = await make();
      await a.connect();
      await b.connect();
      const project = await a.createProject('My Book');
      return { a, b, project, deleteProject, putRaw };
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

    it.each([
      ['empty text', ''],
      ['a trailing newline', 'line\n'],
      ['CRLF line endings', 'a\r\nb\r\n'],
      ['NFD text', 'e\u0301'],
    ])('keeps %s byte for byte', async (_label, text) => {
      const { a, project } = await fresh();
      await a.write(project, 'manuscript/t.md', text, null);
      expect((await a.read(project, 'manuscript/t.md')).text).toBe(text);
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

    it('a screenplay scene (.fountain) and its trash copy round-trip and are listed beside Markdown files', async () => {
      const { a, b, project } = await fresh();
      const script = 'INT. DOCK - NIGHT\r\n\r\nMARA\n(quietly)\nThe boats — late. 😀\n';
      const w1 = await a.write(project, 'manuscript/s1.fountain', script, null);
      const w2 = await a.write(project, 'trash/s2.fountain', 'kept', null);
      await a.write(project, 'manuscript/n1.md', 'novel', null);
      expect(await b.read(project, 'manuscript/s1.fountain')).toEqual({ text: script, revision: w1.revision });
      expect((await b.list(project)).map((f) => f.path).sort()).toEqual(['manuscript/n1.md', 'manuscript/s1.fountain', 'trash/s2.fountain']);
      const w3 = await a.write(project, 'manuscript/s1.fountain', script + 'More.\n', w1.revision);
      expect((await b.read(project, 'manuscript/s1.fountain')).text).toBe(script + 'More.\n');
      await a.remove(project, 'trash/s2.fountain', w2.revision);
      expect((await b.list(project)).map((f) => f.path).sort()).toEqual(['manuscript/n1.md', 'manuscript/s1.fountain']);
      expect(w3.revision).not.toBe(w1.revision);
    });

    it('writes, lists, reads and overwrites a note file (notes/<id>.md) beside the book files', async () => {
      const { a, b, project } = await fresh();
      const note = '---\nid: k3v9q2m8x1ab\nkind: note\n---\nIs this the same night? 😀\r\n';
      const w1 = await a.write(project, 'notes/k3v9q2m8x1ab.md', note, null);
      await a.write(project, 'manuscript/s1.md', 'scene', null);
      expect((await b.list(project)).map((f) => f.path).sort()).toEqual(['manuscript/s1.md', 'notes/k3v9q2m8x1ab.md']);
      expect(await b.read(project, 'notes/k3v9q2m8x1ab.md')).toEqual({ text: note, revision: w1.revision });
      await expect(b.write(project, 'notes/k3v9q2m8x1ab.md', 'again', null)).rejects.toBeInstanceOf(ConflictError);
      const w2 = await b.write(project, 'notes/k3v9q2m8x1ab.md', note + 'more', w1.revision);
      expect(w2.revision).not.toBe(w1.revision);
      expect(await a.read(project, 'notes/k3v9q2m8x1ab.md')).toEqual({ text: note + 'more', revision: w2.revision });
      expect((await a.list(project)).find((f) => f.path === 'notes/k3v9q2m8x1ab.md')?.revision).toBe(w2.revision);
    });

    // Step 10 (preflight F10): the word records, stats/<device id>.json, one per device.
    it('writes, lists, reads and overwrites a word record (stats/<device id>.json), with the revision rules of any text file', async () => {
      const { a, b, project } = await fresh();
      const path = 'stats/k3j4h5g6f7d8.json';
      const record = '{\n  "formatVersion": 1,\n  "device": "k3j4h5g6f7d8",\n  "days": {\n    "2026-12-08": { "added": 412, "removed": 35 }\n  }\n}\n';
      const w1 = await a.write(project, path, record, null);
      await a.write(project, 'manuscript/s1.md', 'scene', null);
      expect((await b.list(project)).map((f) => f.path).sort()).toEqual(['manuscript/s1.md', path]);
      expect((await b.list(project)).find((f) => f.path === path)?.revision).toBe(w1.revision);
      expect(await b.read(project, path)).toEqual({ text: record, revision: w1.revision });
      await expect(b.write(project, path, 'again', null)).rejects.toBeInstanceOf(ConflictError);
      await expect(b.write(project, path, 'again', 'stale')).rejects.toBeInstanceOf(ConflictError);
      expect((await a.read(project, path)).text).toBe(record);
      const grown = record.replace('412', '530');
      const w2 = await b.write(project, path, grown, w1.revision);
      expect(w2.revision).not.toBe(w1.revision);
      expect(await a.read(project, path)).toEqual({ text: grown, revision: w2.revision });
      await expect(a.remove(project, path, w1.revision)).rejects.toBeInstanceOf(ConflictError);
      expect((await a.list(project)).find((f) => f.path === path)?.revision).toBe(w2.revision);
    });

    it('two devices’ word records sit side by side in one stats folder, written from either instance', async () => {
      const { a, b, project } = await fresh();
      const [one, two, three] = ['stats/k3j4h5g6f7d8.json', 'stats/zz9yy8xx7ww6.json', 'stats/000000000000.json'];
      await a.write(project, one, 'one', null);
      await b.write(project, two, 'two', null);
      await a.write(project, three, 'three', null);
      for (const p of [a, b]) expect((await p.list(project)).map((f) => f.path).sort()).toEqual([three, one, two]);
      expect((await a.read(project, two)).text).toBe('two');
      expect((await b.read(project, one)).text).toBe('one');
    });

    it('anything else under stats/ is not listed, before or after a record is written beside it', async () => {
      const { a, b, project, putRaw } = await fresh();
      expect(putRaw, 'the pair needs putRaw for the stats cases').toBeDefined();
      const path = 'stats/k3j4h5g6f7d8.json';
      // (No name differing from the record's only by case: several storages take those for one file.)
      const strays = ['stats/notes.txt', 'stats/.DS_Store', 'stats/k3j4h5g6f7d8.json~', 'stats/short.json', 'stats/k3j4h5g6f7d8.md', 'stats/zz9yy8xx7ww6.fountain'];
      for (const stray of strays) await putRaw!(project, stray, new TextEncoder().encode('not the app’s'));
      expect(await b.list(project)).toEqual([]);
      const w = await a.write(project, path, 'record', null);
      expect((await b.list(project)).map((f) => f.path)).toEqual([path]);
      expect(await b.read(project, path)).toEqual({ text: 'record', revision: w.revision });
      await a.remove(project, path, w.revision);
      expect(await b.list(project)).toEqual([]);
    });

    // Step 11 (preflight F12): the share records, shares/<id>.md, one per shared copy.
    it('writes, lists, reads and overwrites a share record (shares/<id>.md), with the revision rules of any text file', async () => {
      const { a, b, project } = await fresh();
      const path = 'shares/k3j4h5g6f7d8.md';
      const record = '---\nid: k3j4h5g6f7d8\nwhere: gdocs\nlink: https://docs.google.com/document/d/fake-doc-id-1/edit\n---\nShared copy of “The Crossing” on Google Docs, made on 5 December 2026.\n';
      const w1 = await a.write(project, path, record, null);
      await a.write(project, 'manuscript/s1.md', 'scene', null);
      expect((await b.list(project)).map((f) => f.path).sort()).toEqual(['manuscript/s1.md', path]);
      expect((await b.list(project)).find((f) => f.path === path)?.revision).toBe(w1.revision);
      expect(await b.read(project, path)).toEqual({ text: record, revision: w1.revision });
      await expect(b.write(project, path, 'again', null)).rejects.toBeInstanceOf(ConflictError);
      await expect(b.write(project, path, 'again', 'stale')).rejects.toBeInstanceOf(ConflictError);
      expect((await a.read(project, path)).text).toBe(record);
      const stopped = record.replace('---\nShared', 'stoppedAt: 2026-12-06T09:00:00.000Z\n---\nShared');
      const w2 = await b.write(project, path, stopped, w1.revision);
      expect(w2.revision).not.toBe(w1.revision);
      expect(await a.read(project, path)).toEqual({ text: stopped, revision: w2.revision });
      expect((await a.list(project)).find((f) => f.path === path)?.revision).toBe(w2.revision);
      // A second record sits beside it, written from the other instance.
      const other = 'shares/zz9yy8xx7ww6.md';
      await b.write(project, other, 'two', null);
      for (const p of [a, b]) expect((await p.list(project)).map((f) => f.path).sort()).toEqual(['manuscript/s1.md', path, other]);
    });

    it('anything else under shares/ is not listed, before or after a record is written beside it', async () => {
      const { a, b, project, putRaw } = await fresh();
      expect(putRaw, 'the pair needs putRaw for the shares cases').toBeDefined();
      const path = 'shares/k3j4h5g6f7d8.md';
      // (No name differing from the record's only by case: several storages take those for one file.)
      const strays = ['shares/notes.txt', 'shares/.DS_Store', 'shares/k3j4h5g6f7d8.md~', 'shares/readme.md', 'shares/k3j4h5g6f7d8.json', 'shares/zz9yy8xx7ww6.fountain', 'shares/The Crossing.docx'];
      for (const stray of strays) await putRaw!(project, stray, new TextEncoder().encode('not the app’s'));
      expect(await b.list(project)).toEqual([]);
      const w = await a.write(project, path, 'record', null);
      expect((await b.list(project)).map((f) => f.path)).toEqual([path]);
      expect(await b.read(project, path)).toEqual({ text: 'record', revision: w.revision });
    });

    // Rule the World (Task 2): a card's text, world/<id>.md, its placing, world/<id>.place.json, and a board, world/<id>.board.json.
    it('writes, lists, reads and overwrites the three kinds of world file, with the revision rules of any text file', async () => {
      const { a, b, project } = await fresh();
      const card = 'world/k3j4h5g6f7d8.md';
      const placing = 'world/k3j4h5g6f7d8.place.json';
      const board = 'world/zz9yy8xx7ww6.board.json';
      const text = '---\nid: k3j4h5g6f7d8\ntitle: The tide\nupdated: 2026-12-12T10:00:00.000Z\n---\nSalt on the window.\n';
      const record = '{\n  "formatVersion": 1,\n  "card": "k3j4h5g6f7d8"\n}\n';
      const w1 = await a.write(project, card, text, null);
      const w2 = await a.write(project, placing, record, null);
      await a.write(project, board, '{\n  "formatVersion": 1,\n  "board": "zz9yy8xx7ww6"\n}\n', null);
      await a.write(project, 'manuscript/s1.md', 'scene', null);
      expect((await b.list(project)).map((f) => f.path).sort()).toEqual(['manuscript/s1.md', card, placing, board].sort());
      expect(await b.read(project, card)).toEqual({ text, revision: w1.revision });
      expect(await b.read(project, placing)).toEqual({ text: record, revision: w2.revision });
      await expect(b.write(project, placing, 'again', null)).rejects.toBeInstanceOf(ConflictError);
      await expect(b.write(project, placing, 'again', 'stale')).rejects.toBeInstanceOf(ConflictError);
      const moved = record.replace('}', '  "place": {}\n}');
      const w3 = await b.write(project, placing, moved, w2.revision);
      expect(w3.revision).not.toBe(w2.revision);
      expect(await a.read(project, placing)).toEqual({ text: moved, revision: w3.revision });
      expect((await a.list(project)).find((f) => f.path === placing)?.revision).toBe(w3.revision);
    });

    it('anything else under world/ is not listed, before or after a world file is written beside it', async () => {
      const { a, b, project, putRaw } = await fresh();
      expect(putRaw, 'the pair needs putRaw for the world cases').toBeDefined();
      const path = 'world/k3j4h5g6f7d8.place.json';
      // (No name differing from a world file's only by case: several storages take those for one file.)
      const strays = ['world/notes.txt', 'world/.DS_Store', 'world/k3j4h5g6f7d8.md~', 'world/readme.md', 'world/k3j4h5g6f7d8.json', 'world/zz9yy8xx7ww6.fountain', 'world/zz9yy8xx7ww6.area.json', 'world/Map.png'];
      for (const stray of strays) await putRaw!(project, stray, new TextEncoder().encode('not the app’s'));
      expect(await b.list(project)).toEqual([]);
      const w = await a.write(project, path, 'record', null);
      expect((await b.list(project)).map((f) => f.path)).toEqual([path]);
      expect(await b.read(project, path)).toEqual({ text: 'record', revision: w.revision });
    });

    it(options.contentRevisions ? 'changes the revision whenever the text changes' : 'changes the revision on every write', async () => {
      const { a, project } = await fresh();
      const first = await a.write(project, 'project.json', 'same', null);
      const second = await a.write(project, 'project.json', 'same', first.revision);
      if (options.contentRevisions) expect(await a.read(project, 'project.json')).toEqual({ text: 'same', revision: second.revision });
      else expect(second.revision).not.toBe(first.revision);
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
      const expected = Array.from({ length: 250 }, (_, i) => `manuscript/s${i}.md`).sort();
      expect((await a.list(project)).map((f) => f.path).sort()).toEqual(expected);
    });

    it('rejects read of a missing path', async () => {
      const { a, project } = await fresh();
      await expect(a.read(project, 'manuscript/nope.md')).rejects.toBeInstanceOf(FileMissingError);
    });

    it('rejects write with a revision on a missing path and creates nothing', async () => {
      const { a, project } = await fresh();
      await expect(a.write(project, 'manuscript/nope.md', 'x', 'some-rev')).rejects.toBeInstanceOf(
        ConflictError,
      );
      expect(await a.list(project)).toEqual([]);
    });

    it('rejects every file operation on a missing project', async () => {
      const { a, project, deleteProject } = await fresh();
      await a.write(project, 'project.json', '{}', null);
      const unknown: ProjectRef = { id: 'does-not-exist', title: 'Nope' };
      for (const ref of [unknown, project]) {
        if (ref === project) await deleteProject(project);
        await expect(a.list(ref)).rejects.toBeInstanceOf(RemoteGoneError);
        await expect(a.read(ref, 'project.json')).rejects.toBeInstanceOf(RemoteGoneError);
        await expect(a.write(ref, 'project.json', 'x', null)).rejects.toBeInstanceOf(
          RemoteGoneError,
        );
        await expect(a.remove(ref, 'project.json', 'rev')).rejects.toBeInstanceOf(RemoteGoneError);
      }
    });

    it('gives projects with the same title distinct ids', async () => {
      const { a, project } = await fresh();
      const twin = await a.createProject('My Book');
      expect(twin.id).not.toBe(project.id);
      const listed = await a.listProjects();
      expect(listed.map((p) => p.id).sort()).toEqual([project.id, twin.id].sort());
    });

    it('agrees on one revision across write, read and list, from either instance', async () => {
      const { a, b, project } = await fresh();
      const w1 = await a.write(project, 'project.json', 'one', null);
      const w2 = await b.write(project, 'project.json', 'two', w1.revision);
      for (const p of [a, b]) {
        expect((await p.read(project, 'project.json')).revision).toBe(w2.revision);
        expect((await p.list(project)).find((f) => f.path === 'project.json')?.revision).toBe(
          w2.revision,
        );
      }
      const { revision } = await a.read(project, 'project.json');
      await expect(a.write(project, 'project.json', 'three', revision)).resolves.toBeDefined();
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

    if (options.bytes === false) {
      it('refuses picture files with a plain Error (no picture support here yet)', async () => {
        const { a, project } = await fresh();
        await expectRefusedPlainly(a.writeBytes(project, 'images/k3v9q2m8x1ab.jpg', everyByte(), 'image/jpeg', null));
        await expectRefusedPlainly(a.readBytes(project, 'images/k3v9q2m8x1ab.jpg'));
        expect(await a.list(project)).toEqual([]);
      });
    } else {
      describe('picture files (bytes)', () => {
        const JPG = 'images/k3v9q2m8x1ab.jpg';
        const PNG = 'images/p4w8r2n6y0cd.png';

        it('round-trips every byte value exactly, and agrees on one revision across write, read and list, from either instance', async () => {
          const { a, b, project } = await fresh();
          const bytes = everyByte();
          const { revision } = await a.writeBytes(project, JPG, bytes, 'image/jpeg', null);
          for (const p of [a, b]) {
            const got = await p.readBytes(project, JPG);
            expectSameBytes(got.bytes, bytes);
            expect(got.revision).toBe(revision);
            expect((await p.list(project)).find((f) => f.path === JPG)?.revision).toBe(revision);
          }
        });

        it(`round-trips ${MAX_PICTURE_BYTES.toLocaleString('en-GB')} bytes (the most a picture may have); refuses an empty picture, writing nothing`, async () => {
          const { a, b, project } = await fresh();
          const big = pictureBytes(MAX_PICTURE_BYTES);
          await a.writeBytes(project, PNG, big, 'image/png', null);
          expectSameBytes((await b.readBytes(project, PNG)).bytes, big);
          // No picture is ever empty, so a 0-byte file can only be a create cut off (2a review M-3).
          await expectRefusedPlainly(a.writeBytes(project, JPG, new Uint8Array(), 'image/jpeg', null));
          const { revision } = await a.writeBytes(project, JPG, everyByte(), 'image/jpeg', null);
          await expectRefusedPlainly(a.writeBytes(project, JPG, new Uint8Array(), 'image/jpeg', revision));
          expectSameBytes((await b.readBytes(project, JPG)).bytes, everyByte());
        }, 120_000);

        it('refuses more than the most bytes, a wrong content type, and a path that is not a picture’s, writing nothing', async () => {
          const { a, project } = await fresh();
          await expectRefusedPlainly(a.writeBytes(project, JPG, new Uint8Array(MAX_PICTURE_BYTES + 1), 'image/jpeg', null));
          for (const type of ['image/png', 'image/webp', 'text/plain', '']) {
            await expectRefusedPlainly(a.writeBytes(project, JPG, everyByte(), type, null));
          }
          await expectRefusedPlainly(a.writeBytes(project, PNG, everyByte(), 'image/jpeg', null));
          for (const path of ['project.json', 'manuscript/a.md', 'notes/a.md', 'trash/a.md', 'images/a.md', 'images/a.webp', 'images/a.jpeg', 'manuscript/a.jpg', 'images/.a.jpg', 'images/x/a.jpg', 'a.jpg']) {
            await expectRefusedPlainly(a.writeBytes(project, path, everyByte(), 'image/jpeg', null));
            await expectRefusedPlainly(a.readBytes(project, path));
          }
          expect(await a.list(project)).toEqual([]);
        });

        it('text methods refuse a picture path, so no bytes pass through a text decode', async () => {
          const { a, project } = await fresh();
          const { revision } = await a.writeBytes(project, JPG, everyByte(), 'image/jpeg', null);
          await expectRefusedPlainly(a.read(project, JPG));
          await expectRefusedPlainly(a.write(project, JPG, 'text', revision));
          await expectRefusedPlainly(a.write(project, 'images/new0new0new0.png', 'text', null));
          await expectRefusedPlainly(a.write(project, 'trash/new0new0new0.jpg', 'text', null));
          expectSameBytes((await a.readBytes(project, JPG)).bytes, everyByte());
          expect((await a.list(project)).map((f) => f.path)).toEqual([JPG]);
        });

        it('the stored bytes are a copy: changing the buffer written, or the one read, changes nothing stored', async () => {
          const { a, project } = await fresh();
          const bytes = everyByte();
          await a.writeBytes(project, JPG, bytes, 'image/jpeg', null);
          bytes.fill(0);
          const first = await a.readBytes(project, JPG);
          first.bytes.fill(1);
          expectSameBytes((await a.readBytes(project, JPG)).bytes, everyByte());
        });

        it('lists pictures in images/ and in the trash beside text files, with the revision written', async () => {
          const { a, b, project } = await fresh();
          const t1 = await a.write(project, 'manuscript/one.md', 'one', null);
          const t2 = await a.write(project, 'trash/two.md', 'two', null);
          const p1 = await a.writeBytes(project, JPG, everyByte(), 'image/jpeg', null);
          const p2 = await a.writeBytes(project, 'trash/p4w8r2n6y0cd.png', pictureBytes(1000), 'image/png', null);
          const listed = Object.fromEntries((await b.list(project)).map((f) => [f.path, f.revision]));
          expect(listed).toEqual({
            'manuscript/one.md': t1.revision,
            'trash/two.md': t2.revision,
            [JPG]: p1.revision,
            'trash/p4w8r2n6y0cd.png': p2.revision,
          });
          expectSameBytes((await b.readBytes(project, 'trash/p4w8r2n6y0cd.png')).bytes, pictureBytes(1000));
        });

        it('ifRevision as for text: create refused over a file, a stale or missing revision refused, the bytes left', async () => {
          const { a, b, project } = await fresh();
          const first = await a.writeBytes(project, JPG, everyByte(), 'image/jpeg', null);
          await expect(b.writeBytes(project, JPG, pictureBytes(10), 'image/jpeg', null)).rejects.toBeInstanceOf(ConflictError);
          const second = await b.writeBytes(project, JPG, pictureBytes(20), 'image/jpeg', first.revision);
          expect(second.revision).not.toBe(first.revision);
          await expect(a.writeBytes(project, JPG, pictureBytes(30), 'image/jpeg', first.revision)).rejects.toBeInstanceOf(ConflictError);
          expectSameBytes((await a.readBytes(project, JPG)).bytes, pictureBytes(20));
          await expect(a.writeBytes(project, PNG, everyByte(), 'image/png', 'some-rev')).rejects.toBeInstanceOf(ConflictError);
          expect((await a.list(project)).map((f) => f.path)).toEqual([JPG]);
        });

        it(options.contentRevisions ? 'changes the revision whenever the bytes change' : 'changes the revision on every write of bytes', async () => {
          const { a, project } = await fresh();
          const first = await a.writeBytes(project, JPG, everyByte(), 'image/jpeg', null);
          const same = await a.writeBytes(project, JPG, everyByte(), 'image/jpeg', first.revision);
          if (options.contentRevisions) expect((await a.readBytes(project, JPG)).revision).toBe(same.revision);
          else expect(same.revision).not.toBe(first.revision);
          const other = everyByte();
          other[100] ^= 1;
          const changed = await a.writeBytes(project, JPG, other, 'image/jpeg', same.revision);
          expect(changed.revision).not.toBe(same.revision);
          expect((await a.list(project)).find((f) => f.path === JPG)?.revision).toBe(changed.revision);
        });

        it('removes with the current revision; a stale revision keeps the file; a missing one is a no-op', async () => {
          const { a, b, project } = await fresh();
          const first = await a.writeBytes(project, JPG, everyByte(), 'image/jpeg', null);
          const second = await a.writeBytes(project, JPG, pictureBytes(5), 'image/jpeg', first.revision);
          await expect(b.remove(project, JPG, first.revision)).rejects.toBeInstanceOf(ConflictError);
          expectSameBytes((await a.readBytes(project, JPG)).bytes, pictureBytes(5));
          await b.remove(project, JPG, second.revision);
          expect(await a.list(project)).toEqual([]);
          await expect(a.remove(project, PNG, 'anything')).resolves.toBeUndefined();
        });

        it('a file in images/ or trash/ whose name is off the picture id grammar is neither listed nor read, and stays there', async () => {
          const { a, b, project, putRaw } = await fresh();
          expect(putRaw, 'the pair needs putRaw for the picture cases').toBeDefined();
          const strays = ['images/IMG_2041.jpg', 'images/ABCDEFGHIJKL.jpg', 'images/abcdefghijk.png', 'trash/holiday.png', 'trash/a.b.jpg'];
          for (const path of strays) await putRaw!(project, path, pictureBytes(64));
          await a.writeBytes(project, JPG, everyByte(), 'image/jpeg', null);
          expect((await b.list(project)).map((f) => f.path)).toEqual([JPG]);
          for (const path of strays) await expectRefusedPlainly(b.readBytes(project, path));
        });

        it('a picture file larger than the most bytes, put there by hand, is refused with PictureTooLargeError and left there', async () => {
          const { a, b, project, putRaw } = await fresh();
          expect(putRaw, 'the pair needs putRaw for the picture cases').toBeDefined();
          await putRaw!(project, PNG, pictureBytes(MAX_PICTURE_BYTES + 1));
          await a.writeBytes(project, JPG, everyByte(), 'image/jpeg', null);
          const error = await b.readBytes(project, PNG).then(
            () => null,
            (e: unknown) => e,
          );
          expect(error).toBeInstanceOf(PictureTooLargeError);
          expect((error as PictureTooLargeError).path).toBe(PNG);
          expect((error as PictureTooLargeError).size).toBeGreaterThan(MAX_PICTURE_BYTES);
          for (const kind of [ConflictError, FileMissingError, RemoteGoneError, AuthRequiredError, OfflineError]) expect(error).not.toBeInstanceOf(kind);
          expect((await b.list(project)).map((f) => f.path).sort()).toEqual([JPG, PNG].sort());
          expectSameBytes((await b.readBytes(project, JPG)).bytes, everyByte());
        }, 120_000);

        it('a missing picture is FileMissingError; a missing book is RemoteGoneError', async () => {
          const { a, project, deleteProject } = await fresh();
          await expect(a.readBytes(project, PNG)).rejects.toBeInstanceOf(FileMissingError);
          await a.writeBytes(project, JPG, everyByte(), 'image/jpeg', null);
          const unknown: ProjectRef = { id: 'does-not-exist', title: 'Nope' };
          for (const ref of [unknown, project]) {
            if (ref === project) await deleteProject(project);
            await expect(a.readBytes(ref, JPG)).rejects.toBeInstanceOf(RemoteGoneError);
            await expect(a.writeBytes(ref, PNG, everyByte(), 'image/png', null)).rejects.toBeInstanceOf(RemoteGoneError);
          }
        });
      });
    }

    it(options.appData ? 'has app files' : 'has no app files', async () => {
      const { a } = await fresh();
      expect(!!a.appData).toBe(options.appData);
    });

    // Only storage with a place outside the books has app files (the folder provider has none).
    it('appData: round trip, conditional write, missing file is null, shared between instances', async () => {
      const { a, b } = await fresh();
      if (!a.appData || !b.appData) return;
      expect(await a.appData.readAppFile('settings.json')).toBeNull();
      const w1 = await a.appData.writeAppFile('settings.json', '{"v":"é"}', null);
      expect(await b.appData.readAppFile('settings.json')).toEqual({ text: '{"v":"é"}', revision: w1.revision });
      await expect(b.appData.writeAppFile('settings.json', 'again', null)).rejects.toBeInstanceOf(ConflictError);
      const w2 = await b.appData.writeAppFile('settings.json', 'two', w1.revision);
      expect(w2.revision).not.toBe(w1.revision);
      await expect(a.appData.writeAppFile('settings.json', 'stale', w1.revision)).rejects.toBeInstanceOf(ConflictError);
      expect((await a.appData.readAppFile('settings.json'))?.text).toBe('two');
      await expect(a.appData.writeAppFile('vault.json', 'x', 'some-rev')).rejects.toBeInstanceOf(ConflictError);
      expect(await a.appData.readAppFile('vault.json')).toBeNull();
    });

    it('appData: files stay apart from books and from each other', async () => {
      const { a, project } = await fresh();
      if (!a.appData) return;
      await a.appData.writeAppFile('vault.json', 'v', null);
      await a.appData.writeAppFile('settings.json', 's', null);
      expect(await a.listProjects()).toEqual([project]);
      expect(await a.list(project)).toEqual([]);
      expect((await a.appData.readAppFile('vault.json'))?.text).toBe('v');
      expect((await a.appData.readAppFile('settings.json'))?.text).toBe('s');
      await expect(a.appData.readAppFile('vault.previous.json')).rejects.toThrow('Invalid app file');
      await expect(a.appData.readAppFile('../project.json')).rejects.toThrow('Invalid app file');
    });
  });
}
