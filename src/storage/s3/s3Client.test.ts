import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  S3Error,
  UnreadableListingError,
  S3_TEXT,
  bareEtag,
  createS3Client,
  explainConnectFailure,
  normaliseEndpoint,
  parseListingPage,
  probeRefusal,
  type S3ClientOptions,
  type S3Config,
} from './s3Client';
import { AuthRequiredError, ConflictError, MAX_PICTURE_BYTES, OfflineError, PictureTooLargeError } from '../types';
import {
  FAKE_S3_BUCKET,
  FAKE_S3_ENDPOINT,
  FAKE_S3_KEYS,
  FAKE_S3_REGION,
  createFakeS3,
  type FakeS3,
  type FakeS3Options,
} from '../testing/fakeS3';

afterEach(() => vi.restoreAllMocks());

const CONFIG: S3Config = {
  endpoint: FAKE_S3_ENDPOINT,
  region: FAKE_S3_REGION,
  bucket: FAKE_S3_BUCKET,
  prefix: 'inkcomplete',
  pathStyle: true,
};

function setup(fakeOptions: FakeS3Options = {}, over: Partial<Omit<S3ClientOptions, 'config'>> & { config?: Partial<S3Config> } = {}) {
  const fake = createFakeS3(fakeOptions);
  const sleeps: number[] = [];
  const client = createS3Client({
    keys: async () => FAKE_S3_KEYS,
    fetch: fake.fetch,
    sleep: async (ms) => void sleeps.push(ms),
    ...over,
    config: { ...CONFIG, ...over.config },
  });
  return { fake, client, sleeps };
}

const text = (fake: FakeS3, key: string) => {
  const o = fake.objects.get(key);
  return o ? new TextDecoder('utf-8', { ignoreBOM: true }).decode(o.body) : undefined;
};

/** Every PUT the fake saw carried a condition. */
const everyPutConditional = (fake: FakeS3) =>
  fake.requests.filter((r) => r.method === 'PUT').every((r) => r.headers['if-none-match'] === '*' || !!r.headers['if-match']);

describe('each call against the fake', () => {
  it('put creates, get and head read it back, del removes it', async () => {
    const { fake, client } = setup();
    const { etag } = await client.put('inkcomplete/book/project.json', '{"a":1}', { ifNoneMatch: true });
    expect(etag).toBe(bareEtag(await fake.etagOf('{"a":1}')));
    expect(etag).not.toMatch(/"/);
    expect(await client.get('inkcomplete/book/project.json')).toEqual({ text: '{"a":1}', etag });
    const head = await client.head('inkcomplete/book/project.json');
    expect(head?.etag).toBe(etag);
    expect(head?.modified).toMatch(/^\d{4}-\d\d-\d\dT/);
    await client.del('inkcomplete/book/project.json', etag);
    expect(fake.objects.size).toBe(0);
    expect(await client.get('inkcomplete/book/project.json')).toBeNull();
    expect(await client.head('inkcomplete/book/project.json')).toBeNull();
  });

  it('put with the right ETag replaces; the same bytes keep their ETag (a content hash)', async () => {
    const { client } = setup();
    const first = await client.put('k.md', 'one', { ifNoneMatch: true });
    const second = await client.put('k.md', 'two', { ifMatch: first.etag });
    expect(second.etag).not.toBe(first.etag);
    const third = await client.put('k.md', 'two', { ifMatch: second.etag });
    expect(third.etag).toBe(second.etag);
    expect((await client.get('k.md'))?.text).toBe('two');
  });

  it('every PUT carries a condition and the body as UTF-8 text/plain', async () => {
    const { fake, client } = setup();
    const { etag } = await client.put('k.md', 'x', { ifNoneMatch: true });
    await client.put('k.md', 'y', { ifMatch: etag });
    const puts = fake.requests.filter((r) => r.method === 'PUT');
    expect(puts.map((r) => [r.headers['if-none-match'], r.headers['if-match']])).toEqual([
      ['*', undefined],
      [undefined, `"${etag}"`],
    ]);
    expect(puts.every((r) => r.headers['content-type'] === 'text/plain; charset=utf-8')).toBe(true);
  });

  it('text goes and comes back byte for byte: CRLF, NFD, emoji, a BOM, empty', async () => {
    const { fake, client } = setup();
    const samples = ['line one\r\nline two\r\n', 'Café', 'Dragons 🐉 here', '﻿with a BOM', ''];
    for (const [i, sample] of samples.entries()) {
      await client.put(`s/${i}.md`, sample, { ifNoneMatch: true });
      expect(Array.from(fake.objects.get(`s/${i}.md`)!.body)).toEqual(Array.from(new TextEncoder().encode(sample)));
      expect((await client.get(`s/${i}.md`))?.text).toBe(sample);
    }
  });

  it('every request is made with no-store, no credentials, manual redirects, no referrer, and without a host header', async () => {
    const fake = createFakeS3();
    const inits: RequestInit[] = [];
    const client = createS3Client({
      config: CONFIG,
      keys: async () => FAKE_S3_KEYS,
      fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
        inits.push(init!);
        return fake.fetch(input, init);
      }) as typeof fetch,
    });
    await client.put('k.md', 'x', { ifNoneMatch: true });
    await client.get('k.md');
    await client.list('');
    expect(inits).toHaveLength(3);
    for (const init of inits) {
      expect(init).toMatchObject({ cache: 'no-store', credentials: 'omit', redirect: 'manual', referrerPolicy: 'no-referrer' });
      expect(Object.keys(init.headers as Record<string, string>)).not.toContain('host');
      expect(init.signal).toBeInstanceOf(AbortSignal);
    }
  });

  it('the fake refuses an unsigned request and one signed with other keys', async () => {
    const fake = createFakeS3();
    const unsigned = await fake.fetch(`${FAKE_S3_ENDPOINT}/${FAKE_S3_BUCKET}/k.md`, { method: 'PUT', body: 'x' });
    expect(unsigned.status).toBe(403);
    const { client } = setup({}, { keys: async () => ({ accessKeyId: FAKE_S3_KEYS.accessKeyId, secretAccessKey: 'test-secret-wrong' }) });
    await expect(client.put('k.md', 'x', { ifNoneMatch: true })).rejects.toMatchObject({ status: 403, code: 'SignatureDoesNotMatch' });
  });
});

