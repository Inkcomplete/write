import { afterEach, describe, expect, it, vi } from 'vitest';
import { providerContract } from '../providerContract';
import { createFakeS3, FAKE_S3_BUCKET, FAKE_S3_ENDPOINT, FAKE_S3_KEYS, FAKE_S3_REGION, type FakeS3, type FakeS3Options } from '../testing/fakeS3';
import { AuthRequiredError, ConflictError, FileMissingError, OfflineError, RemoteGoneError, type ProjectRef } from '../types';
import { S3Error } from './s3Client';
import { OtherBucketError, S3Provider, slugOf, type S3BookRef, type S3ProviderOptions } from './s3Provider';
import type { S3Connection, StorageKeys } from '../../vault/storageKeys';

afterEach(() => vi.restoreAllMocks());

const CONNECTION: S3Connection = {
  endpoint: FAKE_S3_ENDPOINT,
  region: FAKE_S3_REGION,
  bucket: FAKE_S3_BUCKET,
  prefix: 'inkcomplete',
  pathStyle: true,
  conditionalDelete: true,
};

interface Setup {
  fake: FakeS3;
  provider: S3Provider;
  /** What the provider is given: change these to lock the keys or switch the connection. */
  state: { connection: S3Connection | null; keys: StorageKeys | null; now: number };
  make(extra?: Partial<S3ProviderOptions>): S3Provider;
}

function setup(fakeOptions: FakeS3Options = {}, conn: Partial<S3Connection> = {}, fetchImpl?: (fake: FakeS3) => typeof fetch): Setup {
  const fake = createFakeS3(fakeOptions);
  const state = { connection: { ...CONNECTION, conditionalDelete: fakeOptions.conditionalDelete ?? true, ...conn } as S3Connection | null, keys: { ...FAKE_S3_KEYS } as StorageKeys | null, now: Date.now() };
  const make = (extra: Partial<S3ProviderOptions> = {}) =>
    new S3Provider({
      connection: async () => state.connection,
      keys: async () => state.keys,
      fetch: fetchImpl ? fetchImpl(fake) : fake.fetch,
      sleep: async () => {},
      now: () => state.now,
      ...extra,
    });
  return { fake, provider: make(), state, make };
}

async function connected(fakeOptions: FakeS3Options = {}, conn: Partial<S3Connection> = {}) {
  const s = setup(fakeOptions, conn);
  await s.provider.connect();
  const project = (await s.provider.createProject('My Book')) as S3BookRef;
  return { ...s, project };
}

const keyOf = (project: ProjectRef, path: string, prefix = 'inkcomplete') => `${prefix ? `${prefix}/` : ''}${project.id}/${path}`;
const text = (fake: FakeS3, key: string) => new TextDecoder().decode(fake.objects.get(key)!.body);

/** Every PUT the fake saw carried a condition (constraint GC2). */
function everyPutConditional(fake: FakeS3) {
  for (const r of fake.requests.filter((r) => r.method === 'PUT')) {
    expect(r.headers['if-none-match'] === '*' || typeof r.headers['if-match'] === 'string', r.url).toBe(true);
  }
}

for (const conditionalDelete of [true, false]) {
  providerContract(
    `s3 (${conditionalDelete ? 'conditional delete' : 'no conditional delete'})`,
    async () => {
      // Small listing pages in one mode, so the contract's 250 files take several pages.
      const fake = createFakeS3({ conditionalDelete, pageSize: conditionalDelete ? 1000 : 40 });
      const make = () =>
        new S3Provider({
          connection: async () => ({ ...CONNECTION, conditionalDelete }),
          keys: async () => FAKE_S3_KEYS,
          fetch: fake.fetch,
          sleep: async () => {},
        });
      return {
        a: make(),
        b: make(),
        deleteProject: async (ref) => {
          for (const key of [...fake.objects.keys()]) if (key.startsWith(`inkcomplete/${ref.id}/`)) fake.objects.delete(key);
        },
        putRaw: async (ref, path, bytes) =>
          void fake.objects.set(`inkcomplete/${ref.id}/${path}`, { body: bytes.slice(), etag: `"raw-${crypto.randomUUID()}"`, modified: new Date().toISOString() }),
      };
    },
    { appData: true, contentRevisions: true },
  );
}

