import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { EMPTY_SHA256, sha256Hex, signParts, signRequest, uriEncode, type SignInput } from './sigv4';

interface SuiteCase {
  name: string;
  method: string;
  target: string;
  host: string;
  headers: [string, string][];
  body: string;
  signBody: boolean;
  canonicalRequest: string;
  stringToSign: string;
  signature: string;
  authorization: string;
}
const fixture = <T>(name: string): T => JSON.parse(readFileSync(`src/storage/s3/fixtures/${name}`, 'utf8')) as T;
const suite = fixture<{
  credentials: { accessKeyId: string; secretAccessKey: string };
  region: string;
  service: string;
  timestamp: string;
  cases: SuiteCase[];
}>('aws-sigv4-test-suite.json');
const s3Example = fixture<{
  secretAccessKey: string;
  region: string;
  timestamp: string;
  method: string;
  url: string;
  headers: Record<string, string>;
  canonicalRequest: string;
  stringToSign: string;
  signature: string;
}>('s3-get-object-example.json');

const utf8 = (text: string) => new TextEncoder().encode(text);

// Obviously fake credentials for everything but the published vectors.
const FAKE = { accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'test-secret-not-real' };
const NOW = new Date('2026-12-07T10:11:12Z');

const input = (over: Partial<SignInput> = {}): SignInput => ({
  method: 'GET',
  url: new URL('https://bucket.s3.eu-north-1.example.test/inkcomplete/book/project.json'),
  headers: {},
  body: new Uint8Array(),
  region: 'eu-north-1',
  ...FAKE,
  now: NOW,
  ...over,
});

const canonical = async (over: Partial<SignInput> = {}) => {
  const i = input(over);
  return (await signParts({ ...i, service: 's3', payloadHash: await sha256Hex(i.body) })).canonicalRequest;
};

describe('Amazon’s published Signature Version 4 test suite', () => {
  for (const c of suite.cases) {
    it(c.name, async () => {
      const body = utf8(c.body);
      const headers: Record<string, string> = Object.fromEntries(c.headers);
      if (c.signBody) headers['X-Amz-Content-Sha256'] = await sha256Hex(body);
      const out = await signParts({
        method: c.method,
        url: new URL(`https://${c.host}${c.target}`),
        headers,
        body,
        region: suite.region,
        service: suite.service,
        payloadHash: await sha256Hex(body),
        ...suite.credentials,
        now: new Date(suite.timestamp),
      });
      expect(out.canonicalRequest).toBe(c.canonicalRequest);
      expect(out.stringToSign).toBe(c.stringToSign);
      expect(out.signature).toBe(c.signature);
      expect(out.headers.authorization).toBe(c.authorization);
    });
  }
});

describe('Amazon’s S3 example (GET object)', () => {
  it('reproduces the canonical request, string to sign and signature', async () => {
    const out = await signParts({
      method: s3Example.method,
      url: new URL(s3Example.url),
      headers: { ...s3Example.headers, 'x-amz-content-sha256': EMPTY_SHA256 },
      body: new Uint8Array(),
      region: s3Example.region,
      service: 's3',
      payloadHash: EMPTY_SHA256,
      accessKeyId: 'AKIDEXAMPLE',
      secretAccessKey: s3Example.secretAccessKey,
      now: new Date(s3Example.timestamp),
    });
    expect(out.canonicalRequest).toBe(s3Example.canonicalRequest);
    expect(out.stringToSign).toBe(s3Example.stringToSign);
    expect(out.signature).toBe(s3Example.signature);
  });

  it('signRequest gives the same signature (it adds x-amz-content-sha256 itself)', async () => {
    const headers = await signRequest({
      method: 'GET',
      url: new URL(s3Example.url),
      headers: s3Example.headers,
      body: new Uint8Array(),
      region: s3Example.region,
      accessKeyId: 'AKIDEXAMPLE',
      secretAccessKey: s3Example.secretAccessKey,
      now: new Date(s3Example.timestamp),
    });
    expect(headers.authorization).toBe(
      `AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=${s3Example.signature}`,
    );
  });
});

describe('canonical URI', () => {
  it('encodes a space as %20 and + as %2B, keeps / between segments', async () => {
    const url = new URL('https://h.example.test/');
    url.pathname = `/inkcomplete/${uriEncode('my book+notes', false)}/scenes/a.md`;
    expect((await canonical({ url })).split('\n')[1]).toBe('/inkcomplete/my%20book%2Bnotes/scenes/a.md');
  });

  it('encodes non-ASCII as UTF-8 percent-encoding, upper-case hex', async () => {
    const url = new URL(`https://h.example.test/${uriEncode('Café ሴ 😀', false)}`);
    expect((await canonical({ url })).split('\n')[1]).toBe('/Caf%C3%A9%20%E1%88%B4%20%F0%9F%98%80');
  });

  it('encodes each segment once: an already encoded path is not encoded again', async () => {
    expect((await canonical({ url: new URL('https://h.example.test/a%20b/c%2Bd') })).split('\n')[1]).toBe('/a%20b/c%2Bd');
    // The URL parser encodes a raw space itself; the result is the same.
    expect((await canonical({ url: new URL('https://h.example.test/a b') })).split('\n')[1]).toBe('/a%20b');
  });

  it('encodes characters the URL parser leaves alone (* ! \' ( ) and an encoded slash in a segment)', async () => {
    const url = new URL(`https://h.example.test/${uriEncode("a*b!c'd(e)f/g", false)}`);
    expect((await canonical({ url })).split('\n')[1]).toBe('/a%2Ab%21c%27d%28e%29f%2Fg');
  });

  it('the bucket root is /', async () => {
    expect((await canonical({ url: new URL('https://bucket.h.example.test') })).split('\n')[1]).toBe('/');
  });
});

