// A small client for S3-compatible storage: HEAD, GET, conditional PUT and DELETE, ListObjectsV2,
// and the probe that finds out at Connect whether the storage refuses a save when the file has
// changed. Every request is signed (sigv4.ts) with keys asked for per request and never kept.
//
// Rules (pre-flight rulings F3, F6, F16-F21, F44):
// - every PUT carries `If-None-Match: *` or `If-Match`; there is no unconditional PUT here;
// - every request: `cache: 'no-store'`, `credentials: 'omit'`, `redirect: 'manual'`,
//   `referrerPolicy: 'no-referrer'`, a 30 s timeout (a picture's bytes: 30 s plus 1 s per 20 kB,
//   pre-flight F4 of step 7); it goes only to the endpoint entered (or the
//   bucket's name in front of it, for virtual-hosted addresses);
// - an ETag is stored bare (one pair of surrounding quotes removed; a weak `W/…` ETag is kept
//   whole) and sent back quoted;
// - 5xx (not 501) and 429 are retried three times with backoff, then OfflineError. A conditional
//   PUT that did land the first time answers 412 on a retry: that is a ConflictError on purpose,
//   and the sync engine's lost-answer path takes it from there. No retry on other 4xx;
// - a listing follows every continuation token; a page that fails, or whose body cannot be trusted
//   to be whole (parseListingPage), fails the whole listing;
// - refused before anything is sent: a bucket name outside S3's rules, a key the URL parser would
//   read as another place, plain http to anything but this computer (review M3-a, M3-b);
// - errors carry no body, URL, header, key id or signature: S3Error has a plain sentence, the
//   status and the storage's error code only. Nothing is logged here.
import { signRequest, uriEncode } from './sigv4';
import { AuthRequiredError, ConflictError, MAX_PICTURE_BYTES, OfflineError, PictureTooLargeError, byteTimeoutMs } from '../types';
import type { S3Connection, StorageKeys } from '../../vault/storageKeys';

export type S3Config = Omit<S3Connection, 'conditionalDelete'>;

export interface S3Object {
  key: string;
  /** Bare: without the surrounding quotes. */
  etag: string;
  /** ISO 8601 */
  modified: string;
}

export interface ProbeResult {
  /** The storage refused a create over an existing file, and a replace with a wrong ETag, and took one with the right ETag. */
  conditionalPut: boolean;
  /** The storage refused a delete with a wrong ETag. */
  conditionalDelete: boolean;
  /** The browser could read the ETag header (the bucket's CORS rule exposes it). */
  etagReadable: boolean;
  /** The same bytes gave the same ETag twice, and HEAD, GET and the listing gave the ETag the PUT did. */
  etagStable: boolean;
}

export interface S3Client {
  head(key: string): Promise<{ etag: string; modified: string } | null>;
  get(key: string): Promise<{ text: string; etag: string } | null>;
  /** ConflictError on 412, on 409, and on a missing key with `ifMatch` (nothing is created). */
  put(key: string, text: string, cond: { ifNoneMatch: true } | { ifMatch: string }): Promise<{ etag: string }>;
  /** A picture's bytes as they are, never decoded. */
  getBytes(key: string): Promise<{ bytes: Uint8Array; etag: string } | null>;
  /** As `put`, with the bytes sent as they are under `contentType` (a signed header). */
  putBytes(key: string, bytes: Uint8Array, contentType: string, cond: { ifNoneMatch: true } | { ifMatch: string }): Promise<{ etag: string }>;
  /** A missing key counts as deleted; ConflictError on 412. */
  del(key: string, ifMatch: string): Promise<void>;
  list(prefix: string, delimiter?: '/'): Promise<{ objects: S3Object[]; folders: string[] }>;
  probe(): Promise<ProbeResult>;
}

export interface S3ClientOptions {
  config: S3Config;
  /** The keys, asked for on each request; null (locked or none) is AuthRequiredError. */
  keys(): Promise<StorageKeys | null>;
  fetch?: typeof fetch;
  timeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => Date;
}

// ---- what the writer is told ----