describe('S3Provider', () => {
  it('has the s3 id, no Drive duplicate handling, and is connected only with a connection and unlocked keys', async () => {
    const { provider, state } = setup();
    expect(provider.id).toBe('s3');
    expect('onDuplicate' in provider).toBe(false);
    expect(provider.isConnected()).toBe(false);
    expect(provider.hasToken()).toBe(false);
    await provider.connect();
    expect(provider.isConnected()).toBe(true);
    expect(provider.hasToken()).toBe(true);

    state.keys = null;
    await expect(provider.connect()).rejects.toBeInstanceOf(AuthRequiredError);
    expect(provider.isConnected()).toBe(false);
    state.keys = { ...FAKE_S3_KEYS };
    state.connection = null;
    await expect(provider.connect()).rejects.toBeInstanceOf(AuthRequiredError);
    expect(provider.hasToken()).toBe(false);
  });

  it('refresh() follows the keys being locked and unlocked', async () => {
    const { provider, state } = setup();
    await provider.connect();
    state.keys = null;
    await provider.refresh();
    expect(provider.isConnected()).toBe(false);
    state.keys = { ...FAKE_S3_KEYS };
    await provider.refresh();
    expect(provider.isConnected()).toBe(true);
  });

  it('while the keys are locked (or no storage is connected) every call throws AuthRequiredError and makes no request', async () => {
    const { fake, provider, project, state } = await connected();
    await provider.write(project, 'project.json', '{}', null);
    for (const lock of ['keys', 'connection'] as const) {
      if (lock === 'keys') state.keys = null;
      else {
        state.keys = { ...FAKE_S3_KEYS };
        state.connection = null;
      }
      const before = fake.requests.length;
      const calls: [string, () => Promise<unknown>][] = [
        ['listProjects', () => provider.listProjects()],
        ['createProject', () => provider.createProject('Other')],
        ['list', () => provider.list(project)],
        ['read', () => provider.read(project, 'project.json')],
        ['write', () => provider.write(project, 'project.json', 'x', null)],
        ['remove', () => provider.remove(project, 'project.json', 'rev')],
        ['readAppFile', () => provider.appData.readAppFile('settings.json')],
        ['writeAppFile', () => provider.appData.writeAppFile('settings.json', 'x', null)],
      ];
      for (const [name, call] of calls) await expect(call(), name).rejects.toBeInstanceOf(AuthRequiredError);
      expect(fake.requests.length).toBe(before);
      expect(provider.isConnected()).toBe(false);
    }
  });

  describe('createProject', () => {
    it('writes the marker first, with the title, and returns <slug>-<id6> with the bucket it is in', async () => {
      const { fake, provider } = setup();
      await provider.connect();
      const ref = await provider.createProject('The Salt Road', { bookId: 'k3v9q2m8x1ab' });
      expect(ref).toEqual({ id: 'the-salt-road-k3v9q2', title: 'The Salt Road', bucket: FAKE_S3_BUCKET, endpoint: FAKE_S3_ENDPOINT, prefix: 'inkcomplete' });
      expect([...fake.objects.keys()]).toEqual(['inkcomplete/the-salt-road-k3v9q2/.inkcomplete-book']);
      expect(JSON.parse(text(fake, 'inkcomplete/the-salt-road-k3v9q2/.inkcomplete-book'))).toMatchObject({ title: 'The Salt Road' });
      expect(fake.requests.filter((r) => r.method === 'PUT')[0]!.headers['if-none-match']).toBe('*');
    });

    it('without a book id, six random characters; two books with one title get two folders', async () => {
      const { provider } = setup();
      await provider.connect();
      const a = await provider.createProject('Twin');
      const b = await provider.createProject('Twin');
      expect(a.id).toMatch(/^twin-[a-z0-9]{6}$/);
      expect(b.id).not.toBe(a.id);
    });

    it('a retry after a lost answer finds the same folder; a folder holding another book gets -2', async () => {
      const { fake, provider } = setup();
      await provider.connect();
      fake.failAfterNext('network');
      await expect(provider.createProject('Lost', { bookId: 'abcdef123456' })).rejects.toBeInstanceOf(OfflineError);
      const ref = await provider.createProject('Lost', { bookId: 'abcdef123456' });
      expect(ref.id).toBe('lost-abcdef');
      expect([...fake.objects.keys()]).toEqual(['inkcomplete/lost-abcdef/.inkcomplete-book']);

      // The same folder, with this book's project.json: taken again. With another book's: a new folder.
      await provider.write(ref, 'project.json', JSON.stringify({ id: 'abcdef123456' }), null);
      expect((await provider.createProject('Lost', { bookId: 'abcdef123456' })).id).toBe('lost-abcdef');
      expect((await provider.createProject('Lost', { bookId: 'abcdefzzzzzz' })).id).toBe('lost-abcdef-2');
    });

    it('slugs: lower-case ASCII letters and digits, other runs a hyphen, at most 40 characters, "book" when nothing is left', () => {
      expect(slugOf('Tom’s "Big" Book: Part 2!')).toBe('tom-s-big-book-part-2');
      expect(slugOf('Élodie à la plage')).toBe('elodie-a-la-plage');
      expect(slugOf('東京物語')).toBe('book');
      expect(slugOf('  ')).toBe('book');
      expect(slugOf('a'.repeat(60))).toBe('a'.repeat(40));
      expect(slugOf(`${'a'.repeat(39)} b`)).toBe('a'.repeat(39));
    });
  });

  describe('listProjects', () => {
    it('lists folders under the prefix that hold a marker, with the marker’s title; skips the rest', async () => {
      const { fake, provider } = setup();
      await provider.connect();
      const a = await provider.createProject('First');
      const b = await provider.createProject('東京物語');
      await provider.appData.writeAppFile('settings.json', '{}', null);
      fake.objects.set('inkcomplete/stray/notes.txt', { body: new Uint8Array(), etag: '"x"', modified: new Date().toISOString() });
      fake.objects.set('elsewhere/book-abcdef/.inkcomplete-book', { body: new TextEncoder().encode('{"title":"Not here"}'), etag: '"y"', modified: new Date().toISOString() });
      fake.objects.set('inkcomplete/odd-abcdef/.inkcomplete-book', { body: new TextEncoder().encode('not json'), etag: '"z"', modified: new Date().toISOString() });
      const listed = await provider.listProjects();
      expect(listed.sort((x, y) => x.id.localeCompare(y.id))).toEqual(
        [a, b, { ...a, id: 'odd-abcdef', title: 'odd-abcdef' }].sort((x, y) => x.id.localeCompare(y.id)),
      );
      expect(b.title).toBe('東京物語');
    });

    it('an empty bucket has no books', async () => {
      const { provider } = setup();
      expect(await provider.listProjects()).toEqual([]);
    });
  });

  describe('list', () => {
    it('strips the book’s prefix and lists only the book format: no marker, unknown folders, deeper paths or stray names', async () => {
      const { fake, provider, project } = await connected();
      await provider.write(project, 'project.json', '{}', null);
      await provider.write(project, 'manuscript/a.md', 'a', null);
      await provider.write(project, 'notes/n1.md', 'n', null);
      const put = (path: string) => fake.objects.set(keyOf(project, path), { body: new Uint8Array(), etag: '"e"', modified: new Date().toISOString() });
      for (const p of ['pictures/x.md', 'manuscript/', 'manuscript/deep/a.md', 'manuscript/.DS_Store', 'manuscript/~a.md', 'readme.md', 'shares/s.md']) put(p);
      expect((await provider.list(project)).map((f) => f.path).sort()).toEqual(['manuscript/a.md', 'notes/n1.md', 'project.json']);
    });

    it('with an older build’s folder list, notes/ is not listed, read or written', async () => {
      const { fake, project, make } = await connected();
      const now = make();
      await now.write(project, 'notes/n1.md', 'n', null);
      await now.write(project, 'manuscript/a.md', 'a', null);
      const old = make({ folders: ['manuscript', 'bible', 'trash'] });
      expect((await old.list(project)).map((f) => f.path)).toEqual(['manuscript/a.md']);
      const before = fake.requests.length;
      await expect(old.read(project, 'notes/n1.md')).rejects.toThrow('Invalid path: "notes/n1.md"');
      await expect(old.write(project, 'notes/n2.md', 'x', null)).rejects.toThrow('Invalid path: "notes/n2.md"');
      await expect(old.remove(project, 'notes/n1.md', 'r')).rejects.toThrow('Invalid path: "notes/n1.md"');
      expect(fake.requests.length).toBe(before);
    });

    it('is complete over many pages, and a page that fails fails the whole listing', async () => {
      const { fake, provider, project } = await connected({ pageSize: 7 });
      for (let i = 0; i < 30; i++) await provider.write(project, `manuscript/s${i}.md`, `t${i}`, null);
      const lists = () => fake.requests.filter((r) => r.method === 'GET' && r.url.includes('list-type=2')).length;
      const before = lists();
      expect((await provider.list(project)).length).toBe(30);
      expect(lists() - before).toBe(5); // 31 keys with the marker, 7 a page

      // Page 2 refused (not retried) or failing for good (retried, then given up): no partial listing.
      for (const answer of [403, 500]) {
        const failing = make2(async (input, init) =>
          String(input).includes('continuation-token')
            ? new Response(`<Error><Code>${answer === 403 ? 'AccessDenied' : 'InternalError'}</Code></Error>`, { status: answer })
            : fake.fetch(input, init),
        );
        await expect(failing.list(project)).rejects.toBeInstanceOf(answer === 403 ? S3Error : OfflineError);
      }
    });

    it('an unreadable listing is waited out once or twice; the third in a row for a book needs attention (ruling)', async () => {
      const { fake, make, project } = await connected();
      let broken = true;
      const provider = make({
        fetch: async (input, init) => {
          const answer = await fake.fetch(input, init);
          if (!broken || !String(input).includes('list-type=2')) return answer;
          return new Response('<?xml version="1.0"?><ListBucketResult><KeyCount>5</KeyCount>', { status: 200 });
        },
      });
      const other = { ...project, id: 'another-book' };
      await expect(provider.list(project)).rejects.toBeInstanceOf(OfflineError);
      await expect(provider.list(project)).rejects.toBeInstanceOf(OfflineError);
      // Another book's count is its own.
      await expect(provider.list(other)).rejects.toBeInstanceOf(OfflineError);
      const third = await provider.list(project).catch((e: unknown) => e);
      expect(third).toBeInstanceOf(S3Error);
      expect((third as S3Error).message).toBe('The storage keeps sending a listing that cannot be read.');
      expect((third as S3Error).code).toBe('UnreadableListing');
      // It stays so until a listing can be read again, which starts the count afresh.
      await expect(provider.list(project)).rejects.toBeInstanceOf(S3Error);
      broken = false;
      await expect(provider.list(project)).resolves.toEqual([]);
      broken = true;
      await expect(provider.list(project)).rejects.toBeInstanceOf(OfflineError);
      // Offline (no answer at all) neither counts nor resets.
      broken = false;
      fake.setOffline(true);
      await expect(provider.list(project)).rejects.toBeInstanceOf(OfflineError);
      fake.setOffline(false);
      broken = true;
      await expect(provider.list(project)).rejects.toBeInstanceOf(OfflineError);
      await expect(provider.list(project)).rejects.toBeInstanceOf(S3Error);
    });

    it('the unreadable-listing count starts afresh when the connection changes (review M10)', async () => {
      const { fake, make, project, state } = await connected();
      const provider = make({
        fetch: async (input, init) => {
          const answer = await fake.fetch(input, init);
          if (!String(input).includes('list-type=2')) return answer;
          return new Response('<?xml version="1.0"?><ListBucketResult><KeyCount>5</KeyCount>', { status: 200 });
        },
      });
      await expect(provider.list(project)).rejects.toBeInstanceOf(OfflineError);
      await expect(provider.list(project)).rejects.toBeInstanceOf(OfflineError);
      state.connection = { ...state.connection!, region: 'fake-region-2' };
      await expect(provider.list(project)).rejects.toBeInstanceOf(OfflineError);
      await expect(provider.list(project)).rejects.toBeInstanceOf(OfflineError);
      await expect(provider.list(project)).rejects.toBeInstanceOf(S3Error);
    });

    it('keys that need encoding: a folder in the bucket with spaces, a plus and non-ASCII letters', async () => {
      const prefix = 'My books+ é/2026 drafts';
      const { fake, provider, project } = await connected({ pageSize: 2 }, { prefix });
      await provider.write(project, 'manuscript/a.md', 'one', null);
      await provider.write(project, 'manuscript/b.md', 'two', null);
      await provider.write(project, 'project.json', '{}', null);
      expect(fake.objects.has(`${prefix}/${project.id}/manuscript/a.md`)).toBe(true);
      expect((await provider.list(project)).map((f) => f.path).sort()).toEqual(['manuscript/a.md', 'manuscript/b.md', 'project.json']);
      expect((await provider.read(project, 'manuscript/b.md')).text).toBe('two');
      expect((await provider.listProjects()).map((p) => p.id)).toEqual([project.id]);
    });

    it('a key written in this session that a lagging listing leaves out is confirmed with a HEAD, not dropped', async () => {
      const hidden = new Set<string>();
      const s = setup({}, {}, (fake) => async (input, init) => {
        const response = await fake.fetch(input, init);
        if (!String(input).includes('list-type=2') || !hidden.size) return response;
        let xml = (await response.text()).replace(/<KeyCount>\d+<\/KeyCount>/, '');
        for (const key of hidden) xml = xml.replace(new RegExp(`<Contents><Key>${key.replace(/[/.]/g, (c) => (c === '/' ? '%2F' : '\\.'))}</Key>.*?</Contents>`), '');
        return new Response(xml, { status: response.status, headers: response.headers });
      });
      await s.provider.connect();
      const project = await s.provider.createProject('Lag');
      const { revision } = await s.provider.write(project, 'manuscript/new.md', 'fresh', null);
      hidden.add(keyOf(project, 'manuscript/new.md'));
      expect(await s.provider.list(project)).toEqual([expect.objectContaining({ path: 'manuscript/new.md', revision })]);
      // Gone for real (another device deleted it): dropped, and no longer asked about.
      s.fake.objects.delete(keyOf(project, 'manuscript/new.md'));
      expect(await s.provider.list(project)).toEqual([]);
      const heads = s.fake.requests.filter((r) => r.method === 'HEAD').length;
      expect(await s.provider.list(project)).toEqual([]);
      expect(s.fake.requests.filter((r) => r.method === 'HEAD').length).toBe(heads);
    });
  });

  describe('picture files (step 7)', () => {
    const JPG = 'images/k3v9q2m8x1ab.jpg';
    const bytes = () => Uint8Array.from({ length: 512 }, (_, i) => (i * 167 + 13) & 0xff);

    it('are stored as sent, with their content type, by a conditional PUT; the revision is the ETag', async () => {
      const { fake, provider, project } = await connected();
      const { revision } = await provider.writeBytes(project, JPG, bytes(), 'image/jpeg', null);
      const stored = fake.objects.get(keyOf(project, JPG))!;
      expect(stored.body).toEqual(bytes());
      expect(stored.contentType).toBe('image/jpeg');
      expect(`"${revision}"`).toBe(stored.etag);
      await provider.writeBytes(project, 'trash/p4w8r2n6y0cd.png', bytes(), 'image/png', null);
      expect(fake.objects.get(keyOf(project, 'trash/p4w8r2n6y0cd.png'))!.contentType).toBe('image/png');
      everyPutConditional(fake);
    });

    it('a refused picture (too big, wrong type, not a picture path) sends nothing', async () => {
      const { fake, provider, project } = await connected();
      const before = fake.requests.length;
      await expect(provider.writeBytes(project, JPG, new Uint8Array(4_000_001), 'image/jpeg', null)).rejects.toThrow('at most 4,000,000 bytes');
      await expect(provider.writeBytes(project, JPG, bytes(), 'image/png', null)).rejects.toThrow('image/jpeg');
      await expect(provider.writeBytes(project, 'images/a.md', bytes(), 'image/jpeg', null)).rejects.toThrow('Not a picture file');
      await expect(provider.readBytes(project, 'manuscript/a.md')).rejects.toThrow('Not a picture file');
      await expect(provider.read(project, JPG)).rejects.toThrow('Not a text file');
      await expect(provider.write(project, JPG, 'x', null)).rejects.toThrow('Not a text file');
      await expect(provider.write(project, 'images/a.md', 'x', null)).rejects.toThrow('Invalid path');
      expect(fake.requests.length).toBe(before);
    });

    it('a lost answer after the bytes landed: a retry of the create is a conflict, never an overwrite; offline sends nothing stored', async () => {
      const { fake, provider, project } = await connected();
      fake.failAfterNext('network');
      await expect(provider.writeBytes(project, JPG, bytes(), 'image/jpeg', null)).rejects.toBeInstanceOf(OfflineError);
      expect(fake.objects.get(keyOf(project, JPG))!.body).toEqual(bytes());
      // The written path is known: the next listing shows it even if the storage lists late.
      expect((await provider.list(project)).map((f) => f.path)).toEqual([JPG]);
      await expect(provider.writeBytes(project, JPG, new Uint8Array([1]), 'image/jpeg', null)).rejects.toBeInstanceOf(ConflictError);
      expect((await provider.readBytes(project, JPG)).bytes).toEqual(bytes());
      fake.setOffline(true);
      await expect(provider.writeBytes(project, 'images/p4w8r2n6y0cd.png', bytes(), 'image/png', null)).rejects.toBeInstanceOf(OfflineError);
      await expect(provider.readBytes(project, JPG)).rejects.toBeInstanceOf(OfflineError);
      fake.setOffline(false);
      expect(fake.objects.has(keyOf(project, 'images/p4w8r2n6y0cd.png'))).toBe(false);
    });

    it('a replace of a picture deleted meanwhile is a conflict and creates nothing', async () => {
      const { fake, provider, project } = await connected();
      const { revision } = await provider.writeBytes(project, JPG, bytes(), 'image/jpeg', null);
      fake.objects.delete(keyOf(project, JPG));
      await expect(provider.writeBytes(project, JPG, new Uint8Array([1]), 'image/jpeg', revision)).rejects.toBeInstanceOf(ConflictError);
      expect(fake.objects.has(keyOf(project, JPG))).toBe(false);
    });

    it('an older build (no images/ in its folder list) neither lists nor touches picture files, and its text keeps working', async () => {
      const { fake, project, make } = await connected();
      const now = make();
      await now.write(project, 'manuscript/a.md', 'a', null);
      await now.writeBytes(project, JPG, bytes(), 'image/jpeg', null);
      await now.writeBytes(project, 'trash/p4w8r2n6y0cd.png', bytes(), 'image/png', null);
      const pictures = () => [...fake.objects].filter(([k]) => /\.(jpg|png)$/.test(k)).map(([k, o]) => [k, o.etag, [...o.body].join()]);
      const before = pictures();
      const old = make({ folders: ['manuscript', 'bible', 'trash', 'notes'] });
      expect((await old.list(project)).map((f) => f.path)).toEqual(['manuscript/a.md']);
      const sent = fake.requests.length;
      await expect(old.readBytes(project, JPG)).rejects.toThrow('Invalid path');
      await expect(old.writeBytes(project, 'images/new0new0new0.jpg', bytes(), 'image/jpeg', null)).rejects.toThrow('Invalid path');
      await expect(old.remove(project, JPG, 'r')).rejects.toThrow('Invalid path');
      expect(fake.requests.length).toBe(sent);
      const { revision } = await old.read(project, 'manuscript/a.md');
      await old.write(project, 'manuscript/a.md', 'a2', revision);
      await old.write(project, 'trash/b.md', 'b', null);
      expect(pictures()).toEqual(before);
      expect((await now.list(project)).map((f) => f.path).sort()).toEqual(['manuscript/a.md', 'trash/b.md', 'trash/p4w8r2n6y0cd.png', JPG].sort());
    });
  });

  describe('the book folder gone (the marker deleted)', () => {
    it('every call throws RemoteGoneError; the marker seen in the last 60 s is trusted, then asked again', async () => {
      const { fake, provider, project, state } = await connected();
      await provider.write(project, 'manuscript/a.md', 'a', null);
      await provider.list(project);
      const heads = () => fake.requests.filter((r) => r.method === 'HEAD' && r.url.endsWith('.inkcomplete-book')).length;
      const before = heads();
      await provider.read(project, 'manuscript/a.md');
      expect(heads()).toBe(before); // trusted: listed just now
      state.now += 61_000;
      await provider.read(project, 'manuscript/a.md');
      expect(heads()).toBe(before + 1);

      fake.objects.delete(keyOf(project, '.inkcomplete-book'));
      await expect(provider.list(project)).rejects.toBeInstanceOf(RemoteGoneError);
      await expect(provider.read(project, 'manuscript/a.md')).rejects.toBeInstanceOf(RemoteGoneError);
      await expect(provider.write(project, 'manuscript/b.md', 'b', null)).rejects.toBeInstanceOf(RemoteGoneError);
      await expect(provider.remove(project, 'manuscript/a.md', 'r')).rejects.toBeInstanceOf(RemoteGoneError);
      expect(fake.objects.has(keyOf(project, 'manuscript/b.md'))).toBe(false);
    });

    it('a stale update or a missing file looks again at the marker even while it is trusted', async () => {
      const { fake, provider, project } = await connected();
      const { revision } = await provider.write(project, 'manuscript/a.md', 'a', null);
      await provider.list(project);
      for (const key of [...fake.objects.keys()]) fake.objects.delete(key);
      await expect(provider.write(project, 'manuscript/a.md', 'b', revision)).rejects.toBeInstanceOf(RemoteGoneError);
      fake.objects.set(keyOf(project, '.inkcomplete-book'), { body: new TextEncoder().encode('{}'), etag: '"m"', modified: new Date().toISOString() });
      await provider.list(project);
      fake.objects.delete(keyOf(project, '.inkcomplete-book'));
      await expect(provider.read(project, 'manuscript/zz.md')).rejects.toBeInstanceOf(RemoteGoneError);
    });
  });

  it('a book linked to another bucket, endpoint or folder says so and makes no request', async () => {
    const { fake, provider, project } = await connected();
    const before = fake.requests.length;
    const cases: [Partial<S3BookRef>, string][] = [
      [{ bucket: 'old-bucket' }, 'This book is kept in another bucket (old-bucket). To keep saving there, remove the storage keys in Settings and enter that storage’s keys, or stop syncing. Your copy on this device is safe.'],
      // Same bucket name, so the bucket alone would name the connected one (review M9): the folder, or the address, is named too.
      [{ prefix: 'books' }, `This book is kept in another folder (${project.bucket} / books). To keep saving there, remove the storage keys in Settings and enter that storage’s keys, or stop syncing. Your copy on this device is safe.`],
      [{ prefix: '' }, `This book is kept in another folder (${project.bucket} / the bucket’s top level). To keep saving there, remove the storage keys in Settings and enter that storage’s keys, or stop syncing. Your copy on this device is safe.`],
      [{ endpoint: 'https://s3.example.org' }, `This book is kept in another storage (s3.example.org / ${project.bucket}). To keep saving there, remove the storage keys in Settings and enter that storage’s keys, or stop syncing. Your copy on this device is safe.`],
    ];
    for (const [other, sentence] of cases) {
      const ref = { ...project, ...other };
      for (const call of [() => provider.list(ref), () => provider.read(ref, 'project.json'), () => provider.write(ref, 'project.json', 'x', null), () => provider.remove(ref, 'project.json', 'r')]) {
        const error = await call().catch((e: unknown) => e);
        expect(error).toBeInstanceOf(OtherBucketError);
        expect(error).toBeInstanceOf(S3Error);
        expect((error as Error).message).toBe(sentence);
      }
    }
    expect(fake.requests.length).toBe(before);
  });

  it('the same address written another way is the same storage (review M4a-5)', async () => {
    const { provider, project } = await connected();
    const host = new URL(FAKE_S3_ENDPOINT).host;
    for (const endpoint of [`https://${host.toUpperCase()}/`, `https://${host}:443`, `https://${host}.`]) {
      await expect(provider.list({ ...project, endpoint } as typeof project), endpoint).resolves.toBeDefined();
    }
  });

  it('refuses paths outside the book format with a plain error and no request', async () => {
    const { fake, provider, project } = await connected();
    const before = fake.requests.length;
    for (const path of ['.inkcomplete-book', '../other/project.json', 'manuscript/a/b.md', 'pictures/a.md', 'manuscript/.hidden.md', 'manuscript/a.txt', '']) {
      await expect(provider.write(project, path, 'x', null)).rejects.toThrow(`Invalid path: ${JSON.stringify(path)}`);
      await expect(provider.read(project, path)).rejects.toThrow('Invalid path');
      await expect(provider.remove(project, path, 'r')).rejects.toThrow('Invalid path');
    }
    for (const id of ['../x', 'a/b', '.inkcomplete', '']) {
      await expect(provider.list({ ...project, id })).rejects.toBeInstanceOf(RemoteGoneError);
    }
    expect(fake.requests.length).toBe(before);
  });

  it('conditional writes: a 412 is ConflictError, never a retry that overwrites; every PUT has a condition', async () => {
    const { fake, provider, project, make } = await connected();
    const other = make();
    const first = await provider.write(project, 'manuscript/a.md', 'from A', null);
    await expect(other.write(project, 'manuscript/a.md', 'from B', null)).rejects.toBeInstanceOf(ConflictError);
    await other.write(project, 'manuscript/a.md', 'B again', first.revision);
    await expect(provider.write(project, 'manuscript/a.md', 'A stale', first.revision)).rejects.toBeInstanceOf(ConflictError);
    expect(text(fake, keyOf(project, 'manuscript/a.md'))).toBe('B again');
    // A 5xx is retried; a retry of a create that had landed answers 412: a conflict, not a success.
    fake.failAfterNext({ status: 503, code: 'SlowDown' });
    await expect(provider.write(project, 'manuscript/c.md', 'landed', null)).rejects.toBeInstanceOf(ConflictError);
    expect(text(fake, keyOf(project, 'manuscript/c.md'))).toBe('landed');
    everyPutConditional(fake);
  });

  it('without conditional delete: remove reads the ETag first and deletes only when it matches', async () => {
    const { fake, provider, project, make } = await connected({ conditionalDelete: false });
    const w1 = await provider.write(project, 'trash/x.md', 'x', null);
    await make().write(project, 'trash/x.md', 'newer', w1.revision);
    fake.requests.length = 0;
    await expect(provider.remove(project, 'trash/x.md', w1.revision)).rejects.toBeInstanceOf(ConflictError);
    expect(fake.requests.map((r) => r.method)).toEqual(['HEAD']);
    const { revision } = await provider.read(project, 'trash/x.md');
    fake.requests.length = 0;
    await provider.remove(project, 'trash/x.md', revision);
    expect(fake.requests.map((r) => r.method)).toEqual(['HEAD', 'DELETE']);
    expect(fake.objects.has(keyOf(project, 'trash/x.md'))).toBe(false);
  });

  it('with conditional delete: one DELETE carrying If-Match', async () => {
    const { fake, provider, project } = await connected();
    const { revision } = await provider.write(project, 'trash/x.md', 'x', null);
    fake.requests.length = 0;
    await provider.remove(project, 'trash/x.md', revision);
    expect(fake.requests.map((r) => [r.method, r.headers['if-match']])).toEqual([['DELETE', `"${revision}"`]]);
  });

  it('a write cut off on the way leaves the old text: the storage refuses a body that does not match its signed hash', async () => {
    let cut = false;
    const s = setup({}, {}, (fake) => async (input, init) => {
      if (cut && init?.method === 'PUT') {
        const body = init.body as Uint8Array;
        return fake.fetch(input, { ...init, body: body.slice(0, Math.floor(body.length / 2)) });
      }
      return fake.fetch(input, init);
    });
    await s.provider.connect();
    const project = await s.provider.createProject('Cut');
    const { revision } = await s.provider.write(project, 'manuscript/a.md', 'The whole first version.', null);
    cut = true;
    await expect(s.provider.write(project, 'manuscript/a.md', 'A second version, cut off half way.', revision)).rejects.toBeInstanceOf(S3Error);
    expect(text(s.fake, keyOf(project, 'manuscript/a.md'))).toBe('The whole first version.');
  });

  it('app files live in <folder>/.inkcomplete/, are written conditionally, and are not a book', async () => {
    const { fake, provider } = setup();
    await provider.connect();
    const w = await provider.appData.writeAppFile('vault.json', '{"v":1}', null);
    expect(fake.objects.has('inkcomplete/.inkcomplete/vault.json')).toBe(true);
    await expect(provider.appData.writeAppFile('vault.json', 'x', null)).rejects.toBeInstanceOf(ConflictError);
    await provider.appData.writeAppFile('vault.json', '{"v":2}', w.revision);
    expect(await provider.appData.readAppFile('vault.json')).toEqual({ text: '{"v":2}', revision: expect.any(String) });
    await expect(provider.appData.readAppFile('probe.json')).rejects.toThrow('Invalid app file');
    expect(await provider.listProjects()).toEqual([]);
    everyPutConditional(fake);
  });

  it('never writes outside the folder in the bucket', async () => {
    const { fake, provider, project } = await connected();
    await provider.write(project, 'project.json', '{}', null);
    await provider.appData.writeAppFile('settings.json', '{}', null);
    for (const key of fake.objects.keys()) expect(key.startsWith('inkcomplete/')).toBe(true);
  });

  it('a read of a missing file is FileMissingError while the book is there', async () => {
    const { provider, project } = await connected();
    await expect(provider.read(project, 'manuscript/none.md')).rejects.toBeInstanceOf(FileMissingError);
  });

  it('the secret and the access key id never appear in an error, its properties or the console', async () => {
    const log = vi.spyOn(console, 'error');
    const warn = vi.spyOn(console, 'warn');
    const info = vi.spyOn(console, 'log');
    const { fake, provider, project, state } = await connected();
    const errors: unknown[] = [];
    state.keys = { accessKeyId: 'AKIDWRONGWRONGWRONG', secretAccessKey: 'wrong-secret-not-real' };
    errors.push(await provider.list(project).catch((e: unknown) => e));
    state.keys = { ...FAKE_S3_KEYS };
    fake.failNext({ status: 403, code: 'SignatureDoesNotMatch' });
    errors.push(await provider.read(project, 'project.json').catch((e: unknown) => e));
    fake.failNext({ status: 403, code: 'AccessDenied' });
    errors.push(await provider.write(project, 'project.json', 'x', null).catch((e: unknown) => e));
    fake.failNext('network');
    errors.push(await provider.listProjects().catch((e: unknown) => e));
    errors.push(await provider.list({ ...project, bucket: 'other' } as ProjectRef).catch((e: unknown) => e));
    expect(errors.filter((e) => e instanceof S3Error)).toHaveLength(4);
    const secrets = [FAKE_S3_KEYS.secretAccessKey, FAKE_S3_KEYS.accessKeyId, 'wrong-secret-not-real', 'AKIDWRONGWRONGWRONG', 'Signature=', 'AWS4-HMAC'];
    for (const e of errors) {
      const all = [String(e), (e as Error).stack ?? '', JSON.stringify(e), ...Object.values(e as object).map(String)].join('\n');
      for (const s of secrets) expect(all).not.toContain(s);
    }
    const said = [...log.mock.calls, ...warn.mock.calls, ...info.mock.calls].flat().map(String).join('\n');
    for (const s of secrets) expect(said).not.toContain(s);
    expect(JSON.stringify(provider)).not.toContain(FAKE_S3_KEYS.secretAccessKey);
  });

  it('a large book: 600 files list in one request, and a pass over it lists once', async () => {
    const { fake, provider, project } = await connected();
    for (let i = 0; i < 600; i++) fake.objects.set(keyOf(project, `manuscript/s${i}.md`), { body: new Uint8Array(), etag: `"e${i}"`, modified: new Date().toISOString() });
    fake.requests.length = 0;
    expect((await provider.list(project)).length).toBe(600);
    expect(fake.requests.length).toBe(1);
  });
});

/** A provider over `fake` whose requests go through `fetchImpl`. */
function make2(fetchImpl: typeof fetch): S3Provider {
  return new S3Provider({ connection: async () => CONNECTION, keys: async () => FAKE_S3_KEYS, fetch: fetchImpl, sleep: async () => {} });
}