describe('canonical query string', () => {
  it('sorts by encoded name, then value; encodes names and values strictly', async () => {
    const url = new URL('https://h.example.test/bucket');
    url.search = '?prefix=a%2Bb%20c%2F&list-type=2&delimiter=%2F&b=2&b=1&continuation-token=x%3Dy';
    expect((await canonical({ url })).split('\n')[2]).toBe(
      'b=1&b=2&continuation-token=x%3Dy&delimiter=%2F&list-type=2&prefix=a%2Bb%20c%2F',
    );
  });

  it('a + in the query is a plus, not a space; a name with no value gets =', async () => {
    const url = new URL('https://h.example.test/bucket?acl&prefix=a+b');
    expect((await canonical({ url })).split('\n')[2]).toBe('acl=&prefix=a%2Bb');
  });
});

describe('headers', () => {
  it('lower-cases and sorts names; trims values and collapses inner spaces', async () => {
    const lines = (await canonical({ headers: { 'If-None-Match': '  *  ', 'Content-Type': 'text/plain;   charset=utf-8' } })).split('\n');
    expect(lines.slice(3, 9)).toEqual([
      'content-type:text/plain; charset=utf-8',
      'host:bucket.s3.eu-north-1.example.test',
      'if-none-match:*',
      `x-amz-date:20261207T101112Z`,
      '',
      'content-type;host;if-none-match;x-amz-date',
    ]);
  });

  it('signRequest signs host, x-amz-content-sha256, x-amz-date and the given headers, and returns them', async () => {
    const body = utf8('Chapter one.\r\n');
    const out = await signRequest(input({ method: 'PUT', body, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'If-Match': '"abc"' } }));
    expect(out['x-amz-content-sha256']).toBe(await sha256Hex(body));
    expect(out['x-amz-date']).toBe('20261207T101112Z');
    expect(out.host).toBe('bucket.s3.eu-north-1.example.test');
    expect(out['content-type']).toBe('text/plain; charset=utf-8');
    expect(out['if-match']).toBe('"abc"');
    expect(out.authorization).toMatch(
      /^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\/20261207\/eu-north-1\/s3\/aws4_request, SignedHeaders=content-type;host;if-match;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/,
    );
  });

  it('an empty body is signed with the SHA-256 of the empty string', async () => {
    const out = await signRequest(input());
    expect(out['x-amz-content-sha256']).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(EMPTY_SHA256).toBe(out['x-amz-content-sha256']);
  });

  it('a custom port is part of host; a default port is not', async () => {
    expect((await signRequest(input({ url: new URL('http://127.0.0.1:9000/bucket/key') }))).host).toBe('127.0.0.1:9000');
    expect((await signRequest(input({ url: new URL('https://h.example.test:443/bucket/key') }))).host).toBe('h.example.test');
  });

  it('a host or authorization header passed in is ignored: host always comes from the URL', async () => {
    const out = await signRequest(input({ headers: { Host: 'elsewhere.example.test', Authorization: 'x' } }));
    expect(out.host).toBe('bucket.s3.eu-north-1.example.test');
    expect(out.authorization).toMatch(/SignedHeaders=host;x-amz-content-sha256;x-amz-date,/);
  });
});

describe('the secret', () => {
  it('never appears in the returned headers', async () => {
    const secret = 'test-secret-not-real/with+awkward=chars';
    const out = await signRequest(input({ secretAccessKey: secret, method: 'PUT', body: utf8(secret) }));
    expect(JSON.stringify(out)).not.toContain(secret);
    expect(JSON.stringify(out)).not.toContain(encodeURIComponent(secret));
  });

  it('a different secret, date, region, method, body or header gives a different signature', async () => {
    const sig = async (over: Partial<SignInput>) => (await signRequest(input(over))).authorization.split('Signature=')[1];
    const base = await sig({});
    expect(await sig({})).toBe(base);
    for (const over of [
      { secretAccessKey: 'test-secret-not-real-2' },
      { now: new Date('2026-12-07T10:11:13Z') },
      { region: 'us-east-1' },
      { method: 'HEAD' },
      { body: utf8('x') },
      { headers: { 'if-none-match': '*' } },
      { url: new URL('https://bucket.s3.eu-north-1.example.test/inkcomplete/book/project.json?x=1') },
    ] as Partial<SignInput>[]) {
      expect(await sig(over)).not.toBe(base);
    }
  });
});