export const S3_TEXT = {
  keysRefused: 'The storage refused these keys.',
  clock: 'This device’s clock is wrong, so the storage refused the request. Set the clock and try again.',
  denied:
    'The storage did not allow this. The access key may not have permission to list, read, write or delete in this bucket. See the setup guide.',
  noBucket: 'The storage has no bucket with that name.',
  elsewhere: 'The storage says this bucket is somewhere else. Check the endpoint and the region.',
  etagHidden:
    'The storage answered, but the browser may not read the ETag header. Add ETag to the exposed headers in the bucket’s CORS settings. See the setup guide.',
  refused: 'The storage refused the request. Try again later.',
  notAnswering:
    'The storage did not answer the browser. The address may be wrong, or the bucket’s CORS settings do not allow this site. See the setup guide.',
  offline: 'You seem to be offline. Try again when you are back online.',
  noConditionalPut:
    'This storage cannot refuse a save when the file has changed on another device, so Inkcomplete cannot keep your text safe there. It was not connected.',
  etagUnsteady: 'This storage does not keep a steady version mark on files, so Inkcomplete cannot sync with it safely.',
  badBucket: 'The bucket name can only hold lower-case letters, digits, hyphens and dots, 3 to 63 characters.',
  badKey: 'That file name cannot be used in the storage.',
  httpsOnly: 'The address must start with https://.',
  unreadableListing: 'The storage keeps sending a listing that cannot be read.',
  badAddress: 'That address is not a storage address. It should look like https://s3.example.com.',
} as const;

const KEY_CODES = ['InvalidAccessKeyId', 'SignatureDoesNotMatch', 'InvalidToken', 'ExpiredToken'];
const ELSEWHERE_CODES = ['Redirect', 'PermanentRedirect', 'TemporaryRedirect', 'AuthorizationHeaderMalformed', 'IllegalLocationConstraintException'];

function sentenceFor(status: number, code: string): string {
  if (code === 'RequestTimeTooSkewed') return S3_TEXT.clock;
  if (KEY_CODES.includes(code) || (status === 401 && !code)) return S3_TEXT.keysRefused;
  if (code === 'AccessDenied' || (status === 403 && !code)) return S3_TEXT.denied;
  if (code === 'NoSuchBucket') return S3_TEXT.noBucket;
  if (ELSEWHERE_CODES.includes(code) || (status >= 300 && status < 400)) return S3_TEXT.elsewhere;
  if (code === 'EtagHidden') return S3_TEXT.etagHidden;
  // Refused here, before anything is sent (review M3-a, M3-b).
  if (code === 'InvalidBucketName') return S3_TEXT.badBucket;
  if (code === 'InvalidKey') return S3_TEXT.badKey;
  if (code === 'InsecureAddress') return S3_TEXT.httpsOnly;
  if (code === 'UnreadableListing') return S3_TEXT.unreadableListing;
  if (code === 'BadAddress') return S3_TEXT.badAddress;
  return S3_TEXT.refused;
}

/** The storage refused a request. Carries only the status and the storage's error code. */
export class S3Error extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(sentenceFor(status, code));
    this.name = 'S3Error';
  }
}

/**
 * A listing page arrived but could not be read whole. Once is waited out like being offline; the
 * provider turns several in a row for one book into an S3Error (ruling, progress.md).
 */
export class UnreadableListingError extends OfflineError {
  constructor() {
    super('The storage sent a listing that could not be read.');
    this.name = 'UnreadableListingError';
  }
}

/** What Connect tells the writer when connecting failed; `online` is navigator.onLine. */
export function explainConnectFailure(error: unknown, online: boolean): string {
  if (error instanceof S3Error) return error.message;
  // An answer that is not a listing (a captive portal, a proxy page) is not a CORS problem.
  if (error instanceof UnreadableListingError) return S3_TEXT.unreadableListing;
  if (error instanceof OfflineError) return online ? S3_TEXT.notAnswering : S3_TEXT.offline;
  return S3_TEXT.refused;
}

/** Why a probe result means the storage is not connected, or null when it may be. */
export function probeRefusal(result: ProbeResult): string | null {
  if (!result.etagReadable) return S3_TEXT.etagHidden;
  if (!result.conditionalPut) return S3_TEXT.noConditionalPut;
  // Ruling (progress.md): a revision that is not steady cannot be trusted to tell a change.
  if (!result.etagStable) return S3_TEXT.etagUnsteady;
  return null;
}