describe('picture bytes (step 7)', () => {
  const every = () => Uint8Array.from({ length: 512 }, (_, i) => (i * 167 + 13) & 0xff);

  it('putBytes sends the bytes as they are with the content type, signed and conditional; getBytes reads them back', async () => {
    const { fake, client } = setup();
    const { etag } = await client.putBytes('inkcomplete/b/images/a.jpg', every(), 'image/jpeg', { ifNoneMatch: true });
    expect(fake.objects.get('inkcomplete/b/images/a.jpg')!.body).toEqual(every());
    expect(fake.objects.get('inkcomplete/b/images/a.jpg')!.contentType).toBe('image/jpeg');
    expect(etag).toBe((await fake.etagOf(every())).slice(1, -1));
    const put = fake.requests.find((r) => r.method === 'PUT')!;
    expect(put.headers['content-type']).toBe('image/jpeg');
    expect(put.headers['if-none-match']).toBe('*');
    expect(put.headers.authorization).toMatch(/SignedHeaders=[a-z0-9;-]*content-type/);
    expect(await client.getBytes('inkcomplete/b/images/a.jpg')).toEqual({ bytes: every(), etag });
    expect(await client.getBytes('inkcomplete/b/images/missing.jpg')).toBeNull();
  });

  it('putBytes keeps the conditions of put: 412 on a create over a file or a wrong ETag, a replace of a missing key creates nothing', async () => {
    const { fake, client } = setup();
    const { etag } = await client.putBytes('k.png', every(), 'image/png', { ifNoneMatch: true });
    await expect(client.putBytes('k.png', new Uint8Array([1]), 'image/png', { ifNoneMatch: true })).rejects.toBeInstanceOf(ConflictError);
    await expect(client.putBytes('k.png', new Uint8Array([1]), 'image/png', { ifMatch: `${etag}0` })).rejects.toBeInstanceOf(ConflictError);
    await expect(client.putBytes('gone.png', new Uint8Array([1]), 'image/png', { ifMatch: etag })).rejects.toBeInstanceOf(ConflictError);
    expect(fake.objects.has('gone.png')).toBe(false);
    await client.putBytes('k.png', new Uint8Array([1]), 'image/png', { ifMatch: etag });
    expect(fake.objects.get('k.png')!.body).toEqual(new Uint8Array([1]));
    expect(everyPutConditional(fake)).toBe(true);
  });

  it('a byte transfer has 30 s plus 1 s per 20 kB begun (F4); a read of bytes allows for the largest picture; text keeps its 30 s', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const { fake, client } = setup();
      const outcome = async (run: () => Promise<unknown>, at: number): Promise<string> => {
        let state = 'pending';
        const sent = fake.requests.length;
        run().then(
          () => (state = 'answered'),
          (e: unknown) => (state = e instanceof OfflineError ? 'timed out' : 'other'),
        );
        // The clock starts once the request is signed and sent.
        while (fake.requests.length === sent) await new Promise((resolve) => setImmediate(resolve));
        await vi.advanceTimersByTimeAsync(at - 1);
        const before = state;
        await vi.advanceTimersByTimeAsync(1);
        return `${before} → ${state}`;
      };
      fake.failNext('hang');
      expect(await outcome(() => client.putBytes('a.jpg', new Uint8Array(40_001), 'image/jpeg', { ifNoneMatch: true }), 33_000)).toBe('pending → timed out');
      fake.failNext('hang');
      expect(await outcome(() => client.getBytes('a.jpg'), 30_000 + (MAX_PICTURE_BYTES / 20_000) * 1000)).toBe('pending → timed out');
      fake.failNext('hang');
      expect(await outcome(() => client.get('a.md'), 30_000)).toBe('pending → timed out');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('getBytes refuses more than the most bytes a picture may have (I-2)', () => {
  /** A fetch that answers every GET with `size` bytes, streamed in 64 kB chunks, counting what was pulled from the body. */
  function bigAnswer(size: number, contentLength: boolean) {
    const fake = createFakeS3();
    const seen = { pulled: 0, cancelled: false };
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if ((init?.method ?? 'GET') !== 'GET') return fake.fetch(input, init);
      let sent = 0;
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          if (sent >= size) return controller.close();
          const n = Math.min(65_536, size - sent);
          sent += n;
          seen.pulled = sent;
          controller.enqueue(new Uint8Array(n));
        },
        cancel() {
          seen.cancelled = true;
        },
      });
      const headers: Record<string, string> = { etag: '"abc"' };
      if (contentLength) headers['content-length'] = String(size);
      return new Response(body, { status: 200, headers });
    }) as typeof fetch;
    const client = createS3Client({ keys: async () => FAKE_S3_KEYS, fetch: fetchImpl, sleep: async () => {}, config: CONFIG });
    return { client, seen };
  }

  it('by Content-Length, before reading the body', async () => {
    const { client, seen } = bigAnswer(60_000_000, true);
    const error = await client.getBytes('inkcomplete/b/images/k3v9q2m8x1ab.jpg').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(PictureTooLargeError);
    expect((error as PictureTooLargeError).size).toBe(60_000_000);
    expect(seen.pulled).toBeLessThan(1_000_000);
  });

  it('without Content-Length, as soon as the body passes the limit', async () => {
    const { client, seen } = bigAnswer(60_000_000, false);
    const error = await client.getBytes('inkcomplete/b/images/k3v9q2m8x1ab.jpg').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(PictureTooLargeError);
    expect((error as PictureTooLargeError).size).toBeGreaterThan(MAX_PICTURE_BYTES);
    expect(seen.pulled).toBeLessThan(MAX_PICTURE_BYTES + 200_000);
    expect(seen.cancelled).toBe(true);
  });

  it('exactly the most bytes are read whole', async () => {
    const { client } = bigAnswer(MAX_PICTURE_BYTES, false);
    expect((await client.getBytes('inkcomplete/b/images/k3v9q2m8x1ab.jpg'))!.bytes.byteLength).toBe(MAX_PICTURE_BYTES);
  });
});

