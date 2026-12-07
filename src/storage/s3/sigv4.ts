// AWS Signature Version 4 for S3 requests, over WebCrypto. No dependency.
//
// The canonical request follows S3's rules: the path is not normalised, and each segment is
// percent-encoded exactly once (unreserved A-Z a-z 0-9 - . _ ~ kept, everything else as upper-case
// %XX of its UTF-8 bytes). A URL that already holds percent-escapes is decoded segment by segment
// first, so a key is never encoded twice. Query names and values are encoded the same way (a `/`
// too) and sorted by encoded name, then value; a `+` in a query is a plus, not a space.
//
// Signed headers: `host` (from the URL, with a non-default port), `x-amz-date`,
// `x-amz-content-sha256` (the real SHA-256 of the body; never UNSIGNED-PAYLOAD), and every header
// given (the S3 client gives only content-type, if-match and if-none-match). Header names are
// lower-cased; values trimmed with inner runs of spaces collapsed.
//
// The secret key is used only as HMAC key material; it is never put in a returned header, a
// string or an error.

export interface SignInput {
  method: string;
  url: URL;
  headers: Record<string, string>;
  body: Uint8Array;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  now: Date;
}

export const EMPTY_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
const ALGORITHM = 'AWS4-HMAC-SHA256';
/** Never signed by signRequest: set by the browser, or produced here. */
const UNSIGNED = new Set(['host', 'authorization', 'content-length', 'user-agent', 'connection', 'expect']);

const utf8 = new TextEncoder();
const hex = (bytes: ArrayBuffer) => Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');

export async function sha256Hex(data: Uint8Array): Promise<string> {
  return hex(await crypto.subtle.digest('SHA-256', data as Uint8Array<ArrayBuffer>));
}

const UNRESERVED = /[A-Za-z0-9\-._~]/;

/** S3's URI encoding: unreserved characters kept, `/` kept when `keepSlash`, all else %XX (UTF-8). */
export function uriEncode(text: string, keepSlash: boolean): string {
  let out = '';
  for (const ch of text) {
    if (UNRESERVED.test(ch) || (keepSlash && ch === '/')) out += ch;
    else for (const b of utf8.encode(ch)) out += `%${b.toString(16).toUpperCase().padStart(2, '0')}`;
  }
  return out;
}

/** Percent-decoding only (no `+` → space). A malformed escape is taken literally. */
function decode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

function canonicalPath(url: URL): string {
  const path = url.pathname || '/';
  return path
    .split('/')
    .map((segment) => uriEncode(decode(segment), false))
    .join('/');
}

function canonicalQuery(url: URL): string {
  const pairs = url.search
    .replace(/^\?/, '')
    .split('&')
    .filter((part) => part !== '')
    .map((part) => {
      const at = part.indexOf('=');
      const name = at < 0 ? part : part.slice(0, at);
      const value = at < 0 ? '' : part.slice(at + 1);
      return [uriEncode(decode(name), false), uriEncode(decode(value), false)] as const;
    });
  pairs.sort(([an, av], [bn, bv]) => (an < bn ? -1 : an > bn ? 1 : av < bv ? -1 : av > bv ? 1 : 0));
  return pairs.map(([n, v]) => `${n}=${v}`).join('&');
}

const headerValue = (value: string) => value.trim().replace(/\s+/g, ' ');

/** `20261207T101112Z` */
function amzDate(now: Date): string {
  return now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

async function hmac(key: BufferSource, data: string): Promise<ArrayBuffer> {
  const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return crypto.subtle.sign('HMAC', k, utf8.encode(data));
}

async function signingKey(secret: string, date: string, region: string, service: string): Promise<ArrayBuffer> {
  const seed = utf8.encode(`AWS4${secret}`);
  try {
    const kDate = await hmac(seed, date);
    const kRegion = await hmac(kDate, region);
    const kService = await hmac(kRegion, service);
    return await hmac(kService, 'aws4_request');
  } finally {
    seed.fill(0);
  }
}

export interface SignedParts {
  /** The headers to send (names lower-cased), with `authorization`. Includes `host`, which fetch sets itself. */
  headers: Record<string, string>;
  canonicalRequest: string;
  stringToSign: string;
  signature: string;
}

/**
 * Signs exactly the headers given, plus `host` and `x-amz-date`, for any service and payload hash.
 * For tests against Amazon's published test suite and for the fake S3's check; the app uses signRequest.
 */
export async function signParts(i: SignInput & { service: string; payloadHash: string }): Promise<SignedParts> {
  const date = amzDate(i.now);
  const day = date.slice(0, 8);
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(i.headers)) {
    const n = name.toLowerCase();
    if (n !== 'host' && n !== 'authorization') headers[n] = headerValue(value);
  }
  headers.host = i.url.host;
  headers['x-amz-date'] = date;
  const names = Object.keys(headers).sort();
  const signedHeaders = names.join(';');
  const canonicalRequest = [
    i.method.toUpperCase(),
    canonicalPath(i.url),
    canonicalQuery(i.url),
    names.map((n) => `${n}:${headers[n]}\n`).join(''),
    signedHeaders,
    i.payloadHash,
  ].join('\n');
  const scope = `${day}/${i.region}/${i.service}/aws4_request`;
  const stringToSign = [ALGORITHM, date, scope, await sha256Hex(utf8.encode(canonicalRequest))].join('\n');
  const key = await signingKey(i.secretAccessKey, day, i.region, i.service);
  const signature = hex(await hmac(key, stringToSign));
  headers.authorization = `${ALGORITHM} Credential=${i.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
  return { headers, canonicalRequest, stringToSign, signature };
}

/**
 * The headers to send for an S3 request: those given (lower-cased), `host`, `x-amz-date`,
 * `x-amz-content-sha256` and `authorization`. The caller drops `host` before fetch (the browser
 * sets it from the URL, to the same value).
 */
export async function signRequest(i: SignInput): Promise<Record<string, string>> {
  const payloadHash = await sha256Hex(i.body);
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(i.headers)) {
    if (!UNSIGNED.has(name.toLowerCase())) headers[name.toLowerCase()] = value;
  }
  headers['x-amz-content-sha256'] = payloadHash;
  return (await signParts({ ...i, headers, service: 's3', payloadHash })).headers;
}