// ---- the client ----

const DEFAULT_TIMEOUT_MS = 30_000;
const RETRIES = 3;
const utf8 = new TextEncoder();
const NO_BODY = [101, 103, 204, 205, 304];

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** One pair of surrounding quotes removed; a weak ETag is kept whole. */
export function bareEtag(raw: string): string {
  const t = raw.trim();
  return t.length >= 2 && t.startsWith('"') && t.endsWith('"') ? t.slice(1, -1) : t;
}

const quoted = (etag: string) => (etag.startsWith('W/') ? etag : `"${etag}"`);

/** The `<Code>` of an S3 XML error, when it is a plain word. */
function codeOf(text: string): string {
  const m = /<Code>\s*([A-Za-z0-9.]{1,64})\s*<\/Code>/.exec(text);
  return m ? m[1] : '';
}

const isoOf = (httpDate: string | null) => {
  const t = httpDate ? Date.parse(httpDate) : NaN;
  return Number.isNaN(t) ? '' : new Date(t).toISOString();
};

interface Answer {
  status: number;
  headers: Headers;
  body: Uint8Array;
  /** A 2xx body over `maxBody` was not read (or not read to the end): its size, or at least the bytes seen. */
  tooLarge?: number;
}

/**
 * A 2xx body, read only up to `maxBody` bytes: a Content-Length above it stops before reading,
 * and a body that turns out longer is cancelled as soon as it passes the limit.
 */
async function boundedBody(response: Response, maxBody: number, abort: () => void): Promise<{ body: Uint8Array; tooLarge?: number }> {
  const declared = Number(response.headers.get('content-length') ?? NaN);
  if (Number.isFinite(declared) && declared > maxBody) {
    abort();
    return { body: new Uint8Array(), tooLarge: declared };
  }
  if (!response.body) {
    const all = new Uint8Array(await response.arrayBuffer());
    return all.byteLength > maxBody ? { body: new Uint8Array(), tooLarge: all.byteLength } : { body: all };
  }
  const reader = response.body.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBody) {
      await reader.cancel().catch(() => undefined);
      abort();
      return { body: new Uint8Array(), tooLarge: total };
    }
    parts.push(value);
  }
  const body = new Uint8Array(total);
  let at = 0;
  for (const part of parts) {
    body.set(part, at);
    at += part.byteLength;
  }
  return { body };
}

/** S3's bucket naming rules: lower-case letters, digits, hyphens and dots, 3 to 63 characters, a letter or digit at each end. */
const BUCKET_RE = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/;
/** Plain http is allowed only for a storage on this computer. */
const LOOPBACK = ['localhost', '127.0.0.1', '[::1]'];

/**
 * A key (or listing prefix) the URL parser would read as another place: a `.` or `..` segment, a
 * leading `/`, or a control character (NUL included). A trailing `/` is allowed (a prefix).
 */
function unsafeKey(key: string): boolean {
  if (key.startsWith('/') || /[\u0000-\u001f\u007f]/.test(key)) return true;
  return key.split('/').some((segment) => segment === '.' || segment === '..');
}

/**
 * One page of a ListObjectsV2 answer, or null when it cannot be trusted to be whole: not XML,
 * a `parsererror` anywhere in it (Chrome keeps the root of a cut-short body and puts one inside;
 * review I1), a `Contents` without `Key` or `ETag`, a `CommonPrefixes` without `Prefix`, a
 * `KeyCount` that disagrees with what is listed, truncated without a token, or a key that is not
 * valid URL encoding. Keys and prefixes are decoded; ETags are bare.
 *
 * Self-contained on purpose (no outside names), so an e2e test can run it in a real browser.
 */