describe('list', () => {
  it('follows every continuation token: three pages give everything', async () => {
    const { fake, client } = setup({ pageSize: 2 });
    for (const n of [1, 2, 3, 4, 5, 6]) await client.put(`inkcomplete/b/scenes/${n}.md`, `scene ${n}`, { ifNoneMatch: true });
    const { objects } = await client.list('inkcomplete/b/');
    expect(objects.map((o) => o.key)).toEqual([1, 2, 3, 4, 5, 6].map((n) => `inkcomplete/b/scenes/${n}.md`));
    expect(objects[0].etag).toBe(bareEtag(await fake.etagOf('scene 1')));
    expect(objects[0].modified).toMatch(/^\d{4}-\d\d-\d\dT/);
    const listRequests = fake.requests.filter((r) => r.method === 'GET' && r.url.includes('list-type=2'));
    expect(listRequests).toHaveLength(3);
    expect(listRequests[1].url).toContain('continuation-token=');
  });

  it('a page that fails fails the whole listing (never a partial one)', async () => {
    const fake = createFakeS3({ pageSize: 2 });
    let lists = 0;
    const client = createS3Client({
      config: CONFIG,
      keys: async () => FAKE_S3_KEYS,
      sleep: async () => undefined,
      fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input).includes('list-type=2') && ++lists === 2) fake.failNext({ status: 403, code: 'AccessDenied' });
        return fake.fetch(input, init);
      }) as typeof fetch,
    });
    for (const n of [1, 2, 3, 4, 5]) await client.put(`p/${n}.md`, 'x', { ifNoneMatch: true });
    await expect(client.list('p/')).rejects.toBeInstanceOf(S3Error);
    expect(lists).toBe(2);
    expect((await client.list('p/')).objects).toHaveLength(5);
  });

  it('with a delimiter gives the folders one level down', async () => {
    const { client } = setup();
    for (const key of ['ink/a-1/.inkcomplete-book', 'ink/a-1/project.json', 'ink/b-2/project.json', 'ink/.inkcomplete/settings.json', 'ink/top.md']) {
      await client.put(key, 'x', { ifNoneMatch: true });
    }
    const { objects, folders } = await client.list('ink/', '/');
    expect(folders).toEqual(['ink/.inkcomplete/', 'ink/a-1/', 'ink/b-2/']);
    expect(objects.map((o) => o.key)).toEqual(['ink/top.md']);
  });

  it('keys with spaces, plus signs, percent signs and non-ASCII come back as they are', async () => {
    const { client } = setup({ pageSize: 2 });
    const keys = ['my books/a+b.md', 'my books/100% done.md', 'my books/Café ሴ.md'];
    for (const key of keys) await client.put(key, 'x', { ifNoneMatch: true });
    const { objects } = await client.list('my books/');
    expect(objects.map((o) => o.key).sort()).toEqual([...keys].sort());
  });
});


/** A listing body, as Amazon orders it (IsTruncated before Contents). */
function listingXml(parts: { contents?: string[]; extra?: string; truncated?: boolean; keyCount?: number } = {}): string {
  const contents = parts.contents ?? ['a.md', 'b.md', 'c.md'].map((k) => `<Contents><Key>p%2F${k}</Key><LastModified>2026-12-07T10:00:00.000Z</LastModified><ETag>&quot;e-${k}&quot;</ETag><Size>1</Size></Contents>`);
  return (
    '<?xml version="1.0" encoding="UTF-8"?><ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">' +
    `<Name>b</Name><Prefix>p%2F</Prefix>${parts.keyCount === undefined ? '' : `<KeyCount>${parts.keyCount}</KeyCount>`}<MaxKeys>1000</MaxKeys><EncodingType>url</EncodingType>` +
    `<IsTruncated>${parts.truncated ?? false}</IsTruncated>${contents.join('')}${parts.extra ?? ''}</ListBucketResult>`
  );
}

/** A client whose every listing answer is `body`. */
function listingClient(body: string) {
  const fake = createFakeS3();
  return createS3Client({
    config: CONFIG,
    keys: async () => FAKE_S3_KEYS,
    sleep: async () => undefined,
    fetch: (async (input: RequestInfo | URL, init?: RequestInit) =>
      String(input).includes('list-type=2') ? new Response(body, { status: 200, headers: { 'content-type': 'application/xml' } }) : fake.fetch(input, init)) as typeof fetch,
  });
}

