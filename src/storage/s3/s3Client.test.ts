import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  S3Error,
  S3_TEXT,
  bareEtag,
  createS3Client,
  explainConnectFailure,
  probeRefusal,
  type S3ClientOptions,
  type S3Config,
} from './s3Client';
import { AuthRequiredError, ConflictError, OfflineError } from '../types';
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

  it('an endpoint with a path is refused', () => {
    expect(() => createS3Client({ config: { ...CONFIG, endpoint: `${FAKE_S3_ENDPOINT}/bucket` }, keys: async () => null })).toThrow(TypeError);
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

  it('the steps, in order: list, create, create again, right If-Match, wrong If-Match, head, get, list, wrong delete, delete', async () => {
    const { fake, client } = setup();
    await client.probe();
    const steps = fake.requests.map((r) => {
      if (r.url.includes('list-type=2')) return 'list';
      if (r.method === 'PUT') return r.headers['if-none-match'] ? 'PUT create' : `PUT if-match ${r.status}`;
      if (r.method === 'DELETE') return `DELETE ${r.status}`;
      return r.method;
    });
    expect(steps).toEqual(['list', 'PUT create', 'PUT create', 'PUT if-match 200', 'PUT if-match 412', 'HEAD', 'GET', 'list', 'DELETE 412', 'DELETE 204']);
    expect(fake.requests[2].status).toBe(412);
  });

  it('no conditional PUT: conditionalPut false, and nothing left behind', async () => {
    const { fake, client } = setup({ conditionalPut: false });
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
    expect(explainConnectFailure(new Error('x'), true)).toBe('The storage refused the request. Try again later.');
  });

  it('a refused probe says why', () => {
    const ok = { conditionalPut: true, conditionalDelete: false, etagReadable: true, etagStable: true };
    expect(probeRefusal(ok)).toBeNull();
    expect(probeRefusal({ ...ok, conditionalPut: false })).toBe(
      'This storage cannot refuse a save when the file has changed on another device, so Inkcomplete cannot keep your text safe there. It was not connected.',
    );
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