export function parseListingPage(xml: string): {
  objects: { key: string; etag: string; modified: string }[];
  folders: string[];
  token: string | null;
} | null {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const root = doc.documentElement;
  if (!root || root.localName !== 'ListBucketResult') return null;
  if (doc.getElementsByTagName('parsererror').length > 0) return null;
  for (const el of Array.from(root.getElementsByTagName('*'))) if (el.localName === 'parsererror') return null;
  const textOf = (parent: Element, name: string): string | null => {
    for (const child of Array.from(parent.children)) if (child.localName === name) return child.textContent ?? '';
    return null;
  };
  const encoded = textOf(root, 'EncodingType') === 'url';
  const objects: { key: string; etag: string; modified: string }[] = [];
  const folders: string[] = [];
  try {
    const name = (s: string) => (encoded ? decodeURIComponent(s.replace(/\+/g, ' ')) : s);
    for (const el of Array.from(root.children)) {
      if (el.localName === 'Contents') {
        const key = textOf(el, 'Key');
        const etag = textOf(el, 'ETag');
        if (key === null || etag === null) return null;
        const t = etag.trim();
        const modified = Date.parse(textOf(el, 'LastModified') ?? '');
        objects.push({
          key: name(key),
          etag: t.length >= 2 && t.startsWith('"') && t.endsWith('"') ? t.slice(1, -1) : t,
          modified: Number.isNaN(modified) ? '' : new Date(modified).toISOString(),
        });
      } else if (el.localName === 'CommonPrefixes') {
        const prefix = textOf(el, 'Prefix');
        if (prefix === null) return null;
        folders.push(name(prefix));
      }
    }
  } catch {
    return null; // a key that is not valid URL encoding (review M3-e)
  }
  const count = textOf(root, 'KeyCount');
  // KeyCount counts the common prefixes too.
  if (count !== null && Number(count) !== objects.length + folders.length) return null;
  const truncated = textOf(root, 'IsTruncated') === 'true';
  const token = truncated ? textOf(root, 'NextContinuationToken') : null;
  if (truncated && !token) return null;
  return { objects, folders, token };
}

/**
 * The one form of a storage address, used wherever it is saved or compared (review M4a-5): the
 * scheme and the host only, the host in lower case without a trailing dot, the port only when it
 * is not the default. An address with a user name, a path, a query or a fragment is refused
 * (S3Error 'BadAddress'): `https://s3.example.com%2f@evil.com` reads as one host but is another.
 * Plain http is refused (S3Error 'InsecureAddress') except for this computer (review M3-b).
 */
export function normaliseEndpoint(typed: string): string {
  const text = typed.trim();
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new S3Error(0, 'BadAddress');
  }
  const authority = text.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '');
  if (
    (url.protocol !== 'https:' && url.protocol !== 'http:') ||
    !/^https?:\/\//i.test(text) ||
    url.hostname === '' ||
    /[@?#\\]/.test(authority) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (url.pathname !== '/' && url.pathname !== '')
  ) {
    throw new S3Error(0, 'BadAddress');
  }
  if (url.protocol === 'http:' && !LOOPBACK.includes(url.hostname)) throw new S3Error(0, 'InsecureAddress');
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (host === '') throw new S3Error(0, 'BadAddress');
  return `${url.protocol}//${host}${url.port ? `:${url.port}` : ''}`;
}

/** An IP address has no sub-domains, so a bucket can only be reached by path there (review M-P1-d). */
export function isIpHost(hostname: string): boolean {
  return hostname.startsWith('[') || /^\d+\.\d+\.\d+\.\d+$/.test(hostname);
}