describe('a listing that cannot be trusted is refused, never taken as complete (review I1, M3-e)', () => {
  it('a whole listing reads', async () => {
    expect(parseListingPage(listingXml({ keyCount: 3 }))?.objects.map((o) => o.key)).toEqual(['p/a.md', 'p/b.md', 'p/c.md']);
    expect((await listingClient(listingXml()).list('p/')).objects).toHaveLength(3);
  });

  // Chrome's DOMParser keeps the ListBucketResult root of a cut-short body and puts a <parsererror>
  // inside it (jsdom gives a parsererror root instead). This document is shaped as Chrome's is.
  const chromeShaped = listingXml({
    contents: ['a.md', 'b.md'].map((k) => `<Contents><Key>p%2F${k}</Key><LastModified>2026-12-07T10:00:00.000Z</LastModified><ETag>&quot;e&quot;</ETag></Contents>`),
    extra: '<parsererror xmlns="http://www.w3.org/1999/xhtml"><h3>This page contains the following errors:</h3><div>error on line 1 at column 900: Premature end of data</div></parsererror>',
  });

  it.each([
    ['a parsererror inside the listing (Chrome’s shape of a cut-short body)', chromeShaped],
    ['a parsererror deeper down', listingXml({ extra: '<Contents><Key>p%2Fd.md</Key><ETag>&quot;e&quot;</ETag><parsererror/></Contents>' })],
    ['a body cut short (jsdom’s shape: a parsererror root)', listingXml().slice(0, 600)],
    ['a Contents without its Key', listingXml({ extra: '<Contents><ETag>&quot;e&quot;</ETag></Contents>' })],
    ['a Contents without its ETag', listingXml({ extra: '<Contents><Key>p%2Fd.md</Key></Contents>' })],
    ['common prefixes without a Prefix', listingXml({ extra: '<CommonPrefixes></CommonPrefixes>' })],
    ['truncated without a continuation token', listingXml({ truncated: true })],
    ['a KeyCount that disagrees with what is listed', listingXml({ keyCount: 4 })],
    ['a key that is not valid URL encoding', listingXml({ extra: '<Contents><Key>p%2F%ZZ.md</Key><ETag>&quot;e&quot;</ETag></Contents>' })],
  ])('%s', async (_label, body) => {
    expect(parseListingPage(body)).toBeNull();
    await expect(listingClient(body).list('p/')).rejects.toBeInstanceOf(OfflineError);
  });
});

describe('what the client will not send (review M3-a, M3-b)', () => {
  it.each(['evil.example#', 'evil.example/', 'evil.example?', 'me@evil.example', 'host:9000', 'my bucket', 'Upper', 'ab', 'a'.repeat(64), '-start', 'end-', ''])(
    'a bucket name S3 would not accept (%j): S3Error, nothing sent, whatever the address style',
    async (bucket) => {
      for (const pathStyle of [true, false]) {
        const fetchSpy = vi.fn();
        const make = () => createS3Client({ config: { ...CONFIG, bucket, pathStyle }, keys: async () => FAKE_S3_KEYS, fetch: fetchSpy as unknown as typeof fetch });
        expect(make).toThrow(S3Error);
        expect(make).toThrow('The bucket name can only hold lower-case letters, digits, hyphens and dots, 3 to 63 characters.');
        expect(fetchSpy).not.toHaveBeenCalled();
      }
    },
  );

  it('dotted bucket names are fine', () => {
    expect(() => setup({ bucket: 'my.books-2026' }, { config: { bucket: 'my.books-2026' } })).not.toThrow();
  });

  it.each(['../x.md', 'a/../b.md', 'a/./b.md', '.', '..', 'a/..', '/a.md', 'a\u0000b.md', 'a\nb.md', 'a\u007fb.md'])('a key with a dot segment, a leading slash or a control character (%j): S3Error, nothing sent', async (key) => {
    const { fake, client } = setup();
    for (const call of [
      () => client.put(key, 'x', { ifNoneMatch: true }),
      () => client.get(key),
      () => client.head(key),
      () => client.del(key, 'e'),
      () => client.list(key),
    ]) {
      await expect(call()).rejects.toMatchObject({ name: 'S3Error', message: 'That file name cannot be used in the storage.' });
    }
    expect(fake.requests).toHaveLength(0);
  });

  it('plain http only for this computer (localhost, 127.0.0.1, [::1]); any other address must use https', async () => {
    for (const endpoint of ['http://s3.example.com', 'http://192.168.1.20:9000', 'http://localhost.example.com']) {
      const make = () => createS3Client({ config: { ...CONFIG, endpoint }, keys: async () => FAKE_S3_KEYS });
      expect(make).toThrow(S3Error);
      expect(make).toThrow('The address must start with https://.');
    }
    for (const endpoint of ['http://localhost:9000', 'http://127.0.0.1:9000', 'http://[::1]:9000']) {
      expect(() => createS3Client({ config: { ...CONFIG, endpoint }, keys: async () => FAKE_S3_KEYS })).not.toThrow();
    }
  });
});

