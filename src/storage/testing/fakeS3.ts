// In-memory stand-in for an S3-compatible storage, for tests (and, over HTTP, for e2e). Strict on
// purpose: every request must carry a valid Signature Version 4 (checked with sigv4.ts), so a
// signing mistake in the client shows up as a test failure.
//
// Behaviours mimicked. Leads from the pre-flight scan, Cloudflare's R2 documentation and the
// S3 API as commonly described; Amazon's own pages could not be fetched (see the task report):
// - an ETag is a hash of the content (ruling F2): the same bytes give the same ETag, and it is
//   sent quoted in headers and in listings (`&quot;` in XML);
// - PUT with `If-None-Match: *` on an existing key, or `If-Match` with another ETag, answers 412
//   PreconditionFailed; `If-Match` on a missing key answers 404 NoSuchKey;
// - DELETE with `If-Match` with another ETag answers 412; DELETE of a missing key answers 204;
// - ListObjectsV2 (`list-type=2`) gives at most `pageSize` keys per page, with
//   `NextContinuationToken` while `IsTruncated`; `encoding-type=url` encodes keys and prefixes
//   as form-encoding (space as `+`);
// - errors are XML `<Error><Code>…</Code><Message>…</Message></Error>`; HEAD answers carry no body;
// - a request more than 15 minutes from the storage's clock answers 403 RequestTimeTooSkewed.
//
// Knobs: conditional PUT and conditional DELETE can be switched off separately (the storage then
// ignores the headers); `pageSize`; the signature check; the accepted keys and region; the
// storage's clock; weak ETags; CORS ('ok', 'none': the browser then fails every request with a
// TypeError, as with no CORS rule, 'no-expose-etag': the browser hides the ETag header);
// `failNext` / `failAfterNext` (an error answer, a network failure, or no answer until the request
// is aborted); `setOffline`.
//
// `fetch` is what the app's code sees in a browser; `handle` is the storage itself, answering
// OPTIONS with CORS headers, for a test HTTP server. Runs in Node and the browser.
import { sha256Hex, signParts } from '../s3/sigv4';

export const FAKE_S3_ENDPOINT = 'https://s3.fake-region-1.example.test';
export const FAKE_S3_REGION = 'fake-region-1';
export const FAKE_S3_BUCKET = 'inkcomplete-test-bucket';
/** Obviously fake keys: the only pair the fake accepts by default. */
export const FAKE_S3_KEYS = { accessKeyId: 'AKIDEXAMPLEFAKES3', secretAccessKey: 'test-secret-not-real-fake-s3' };
/** The origin the fake's CORS rule allows (the e2e preview server). */
export const FAKE_S3_ORIGIN = 'http://localhost:4173';
const MAX_SKEW_MS = 15 * 60_000;

export interface FakeS3Object {
  /** Kept as sent: bytes, never decoded. */
  body: Uint8Array;
  /** The Content-Type the PUT carried (absent: S3's default, `binary/octet-stream`). */
  contentType?: string;
  /** Quoted, as sent in the ETag header. */
  etag: string;
  /** ISO 8601 */
  modified: string;
}

export interface FakeS3Request {
  method: string;
  url: string;
  headers: Record<string, string>;
  /** The status the storage answered (0: no answer reached the app). */
  status: number;
}

/** An error answer, a network failure (TypeError), or no answer until the request is aborted. */
export type FakeS3Failure = { status: number; code?: string } | 'network' | 'hang';

export interface FakeS3Options {
  conditionalPut?: boolean;
  conditionalDelete?: boolean;
  /** Keys per ListObjectsV2 page at most (default 1000). */
  pageSize?: number;
  checkSignatures?: boolean;
  keys?: { accessKeyId: string; secretAccessKey: string };
  region?: string;
  endpoint?: string;
  bucket?: string;
  /** The storage's clock (default: the real one). */
  now?: () => Date;
  /** ETags as `W/"…"`. */
  weakEtags?: boolean;
  /** A new ETag for every upload, even of the same bytes (as Amazon may give objects encrypted with SSE-KMS). */
  etagPerUpload?: boolean;
  /** A PUT with If-Match on a missing key creates it, instead of answering 404 (review M3-g). */
  ifMatchMissingCreates?: boolean;
  cors?: 'ok' | 'none' | 'no-expose-etag';
}