export function createS3Client(options: S3ClientOptions): S3Client {
  const { config } = options;
  // Checked here too, not only by the form: nothing is ever sent elsewhere or in clear (review M3-a, M3-b, M-P1-c).
  const endpoint = new URL(normaliseEndpoint(config.endpoint));
  if (!BUCKET_RE.test(config.bucket)) throw new S3Error(0, 'InvalidBucketName');
  const pathStyle = config.pathStyle || isIpHost(endpoint.hostname);
  const expectedHost = pathStyle ? endpoint.host : `${config.bucket}.${endpoint.host}`;
  const fetchImpl = options.fetch ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const sleep = options.sleep ?? defaultSleep;
  const now = options.now ?? (() => new Date());

  /** The URL of `key` ('' for the bucket), with `query` pairs encoded the way the signature does. */
  function urlOf(key: string, query: [string, string][] = []): URL {
    if (unsafeKey(key)) throw new S3Error(0, 'InvalidKey');
    const path = key === '' ? '' : `/${uriEncode(key, true)}`;
    const base = pathStyle
      ? `${endpoint.protocol}//${endpoint.host}/${uriEncode(config.bucket, false)}${path}`
      : `${endpoint.protocol}//${config.bucket}.${endpoint.host}${path || '/'}`;
    const search = query.map(([n, v]) => `${uriEncode(n, false)}=${uriEncode(v, false)}`).join('&');
    const url = new URL(search ? `${base}?${search}` : base);
    if (url.host !== expectedHost) throw new S3Error(0, 'InvalidKey');
    return url;
  }

  async function once(method: string, url: URL, headers: Record<string, string>, body: Uint8Array, waitMs: number, maxBody?: number): Promise<Answer> {
    const keys = await options.keys();
    if (!keys) throw new AuthRequiredError('The storage keys are locked or not saved on this device.');
    const signed = await signRequest({ method, url, headers, body, region: config.region, ...keys, now: now() });
    delete signed.host; // the browser sets it from the URL, to the same value
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timedOut = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new OfflineError('The storage did not answer in time.'));
      }, waitMs);
    });
    const request = (async (): Promise<Answer> => {
      const response = await fetchImpl(url.href, {
        method,
        headers: signed,
        body: method === 'PUT' ? (body as Uint8Array<ArrayBuffer>) : undefined,
        cache: 'no-store',
        credentials: 'omit',
        redirect: 'manual',
        referrerPolicy: 'no-referrer',
        mode: 'cors',
        signal: controller.signal,
      });
      // A redirect seen with redirect: 'manual' is opaque (status 0): the address is not the bucket's.
      if (response.type === 'opaqueredirect') return { status: 301, headers: new Headers(), body: new Uint8Array() };
      if (maxBody !== undefined && response.status >= 200 && response.status < 300 && method === 'GET') {
        return { status: response.status, headers: response.headers, ...(await boundedBody(response, maxBody, () => controller.abort())) };
      }
      const buffer = NO_BODY.includes(response.status) || method === 'HEAD' ? new ArrayBuffer(0) : await response.arrayBuffer();
      return { status: response.status, headers: response.headers, body: new Uint8Array(buffer) };
    })();
    request.catch(() => undefined); // its rejection after a timeout is expected
    try {
      return await Promise.race([request, timedOut]);
    } catch (error) {
      if (error instanceof OfflineError || error instanceof AuthRequiredError) throw error;
      // fetch failing: offline, the address not answering, or a CORS refusal (the browser
      // reports them alike), or the body cut off on the way.
      throw new OfflineError('The storage could not be reached.');
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * A request, retried on 5xx (not 501) and 429; answers with a status in `allow` or 2xx are
   * returned. `waitMs`: how long each attempt may take (default: the timeout).
   */
  async function send(
    method: string,
    url: URL,
    opts: { headers?: Record<string, string>; body?: Uint8Array; allow?: number[]; waitMs?: number; maxBody?: number } = {},
  ): Promise<Answer> {
    for (let attempt = 0; ; attempt++) {
      const answer = await once(method, url, opts.headers ?? {}, opts.body ?? new Uint8Array(), opts.waitMs ?? timeoutMs, opts.maxBody);
      const { status } = answer;
      if ((status >= 200 && status < 300) || opts.allow?.includes(status)) return answer;
      const code = codeOf(new TextDecoder().decode(answer.body));
      const retryable = status === 429 || (status >= 500 && status !== 501);
      if (!retryable) {
        if (status === 412 || status === 409) throw new ConflictError(`The storage refused the change (${status}).`);
        throw new S3Error(status, code);
      }
      if (attempt >= RETRIES) throw new OfflineError('The storage is not answering right now.');
      await sleep(500 * 2 ** attempt + Math.floor(Math.random() * 250));
    }
  }

  function etagFrom(answer: Answer): string {
    const raw = answer.headers.get('etag');
    if (!raw) throw new S3Error(answer.status, 'EtagHidden');
    return bareEtag(raw);
  }

  async function head(key: string) {
    const answer = await send('HEAD', urlOf(key), { allow: [404] });
    if (answer.status === 404) return null;
    return { etag: etagFrom(answer), modified: isoOf(answer.headers.get('last-modified')) };
  }

  /** The body of `key` as it came, or null when there is none. `maxBody`: refuse a longer body (PictureTooLargeError). */
  async function getBody(key: string, waitMs: number, maxBody?: number): Promise<{ body: Uint8Array; etag: string } | null> {
    const answer = await send('GET', urlOf(key), { allow: [404], waitMs, maxBody });
    if (answer.status === 404) {
      const code = codeOf(new TextDecoder().decode(answer.body));
      if (code === 'NoSuchBucket') throw new S3Error(404, code);
      return null;
    }
    if (answer.tooLarge !== undefined) throw new PictureTooLargeError(key, answer.tooLarge);
    return { body: answer.body, etag: etagFrom(answer) };
  }

  async function get(key: string) {
    const got = await getBody(key, timeoutMs);
    return got && { text: new TextDecoder('utf-8', { ignoreBOM: true }).decode(got.body), etag: got.etag };
  }

  /**
   * The size is not known before the answer: the time a picture of the largest size may take.
   * More than MAX_PICTURE_BYTES is PictureTooLargeError (carrying the key), never read whole.
   */
  async function getBytes(key: string) {
    const got = await getBody(key, byteTimeoutMs(MAX_PICTURE_BYTES, timeoutMs), MAX_PICTURE_BYTES);
    return got && { bytes: got.body, etag: got.etag };
  }

  async function put(key: string, text: string, cond: { ifNoneMatch: true } | { ifMatch: string }) {
    return putBody(key, utf8.encode(text), 'text/plain; charset=utf-8', cond, timeoutMs);
  }

  async function putBytes(key: string, bytes: Uint8Array, contentType: string, cond: { ifNoneMatch: true } | { ifMatch: string }) {
    return putBody(key, bytes, contentType, cond, byteTimeoutMs(bytes.byteLength, timeoutMs));
  }

  async function putBody(key: string, body: Uint8Array, contentType: string, cond: { ifNoneMatch: true } | { ifMatch: string }, waitMs: number) {
    const headers: Record<string, string> = { 'content-type': contentType };
    if ('ifMatch' in cond) headers['if-match'] = quoted(cond.ifMatch);
    else headers['if-none-match'] = '*';
    const answer = await send('PUT', urlOf(key), { headers, body, allow: [404], waitMs });
    if (answer.status === 404) {
      const code = codeOf(new TextDecoder().decode(answer.body));
      // The file is gone: a replace of a missing file is a conflict, and nothing was created.
      if ('ifMatch' in cond && code !== 'NoSuchBucket') throw new ConflictError('The file is no longer there.');
      throw new S3Error(404, code);
    }
    return { etag: etagFrom(answer) };
  }

  async function del(key: string, ifMatch: string) {
    const answer = await send('DELETE', urlOf(key), { headers: { 'if-match': quoted(ifMatch) }, allow: [404] });
    if (answer.status === 404 && codeOf(new TextDecoder().decode(answer.body)) === 'NoSuchBucket') {
      throw new S3Error(404, 'NoSuchBucket');
    }
  }

  async function list(prefix: string, delimiter?: '/') {
    const objects: S3Object[] = [];
    const folders: string[] = [];
    let token: string | null = null;
    do {
      const query: [string, string][] = [
        ['list-type', '2'],
        ['prefix', prefix],
        ['max-keys', '1000'],
        ['encoding-type', 'url'],
      ];
      if (delimiter) query.push(['delimiter', delimiter]);
      if (token !== null) query.push(['continuation-token', token]);
      if (unsafeKey(prefix)) throw new S3Error(0, 'InvalidKey');
      const answer = await send('GET', urlOf('', query));
      const page = parseListingPage(new TextDecoder().decode(answer.body));
      if (!page) throw new UnreadableListingError();
      objects.push(...page.objects);
      folders.push(...page.folders);
      token = page.token;
    } while (token !== null);
    return { objects, folders };
  }

  /**
   * Deletes the probe's own file (a random name nobody else writes), for cleaning up only: with
   * its current ETag, or without a condition when the browser may not read the ETag.
   */
  /**
   * Deletes the probe file, but only if it holds the probe's own text: a file already at that name
   * is not this probe's (review M3-c). With the ETag hidden the delete has no condition.
   */
  async function removeProbe(key: string, body: string): Promise<void> {
    const answer = await send('GET', urlOf(key), { allow: [404] });
    if (answer.status === 404 || new TextDecoder().decode(answer.body) !== body) return;
    const etag = answer.headers.get('etag');
    await send('DELETE', urlOf(key), etag ? { headers: { 'if-match': quoted(bareEtag(etag)) }, allow: [404, 412] } : { allow: [404] });
  }

  /**
   * Finds out what the storage honours, on a file of its own under `<folder>/.inkcomplete/`:
   * list (1 key) → create → read the ETag → create again (412 expected) → replace with the same
   * bytes and the right ETag (200 and the same ETag expected) → replace with a wrong ETag (412)
   * → HEAD, GET and the listing agree → delete with a wrong ETag (412: conditional delete) →
   * delete → replace the deleted file (refused: creates nothing). Leaves nothing behind, also
   * when a step fails (best effort). Failures to reach the storage at all are thrown (S3Error,
   * OfflineError, AuthRequiredError).
   */
  async function probe(): Promise<ProbeResult> {
    const folder = config.prefix ? `${config.prefix}/` : '';
    const random = Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join('');
    const key = `${folder}.inkcomplete/probe-${random}`;
    const body = `Inkcomplete checks this storage. This file can be deleted. ${random}`;
    const result: ProbeResult = { conditionalPut: true, conditionalDelete: false, etagReadable: true, etagStable: true };
    let made = false;
    let gone = false;
    const refusedWith412 = async (run: () => Promise<unknown>): Promise<boolean> => {
      try {
        await run();
        return false;
      } catch (e) {
        if (e instanceof ConflictError) return true;
        if (e instanceof S3Error && (e.status === 400 || e.status === 501)) return false; // header not supported
        throw e;
      }
    };
    try {
      await list(folder, '/');
      let etag: string;
      try {
        made = true; // from here a file may exist, even if the answer is lost
        etag = (await put(key, body, { ifNoneMatch: true })).etag;
      } catch (e) {
        if (e instanceof S3Error && e.code === 'EtagHidden') return { ...result, etagReadable: false, conditionalPut: false, etagStable: false };
        if (e instanceof S3Error && (e.status === 400 || e.status === 501)) {
          made = false;
          return { ...result, conditionalPut: false, etagStable: false };
        }
        throw e;
      }
      if (etag.startsWith('W/')) result.conditionalPut = false; // a weak ETag cannot guard a write
      if (!(await refusedWith412(() => put(key, body, { ifNoneMatch: true })))) result.conditionalPut = false;
      try {
        // A new ETag for the same bytes is fine (Amazon gives one per upload to objects encrypted
        // with SSE-KMS); only one object whose mark differs between answers is unsteady (review M-P1-a).
        etag = (await put(key, body, { ifMatch: etag })).etag;
      } catch (e) {
        if (!(e instanceof ConflictError) && !(e instanceof S3Error && (e.status === 400 || e.status === 501))) throw e;
        result.conditionalPut = false; // the right ETag was refused
      }
      if (!(await refusedWith412(() => put(key, body, { ifMatch: `${etag}-not-this` })))) result.conditionalPut = false;
      // Without conditions the last put may have replaced it: read the ETag the storage has now.
      const [headed, got, listed] = [await head(key), await get(key), await list(key)];
      const listedEtag = listed.objects.find((o) => o.key === key)?.etag;
      if (headed?.etag !== etag || got?.etag !== etag || listedEtag !== etag) result.etagStable = false;
      etag = headed?.etag ?? etag;
      if (await refusedWith412(() => del(key, `${etag}-not-this`))) result.conditionalDelete = true;
      else gone = (await head(key)) === null;
      if (!gone) {
        await del(key, etag);
        gone = true;
      }
      // A replace of a file that is gone must create nothing, or a file deleted on another device
      // could come back (review M3-g).
      if (!(await refusedWith412(() => put(key, body, { ifMatch: etag })))) {
        result.conditionalPut = false;
        gone = false; // it may be there again: removed below
      }
      return result;
    } finally {
      if (made && !gone) await removeProbe(key, body).catch(() => undefined);
    }
  }

  return { head, get, put, getBytes, putBytes, del, list, probe };
}