describe('addresses', () => {
  it('keys are encoded once in the URL and stored under the exact key', async () => {
    const { fake, client } = setup();
    await client.put('my folder/a+b %20 Café.md', 'x', { ifNoneMatch: true });
    expect([...fake.objects.keys()]).toEqual(['my folder/a+b %20 Café.md']);
    expect(fake.requests[0].url).toBe(`${FAKE_S3_ENDPOINT}/${FAKE_S3_BUCKET}/my%20folder/a%2Bb%20%2520%20Caf%C3%A9.md`);
    expect((await client.get('my folder/a+b %20 Café.md'))?.text).toBe('x');
  });

  it('path-style: https://host/bucket/key; virtual-hosted: https://bucket.host/key', async () => {
    const path = setup();
    await path.client.put('inkcomplete/k.md', 'x', { ifNoneMatch: true });
    await path.client.list('inkcomplete/');
    expect(path.fake.requests.map((r) => r.url)).toEqual([
      `${FAKE_S3_ENDPOINT}/${FAKE_S3_BUCKET}/inkcomplete/k.md`,
      `${FAKE_S3_ENDPOINT}/${FAKE_S3_BUCKET}?list-type=2&prefix=inkcomplete%2F&max-keys=1000&encoding-type=url`,
    ]);
    const hosted = setup({}, { config: { pathStyle: false } });
    await hosted.client.put('inkcomplete/k.md', 'x', { ifNoneMatch: true });
    await hosted.client.list('inkcomplete/');
    const host = new URL(FAKE_S3_ENDPOINT).host;
    expect(hosted.fake.requests.map((r) => r.url)).toEqual([
      `https://${FAKE_S3_BUCKET}.${host}/inkcomplete/k.md`,
      `https://${FAKE_S3_BUCKET}.${host}/?list-type=2&prefix=inkcomplete%2F&max-keys=1000&encoding-type=url`,
    ]);
    expect(hosted.fake.objects.has('inkcomplete/k.md')).toBe(true);
  });

  it('a custom port and plain http for a loopback address work', async () => {
    const { fake, client } = setup({ endpoint: 'http://127.0.0.1:9000' }, { config: { endpoint: 'http://127.0.0.1:9000' } });
    await client.put('k.md', 'x', { ifNoneMatch: true });
    expect(fake.requests[0].url).toBe(`http://127.0.0.1:9000/${FAKE_S3_BUCKET}/k.md`);
    expect(fake.requests[0].status).toBe(200);
  });

  it('an endpoint with a path, a user name, a query or a fragment is refused with a sentence, and nothing is sent (review M-P1-c)', async () => {
    for (const endpoint of [
      `${FAKE_S3_ENDPOINT}/bucket`,
      'https://s3.example.com%2f@evil.com',
      'https://user:pass@s3.example.com',
      'https://@s3.example.com',
      'https://s3.example.com?x=1',
      'https://s3.example.com?',
      'https://s3.example.com#top',
      'https://s3.example.com/#',
      'not an address',
    ]) {
      const fake = createFakeS3();
      let thrown: unknown;
      try {
        const client = createS3Client({ config: { ...CONFIG, endpoint }, keys: async () => FAKE_S3_KEYS, fetch: fake.fetch });
        await client.list('');
      } catch (e) {
        thrown = e;
      }
      expect(thrown, endpoint).toBeInstanceOf(S3Error);
      expect((thrown as S3Error).message, endpoint).toBe('That address is not a storage address. It should look like https://s3.example.com.');
      expect(fake.requests, endpoint).toHaveLength(0);
    }
  });

  it('an IP address as the endpoint uses path style, even when virtual-hosted style was asked for (review M-P1-d)', async () => {
    for (const endpoint of ['http://127.0.0.1:9000', 'http://127.1:9000', 'http://[::1]:9000']) {
      const fake = createFakeS3({ endpoint });
      const client = createS3Client({ config: { ...CONFIG, endpoint, pathStyle: false }, keys: async () => FAKE_S3_KEYS, fetch: fake.fetch });
      await client.put('k.md', 'x', { ifNoneMatch: true });
      expect(new URL(fake.requests[0]!.url).pathname, endpoint).toBe(`/${FAKE_S3_BUCKET}/k.md`);
      expect(fake.requests[0]!.status, endpoint).toBe(200);
    }
  });
});

describe('normaliseEndpoint (review M4a-5)', () => {
  it('one form for one address: lower-case host, no default port, no trailing slash or dot', () => {
    for (const typed of ['https://s3.example.com', 'https://S3.Example.com/', 'https://s3.example.com:443', 'https://s3.example.com./', ' https://s3.example.com ', 'HTTPS://s3.example.COM:443/']) {
      expect(normaliseEndpoint(typed), typed).toBe('https://s3.example.com');
    }
    expect(normaliseEndpoint('https://s3.example.com:9000/')).toBe('https://s3.example.com:9000');
    expect(normaliseEndpoint('http://LOCALHOST:9000')).toBe('http://localhost:9000');
    expect(normaliseEndpoint('http://127.1:9000')).toBe('http://127.0.0.1:9000');
  });

  it('refuses what is not a storage address', () => {
    for (const typed of ['https://s3.example.com/bucket', 'https://a@s3.example.com', 'https://s3.example.com?x', 'https://s3.example.com#x', 'ftp://s3.example.com', '', 'https://']) {
      expect(() => normaliseEndpoint(typed), typed).toThrow(S3Error);
    }
  });
});