export interface FakeS3 {
  fetch: typeof fetch;
  handle(request: Request): Promise<Response>;
  objects: Map<string, FakeS3Object>;
  requests: FakeS3Request[];
  /** The next request gets `failure` instead of being handled. Calls queue up. */
  failNext(failure: FakeS3Failure): void;
  /** The next PUT or DELETE is carried out, then its answer is replaced by `failure` (a lost answer). */
  failAfterNext(failure: FakeS3Failure): void;
  setOffline(offline: boolean): void;
  setCors(cors: 'ok' | 'none' | 'no-expose-etag'): void;
  /** The content-hash ETag the fake gives `text`, quoted. */
  etagOf(text: string | Uint8Array): Promise<string>;
}

const xmlEscape = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Form-style URL encoding, as `encoding-type=url` listings use (space as `+`). */
const formEncode = (s: string) => encodeURIComponent(s).replace(/%20/g, '+').replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

function decodePart(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** Byte order of the UTF-8 encodings, as S3 sorts keys. */
function compareKeys(a: string, b: string): number {
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return x[i] - y[i];
  return x.length - y.length;
}

function errorXml(code: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<Error><Code>${xmlEscape(code)}</Code><Message>${xmlEscape(code)}</Message></Error>`;
}

/** Parses the query without treating `+` as a space. */
function queryOf(url: URL): Map<string, string> {
  const out = new Map<string, string>();
  for (const part of url.search.replace(/^\?/, '').split('&')) {
    if (!part) continue;
    const at = part.indexOf('=');
    out.set(decodePart(at < 0 ? part : part.slice(0, at)), at < 0 ? '' : decodePart(part.slice(at + 1)));
  }
  return out;
}

const amzTime = (v: string) => {
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(v);
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) : NaN;
};

export function createFakeS3(opts: FakeS3Options = {}): FakeS3 {
  const endpoint = new URL(opts.endpoint ?? FAKE_S3_ENDPOINT);
  const bucket = opts.bucket ?? FAKE_S3_BUCKET;
  const region = opts.region ?? FAKE_S3_REGION;
  const keys = opts.keys ?? FAKE_S3_KEYS;
  const pageSize = opts.pageSize ?? 1000;
  const conditionalPut = opts.conditionalPut ?? true;
  const conditionalDelete = opts.conditionalDelete ?? true;
  const checkSignatures = opts.checkSignatures ?? true;
  const now = opts.now ?? (() => new Date());
  let cors = opts.cors ?? 'ok';
  let offline = false;
  const next: FakeS3Failure[] = [];
  const after: FakeS3Failure[] = [];
  const objects = new Map<string, FakeS3Object>();
  const requests: FakeS3Request[] = [];
  let uploads = 0;

  async function etagOf(data: string | Uint8Array): Promise<string> {
    const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
    const tag = `"${(await sha256Hex(bytes)).slice(0, 32)}"`;
    return opts.weakEtags ? `W/${tag}` : tag;
  }

  const reply = (status: number, code?: string, method = 'GET') =>
    new Response(code && method !== 'HEAD' ? errorXml(code) : null, {
      status,
      headers: code && method !== 'HEAD' ? { 'content-type': 'application/xml' } : {},
    });

  /** Where the request points: the bucket name and the key ('' for the bucket itself), or null. */
  function target(url: URL): { bucket: string; key: string } | null {
    if (url.protocol !== endpoint.protocol) return null;
    const segments = url.pathname.split('/').slice(1);
    if (url.host === endpoint.host) {
      const [b = '', ...rest] = segments;
      return { bucket: decodePart(b), key: rest.map(decodePart).join('/') };
    }
    if (url.host.endsWith(`.${endpoint.host}`)) {
      return { bucket: url.host.slice(0, -endpoint.host.length - 1), key: segments.map(decodePart).join('/') };
    }
    return null;
  }

  /** null when the signature holds; else the refusal. */
  async function refuseSignature(request: Request, url: URL, body: Uint8Array): Promise<Response | null> {
    const auth = request.headers.get('authorization');
    const m = auth && /^AWS4-HMAC-SHA256 Credential=([^/]+)\/(\d{8})\/([^/]+)\/s3\/aws4_request, SignedHeaders=([a-z0-9;-]+), Signature=([0-9a-f]{64})$/.exec(auth);
    if (!m) return reply(403, 'AccessDenied', request.method);
    const [, accessKeyId, day, scopeRegion, signedList, signature] = m;
    if (accessKeyId !== keys.accessKeyId) return reply(403, 'InvalidAccessKeyId', request.method);
    if (scopeRegion !== region) return reply(400, 'AuthorizationHeaderMalformed', request.method);
    const date = request.headers.get('x-amz-date') ?? '';
    const time = amzTime(date);
    if (Number.isNaN(time) || date.slice(0, 8) !== day) return reply(403, 'AccessDenied', request.method);
    if (Math.abs(time - now().getTime()) > MAX_SKEW_MS) return reply(403, 'RequestTimeTooSkewed', request.method);
    const signed = signedList.split(';');
    const mustSign = ['host', 'x-amz-date', 'x-amz-content-sha256', 'content-type', 'if-match', 'if-none-match'];
    for (const name of mustSign) {
      const present = name === 'host' || request.headers.has(name);
      if (present && !signed.includes(name)) return reply(403, 'AccessDenied', request.method);
    }
    const payloadHash = request.headers.get('x-amz-content-sha256') ?? '';
    if (payloadHash !== (await sha256Hex(body))) return reply(400, 'XAmzContentSHA256Mismatch', request.method);
    const headers: Record<string, string> = {};
    for (const name of signed) {
      if (name === 'host' || name === 'x-amz-date') continue;
      const value = request.headers.get(name);
      if (value === null) return reply(403, 'SignatureDoesNotMatch', request.method);
      headers[name] = value;
    }
    const expected = await signParts({
      method: request.method,
      url,
      headers,
      body,
      region,
      service: 's3',
      payloadHash,
      accessKeyId,
      secretAccessKey: keys.secretAccessKey,
      now: new Date(time),
    });
    return expected.signature === signature ? null : reply(403, 'SignatureDoesNotMatch', request.method);
  }

  function list(query: Map<string, string>): Response {
    if (query.get('list-type') !== '2') return reply(400, 'InvalidArgument');
    const prefix = query.get('prefix') ?? '';
    const delimiter = query.get('delimiter') ?? '';
    const max = Math.min(Number(query.get('max-keys') ?? 1000) || 1000, pageSize);
    const encode = query.get('encoding-type') === 'url' ? formEncode : (s: string) => s;
    const token = query.get('continuation-token');
    // Entries in key order: objects, and common prefixes standing for every key under them.
    const entries: { key: string; folder: boolean }[] = [];
    const seen = new Set<string>();
    for (const key of [...objects.keys()].sort(compareKeys)) {
      if (!key.startsWith(prefix)) continue;
      const at = delimiter ? key.indexOf(delimiter, prefix.length) : -1;
      if (at >= 0) {
        const folder = key.slice(0, at + delimiter.length);
        if (!seen.has(folder)) entries.push({ key: folder, folder: true });
        seen.add(folder);
      } else entries.push({ key, folder: false });
    }
    let start = 0;
    if (token !== undefined) {
      const after = decodePart(atob(token));
      start = entries.findIndex((e) => compareKeys(e.key, after) > 0);
      if (start < 0) start = entries.length;
    }
    const page = entries.slice(start, start + max);
    const truncated = start + max < entries.length;
    const parts = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">',
      `<Name>${xmlEscape(bucket)}</Name><Prefix>${xmlEscape(encode(prefix))}</Prefix>`,
      `<KeyCount>${page.length}</KeyCount><MaxKeys>${max}</MaxKeys>`,
      delimiter ? `<Delimiter>${xmlEscape(encode(delimiter))}</Delimiter>` : '',
      query.get('encoding-type') === 'url' ? '<EncodingType>url</EncodingType>' : '',
      `<IsTruncated>${truncated}</IsTruncated>`,
      truncated ? `<NextContinuationToken>${btoa(encodeURIComponent(page[page.length - 1].key))}</NextContinuationToken>` : '',
    ];
    for (const e of page) {
      if (e.folder) {
        parts.push(`<CommonPrefixes><Prefix>${xmlEscape(encode(e.key))}</Prefix></CommonPrefixes>`);
      } else {
        const o = objects.get(e.key)!;
        parts.push(
          `<Contents><Key>${xmlEscape(encode(e.key))}</Key><LastModified>${o.modified}</LastModified>` +
            `<ETag>${xmlEscape(o.etag)}</ETag><Size>${o.body.length}</Size><StorageClass>STANDARD</StorageClass></Contents>`,
        );
      }
    }
    parts.push('</ListBucketResult>');
    return new Response(parts.join(''), { status: 200, headers: { 'content-type': 'application/xml' } });
  }

  async function serve(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const where = target(url);
    const method = request.method;
    const body = new Uint8Array(await request.arrayBuffer());
    if (!where) return reply(400, 'InvalidURI', method);
    if (checkSignatures) {
      const refused = await refuseSignature(request, url, body);
      if (refused) return refused;
    }
    if (where.bucket !== bucket) return reply(404, 'NoSuchBucket', method);
    const query = queryOf(url);
    if (where.key === '') {
      return method === 'GET' ? list(query) : reply(405, 'MethodNotAllowed', method);
    }
    const key = where.key;
    const current = objects.get(key);
    const ifMatch = request.headers.get('if-match');
    const ifNoneMatch = request.headers.get('if-none-match');
    switch (method) {
      case 'HEAD':
      case 'GET': {
        if (!current) return reply(404, 'NoSuchKey', method);
        const headers = {
          etag: current.etag,
          'last-modified': new Date(current.modified).toUTCString(),
          'content-type': current.contentType ?? 'binary/octet-stream',
        };
        return new Response(method === 'HEAD' ? null : (current.body as Uint8Array<ArrayBuffer>), { status: 200, headers });
      }
      case 'PUT': {
        if (conditionalPut) {
          if (ifNoneMatch === '*' && current) return reply(412, 'PreconditionFailed');
          if (ifMatch !== null && !current && !opts.ifMatchMissingCreates) return reply(404, 'NoSuchKey');
          if (ifMatch !== null && current && ifMatch !== current.etag) return reply(412, 'PreconditionFailed');
        }
        const etag = opts.etagPerUpload ? await etagOf(`${uploads++}:${await etagOf(body)}`) : await etagOf(body);
        objects.set(key, { body, etag, modified: now().toISOString(), contentType: request.headers.get('content-type') ?? undefined });
        return new Response(null, { status: 200, headers: { etag } });
      }
      case 'DELETE': {
        if (conditionalDelete && ifMatch !== null && current && ifMatch !== current.etag) {
          return reply(412, 'PreconditionFailed');
        }
        objects.delete(key);
        return new Response(null, { status: 204 });
      }
      default:
        return reply(405, 'MethodNotAllowed', method);
    }
  }

  function corsHeaders(response: Response, origin: string | null): Response {
    if (cors === 'none' || !origin) return response;
    const headers = new Headers(response.headers);
    headers.set('access-control-allow-origin', origin);
    if (cors === 'ok') headers.set('access-control-expose-headers', 'ETag');
    return new Response(response.body, { status: response.status, headers });
  }

  /** The storage itself, as a server sees it (CORS headers included). */
  async function handle(request: Request): Promise<Response> {
    const origin = request.headers.get('origin');
    if (request.method === 'OPTIONS') {
      if (cors === 'none') return new Response(null, { status: 403 });
      return new Response(null, {
        status: 200,
        headers: {
          'access-control-allow-origin': origin ?? '*',
          'access-control-allow-methods': 'GET, PUT, DELETE, HEAD',
          'access-control-allow-headers': request.headers.get('access-control-request-headers') ?? '*',
          'access-control-max-age': '3000',
        },
      });
    }
    return corsHeaders(await serve(request), origin);
  }

  function failure(f: FakeS3Failure, signal: AbortSignal | null | undefined): Promise<Response> {
    if (f === 'network') return Promise.reject(new TypeError('Failed to fetch'));
    if (f === 'hang') {
      return new Promise((_, reject) => {
        signal?.addEventListener('abort', () => reject(new DOMException('The operation was aborted.', 'AbortError')));
      });
    }
    return Promise.resolve(reply(f.status, f.code));
  }

  /** What the app sees in a browser: CORS applied, unreadable headers hidden. */
  const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const request = new Request(input, init);
    const headers = Object.fromEntries(request.headers.entries());
    const record: FakeS3Request = { method: request.method, url: request.url, headers, status: 0 };
    requests.push(record);
    if (offline) throw new TypeError('Failed to fetch');
    const queued = next.shift();
    if (queued) {
      const answer = await failure(queued, init?.signal);
      record.status = answer.status;
      return answer;
    }
    if (cors === 'none') throw new TypeError('Failed to fetch'); // no CORS rule: the browser refuses to read
    const answer = await serve(request);
    if ((request.method === 'PUT' || request.method === 'DELETE') && after.length) {
      return failure(after.shift()!, init?.signal);
    }
    record.status = answer.status;
    if (cors === 'no-expose-etag' && answer.headers.has('etag')) {
      const visible = new Headers(answer.headers);
      visible.delete('etag');
      return new Response(answer.body, { status: answer.status, headers: visible });
    }
    return answer;
  }) as typeof fetch;

  return {
    fetch: fakeFetch,
    handle,
    objects,
    requests,
    failNext: (f) => void next.push(f),
    failAfterNext: (f) => void after.push(f),
    setOffline: (b) => void (offline = b),
    setCors: (c) => void (cors = c),
    etagOf,
  };
}