describe('errors', () => {
  it('keys locked or absent: AuthRequiredError, and no request is made', async () => {
    const { fake, client } = setup({}, { keys: async () => null });
    await expect(client.get('k.md')).rejects.toBeInstanceOf(AuthRequiredError);
    expect(fake.requests).toHaveLength(0);
  });

  it('keys refused (401/403 InvalidAccessKeyId, SignatureDoesNotMatch): S3Error, “The storage refused these keys.”', async () => {
    const { client } = setup({}, { keys: async () => ({ accessKeyId: 'AKIDEXAMPLEUNKNOWN', secretAccessKey: 'test-secret-not-real' }) });
    const e = await client.list('').catch((x: unknown) => x);
    expect(e).toBeInstanceOf(S3Error);
    expect(e).toMatchObject({ status: 403, code: 'InvalidAccessKeyId', message: 'The storage refused these keys.' });
    const { fake, client: c2 } = setup();
    fake.failNext({ status: 401 });
    await expect(c2.list('')).rejects.toMatchObject({ message: S3_TEXT.keysRefused });
  });

  it('AccessDenied: the permission sentence', async () => {
    const { fake, client } = setup();
    fake.failNext({ status: 403, code: 'AccessDenied' });
    await expect(client.put('k.md', 'x', { ifNoneMatch: true })).rejects.toMatchObject({ message: S3_TEXT.denied });
  });

  it('a wrong clock: RequestTimeTooSkewed gives the clock sentence', async () => {
    const { client } = setup({}, { now: () => new Date(Date.now() - 60 * 60_000) });
    await expect(client.list('')).rejects.toMatchObject({
      status: 403,
      code: 'RequestTimeTooSkewed',
      message: 'This device’s clock is wrong, so the storage refused the request. Set the clock and try again.',
    });
  });

  it('no such bucket: S3Error, not RemoteGoneError', async () => {
    const { client } = setup({}, { config: { bucket: 'no-such-bucket-test' } });
    await expect(client.list('')).rejects.toMatchObject({ status: 404, code: 'NoSuchBucket', message: S3_TEXT.noBucket });
    await expect(client.get('k.md')).rejects.toMatchObject({ code: 'NoSuchBucket' });
    await expect(client.put('k.md', 'x', { ifNoneMatch: true })).rejects.toMatchObject({ code: 'NoSuchBucket' });
  });

  it('a redirect or a wrong region: the “somewhere else” sentence', async () => {
    const { fake, client } = setup();
    fake.failNext({ status: 301, code: 'PermanentRedirect' });
    await expect(client.list('')).rejects.toMatchObject({ message: S3_TEXT.elsewhere });
    const wrong = setup({}, { config: { region: 'us-east-1' } });
    await expect(wrong.client.list('')).rejects.toMatchObject({ code: 'AuthorizationHeaderMalformed', message: S3_TEXT.elsewhere });
    const opaque = createS3Client({
      config: CONFIG,
      keys: async () => FAKE_S3_KEYS,
      fetch: (async () => Object.defineProperty(new Response(null, { status: 200 }), 'type', { value: 'opaqueredirect' })) as typeof fetch,
    });
    await expect(opaque.list('')).rejects.toMatchObject({ message: S3_TEXT.elsewhere });
  });

  it('a network failure, a CORS refusal (TypeError) and being offline are OfflineError', async () => {
    const { fake, client } = setup();
    fake.failNext('network');
    await expect(client.list('')).rejects.toBeInstanceOf(OfflineError);
    fake.setCors('none');
    await expect(client.list('')).rejects.toBeInstanceOf(OfflineError);
    fake.setCors('ok');
    fake.setOffline(true);
    await expect(client.put('k.md', 'x', { ifNoneMatch: true })).rejects.toBeInstanceOf(OfflineError);
    fake.setOffline(false);
    await expect(client.list('')).resolves.toBeTruthy();
  });

  it('no answer within the timeout is OfflineError', async () => {
    const { fake, client } = setup({}, { timeoutMs: 20 });
    fake.failNext('hang');
    await expect(client.get('k.md')).rejects.toBeInstanceOf(OfflineError);
  });

  it('412 and 409 are ConflictError; a replace of a missing key is ConflictError and creates nothing', async () => {
    const { fake, client } = setup();
    const { etag } = await client.put('k.md', 'x', { ifNoneMatch: true });
    await expect(client.put('k.md', 'y', { ifNoneMatch: true })).rejects.toBeInstanceOf(ConflictError);
    await expect(client.put('k.md', 'y', { ifMatch: `${etag}0` })).rejects.toBeInstanceOf(ConflictError);
    await expect(client.del('k.md', `${etag}0`)).rejects.toBeInstanceOf(ConflictError);
    fake.failNext({ status: 409, code: 'ConditionalRequestConflict' });
    await expect(client.put('k.md', 'y', { ifMatch: etag })).rejects.toBeInstanceOf(ConflictError);
    await expect(client.put('gone.md', 'y', { ifMatch: etag })).rejects.toBeInstanceOf(ConflictError);
    expect(fake.objects.has('gone.md')).toBe(false);
    expect(text(fake, 'k.md')).toBe('x');
  });

  it('deleting a missing key succeeds', async () => {
    const { client } = setup();
    await expect(client.del('nothing.md', 'abc')).resolves.toBeUndefined();
  });

  it('5xx and 503 SlowDown are retried three times with backoff, then OfflineError', async () => {
    const { fake, client, sleeps } = setup();
    for (let i = 0; i < 4; i++) fake.failNext({ status: 503, code: 'SlowDown' });
    await expect(client.list('')).rejects.toBeInstanceOf(OfflineError);
    expect(sleeps).toHaveLength(3);
    expect(sleeps[1]).toBeGreaterThan(sleeps[0]);
    expect(sleeps[2]).toBeGreaterThan(sleeps[1]);
    expect(fake.requests).toHaveLength(4);
  });

  it('a retry that succeeds is a success; 501 and 4xx are not retried', async () => {
    const { fake, client, sleeps } = setup();
    fake.failNext({ status: 500, code: 'InternalError' });
    fake.failNext({ status: 503, code: 'SlowDown' });
    await expect(client.put('k.md', 'x', { ifNoneMatch: true })).resolves.toBeTruthy();
    expect(sleeps).toHaveLength(2);
    fake.failNext({ status: 501, code: 'NotImplemented' });
    await expect(client.list('')).rejects.toMatchObject({ status: 501 });
    fake.failNext({ status: 400, code: 'InvalidArgument' });
    await expect(client.list('')).rejects.toMatchObject({ status: 400 });
    expect(sleeps).toHaveLength(2);
  });

  it('a conditional PUT whose first answer was lost answers 412 on the retry: a ConflictError, never a success', async () => {
    const { fake, client } = setup();
    fake.failAfterNext({ status: 503, code: 'SlowDown' });
    await expect(client.put('k.md', 'x', { ifNoneMatch: true })).rejects.toBeInstanceOf(ConflictError);
    expect(text(fake, 'k.md')).toBe('x');
  });

  it('an ETag the browser may not read is an S3Error with the CORS sentence', async () => {
    const { client } = setup({ cors: 'no-expose-etag' });
    await expect(client.put('k.md', 'x', { ifNoneMatch: true })).rejects.toMatchObject({ code: 'EtagHidden', message: S3_TEXT.etagHidden });
  });

  it('neither the secret, the access key id nor the signature is in any error or console output', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => vi.spyOn(console, m));
    const errors: unknown[] = [];
    const { fake, client } = setup({}, { now: () => new Date(Date.now() - 60 * 60_000) });
    errors.push(await client.list('').catch((e: unknown) => e)); // clock
    const wrong = setup({}, { keys: async () => ({ ...FAKE_S3_KEYS, secretAccessKey: 'test-secret-wrong-not-real' }) });
    errors.push(await wrong.client.list('').catch((e: unknown) => e)); // signature
    for (const f of [{ status: 403, code: 'AccessDenied' }, { status: 412 }, 'network'] as const) {
      fake.failNext(f);
      errors.push(await client.get('k.md').catch((e: unknown) => e));
    }
    for (const e of errors) {
      expect(e).toBeInstanceOf(Error);
      const all = JSON.stringify({ message: (e as Error).message, stack: (e as Error).stack, own: { ...(e as object) } });
      for (const secret of [FAKE_S3_KEYS.secretAccessKey, 'test-secret-wrong-not-real', FAKE_S3_KEYS.accessKeyId, 'Signature=', 'AWS4-HMAC']) {
        expect(all).not.toContain(secret);
      }
    }
    expect(spies.every((s) => s.mock.calls.length === 0)).toBe(true);
  });
});

describe('probe', () => {
  const probeKeys = (fake: FakeS3) => [...new Set(fake.requests.map((r) => new URL(r.url).pathname).filter((p) => p.includes('probe-')))];

  it('a storage that honours everything: all four facts, and nothing left behind', async () => {
    const { fake, client } = setup();
    expect(await client.probe()).toEqual({ conditionalPut: true, conditionalDelete: true, etagReadable: true, etagStable: true });
    expect(fake.objects.size).toBe(0);
    expect(probeKeys(fake)).toHaveLength(1);
    expect(probeKeys(fake)[0]).toMatch(new RegExp(`^/${FAKE_S3_BUCKET}/inkcomplete/\\.inkcomplete/probe-[0-9a-f]{16}$`));
    expect(everyPutConditional(fake)).toBe(true);
  });

  it('the steps, in order: list, create, create again, right If-Match, wrong If-Match, head, get, list, wrong delete, delete, replace of the gone file', async () => {
    const { fake, client } = setup();
    await client.probe();
    const steps = fake.requests.map((r) => {
      if (r.url.includes('list-type=2')) return 'list';
      if (r.method === 'PUT') return r.headers['if-none-match'] ? 'PUT create' : `PUT if-match ${r.status}`;
      if (r.method === 'DELETE') return `DELETE ${r.status}`;
      return r.method;
    });
    expect(steps).toEqual(['list', 'PUT create', 'PUT create', 'PUT if-match 200', 'PUT if-match 412', 'HEAD', 'GET', 'list', 'DELETE 412', 'DELETE 204', 'PUT if-match 404']);
    expect(fake.requests[2].status).toBe(412);
  });

  it('a new ETag for each upload of the same bytes is accepted, as long as one object’s ETag agrees everywhere (review M-P1-a)', async () => {
    const { fake, client } = setup({ etagPerUpload: true });
    expect(await client.probe()).toEqual({ conditionalPut: true, conditionalDelete: true, etagReadable: true, etagStable: true });
    expect(fake.objects.size).toBe(0);
  });

  it('one object whose ETag differs between the PUT answer, HEAD and GET is refused as unsteady', async () => {
    const fake = createFakeS3();
    const client = createS3Client({
      config: CONFIG,
      keys: async () => FAKE_S3_KEYS,
      sleep: async () => undefined,
      fetch: async (input, init) => {
        const answer = await fake.fetch(input, init);
        if ((init?.method ?? 'GET') !== 'GET' || String(input).includes('list-type') || answer.status !== 200) return answer;
        const headers = new Headers(answer.headers);
        headers.set('etag', '"a-different-mark"');
        return new Response(await answer.arrayBuffer(), { status: 200, headers });
      },
    });
    const result = await client.probe();
    expect(result.etagStable).toBe(false);
    expect(probeRefusal(result)).toBe(S3_TEXT.etagUnsteady);
  });

  it('no conditional PUT: conditionalPut false, and nothing left behind', async () => {
    const { fake, client } = setup({ conditionalPut: false });
    const result = await client.probe();
    expect(result.conditionalPut).toBe(false);
    expect(probeRefusal(result)).toBe(S3_TEXT.noConditionalPut);
    expect(fake.objects.size).toBe(0);
  });

  it('a replace of a missing file that creates it: conditionalPut false, and nothing left behind (review M3-g)', async () => {
    const { fake, client } = setup({ ifMatchMissingCreates: true });
    const result = await client.probe();
    expect(result.conditionalPut).toBe(false);
    expect(probeRefusal(result)).toBe(S3_TEXT.noConditionalPut);
    expect(fake.objects.size).toBe(0);
  });

  it('no conditional DELETE: accepted (conditionalDelete false), and nothing left behind', async () => {
    const { fake, client } = setup({ conditionalDelete: false });
    const result = await client.probe();
    expect(result).toEqual({ conditionalPut: true, conditionalDelete: false, etagReadable: true, etagStable: true });
    expect(probeRefusal(result)).toBeNull();
    expect(fake.objects.size).toBe(0);
  });

  it('the ETag hidden by CORS: etagReadable false, refused, and nothing left behind', async () => {
    const { fake, client } = setup({ cors: 'no-expose-etag' });
    const result = await client.probe();
    expect(result.etagReadable).toBe(false);
    expect(probeRefusal(result)).toBe(S3_TEXT.etagHidden);
    expect(fake.objects.size).toBe(0);
  });

  it('weak ETags cannot guard a write: conditionalPut false', async () => {
    const { fake, client } = setup({ weakEtags: true });
    expect((await client.probe()).conditionalPut).toBe(false);
    expect(fake.objects.size).toBe(0);
  });

  it('a storage that answers 501 to If-None-Match: conditionalPut false, nothing created', async () => {
    const { fake } = setup();
    const original = fake.fetch;
    let n = 0;
    const probing = createS3Client({
      config: CONFIG,
      keys: async () => FAKE_S3_KEYS,
      fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
        if (++n === 2) fake.failNext({ status: 501, code: 'NotImplemented' });
        return original(input, init);
      }) as typeof fetch,
    });
    expect((await probing.probe()).conditionalPut).toBe(false);
    expect(fake.objects.size).toBe(0);
  });

  it('a step that fails: the error is thrown and the probe file is still removed', async () => {
    for (const step of [3, 4, 5, 6, 9]) {
      const { fake } = setup();
      let n = 0;
      const probing = createS3Client({
        config: CONFIG,
        keys: async () => FAKE_S3_KEYS,
        fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
          if (++n === step) fake.failNext({ status: 403, code: 'AccessDenied' });
          return fake.fetch(input, init);
        }) as typeof fetch,
      });
      await expect(probing.probe()).rejects.toBeInstanceOf(S3Error);
      expect(fake.objects.size).toBe(0);
    }
  });

  it('a file already at the probe name is not its own: it is left as it was (review M3-c)', async () => {
    const { fake, client } = setup();
    vi.spyOn(crypto, 'getRandomValues').mockImplementation((a) => a); // all zeros: a known probe name
    await client.put('inkcomplete/.inkcomplete/probe-0000000000000000', 'Not the probe’s.', { ifNoneMatch: true });
    const before = [...fake.objects.entries()];
    await expect(client.probe()).rejects.toBeInstanceOf(ConflictError);
    expect([...fake.objects.entries()]).toEqual(before);
    vi.restoreAllMocks();
  });

  it('the create landed but its answer was lost, then refused on retry: the probe file is still removed', async () => {
    const { fake } = setup();
    let n = 0;
    const probing = createS3Client({
      config: CONFIG,
      keys: async () => FAKE_S3_KEYS,
      fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
        if (++n === 2) fake.failAfterNext({ status: 503, code: 'SlowDown' });
        return fake.fetch(input, init);
      }) as typeof fetch,
      sleep: async () => {},
    });
    await expect(probing.probe()).rejects.toBeInstanceOf(ConflictError);
    expect(fake.objects.size).toBe(0);
  });

  it('a lost answer to the create: the file is still removed', async () => {
    const { fake, client } = setup();
    fake.failAfterNext('network');
    await expect(client.probe()).rejects.toBeInstanceOf(OfflineError);
    expect(fake.objects.size).toBe(0);
  });

  it('cannot reach the storage: the error is thrown, nothing is written', async () => {
    const { fake, client } = setup({ cors: 'none' });
    await expect(client.probe()).rejects.toBeInstanceOf(OfflineError);
    expect(fake.requests.filter((r) => r.method === 'PUT')).toHaveLength(0);
  });
});

describe('what Connect says', () => {
  it('tells keys, CORS and offline apart', () => {
    expect(explainConnectFailure(new S3Error(403, 'InvalidAccessKeyId'), true)).toBe('The storage refused these keys.');
    expect(explainConnectFailure(new OfflineError('x'), true)).toBe(
      'The storage did not answer the browser. The address may be wrong, or the bucket’s CORS settings do not allow this site. See the setup guide.',
    );
    expect(explainConnectFailure(new OfflineError('x'), false)).toBe('You seem to be offline. Try again when you are back online.');
    expect(explainConnectFailure(new S3Error(200, 'EtagHidden'), true)).toBe(S3_TEXT.etagHidden);
    // A page that is not a listing (a captive portal, a proxy) is not a CORS problem (5-7 review M3).
    expect(explainConnectFailure(new UnreadableListingError(), true)).toBe(S3_TEXT.unreadableListing);
    expect(explainConnectFailure(new Error('x'), true)).toBe('The storage refused the request. Try again later.');
  });

  it('a refused probe says why', () => {
    const ok = { conditionalPut: true, conditionalDelete: false, etagReadable: true, etagStable: true };
    expect(probeRefusal(ok)).toBeNull();
    expect(probeRefusal({ ...ok, conditionalPut: false })).toBe(
      'This storage cannot refuse a save when the file has changed on another device, so Inkcomplete cannot keep your text safe there. It was not connected.',
    );
    // Ruling (progress.md): a storage whose ETag is not steady is refused at Connect (review I2).
    expect(probeRefusal({ ...ok, etagStable: false })).toBe('This storage does not keep a steady version mark on files, so Inkcomplete cannot sync with it safely.');
  });
});

describe('bareEtag', () => {
  it('strips one pair of quotes and keeps a weak ETag whole', () => {
    expect(bareEtag('"abc"')).toBe('abc');
    expect(bareEtag('abc')).toBe('abc');
    expect(bareEtag('W/"abc"')).toBe('W/"abc"');
    expect(bareEtag(' "abc" ')).toBe('abc');
  });
});
