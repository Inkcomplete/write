import { describe, expect, it } from 'vitest';
import { FAKE_S3_BUCKET, FAKE_S3_ENDPOINT, FAKE_S3_ORIGIN, createFakeS3 } from './fakeS3';

// The fake as a server sees it (for the e2e HTTP helper): CORS preflight and headers.
describe('fake S3 as a server', () => {
  const url = `${FAKE_S3_ENDPOINT}/${FAKE_S3_BUCKET}/k.md`;
  const preflight = () =>
    new Request(url, {
      method: 'OPTIONS',
      headers: { origin: FAKE_S3_ORIGIN, 'access-control-request-method': 'PUT', 'access-control-request-headers': 'authorization,if-match' },
    });

  it('answers a preflight with the methods and the headers asked for', async () => {
    const answer = await createFakeS3().handle(preflight());
    expect(answer.status).toBe(200);
    expect(answer.headers.get('access-control-allow-origin')).toBe(FAKE_S3_ORIGIN);
    expect(answer.headers.get('access-control-allow-methods')).toBe('GET, PUT, DELETE, HEAD');
    expect(answer.headers.get('access-control-allow-headers')).toBe('authorization,if-match');
  });

  it('exposes ETag only when told to; without a CORS rule the preflight fails', async () => {
    const get = () => new Request(url, { headers: { origin: FAKE_S3_ORIGIN } });
    const unsigned = createFakeS3({ checkSignatures: false });
    unsigned.objects.set('k.md', { body: new Uint8Array([120]), etag: '"x"', modified: new Date(0).toISOString() });
    expect((await unsigned.handle(get())).headers.get('access-control-expose-headers')).toBe('ETag');
    unsigned.setCors('no-expose-etag');
    const hidden = await unsigned.handle(get());
    expect(hidden.headers.get('access-control-allow-origin')).toBe(FAKE_S3_ORIGIN);
    expect(hidden.headers.get('access-control-expose-headers')).toBeNull();
    unsigned.setCors('none');
    expect((await unsigned.handle(preflight())).status).toBe(403);
    expect((await unsigned.handle(get())).headers.get('access-control-allow-origin')).toBeNull();
  });

  it('gives the same bytes the same ETag, and other bytes another', async () => {
    const fake = createFakeS3();
    expect(await fake.etagOf('same')).toBe(await fake.etagOf(new TextEncoder().encode('same')));
    expect(await fake.etagOf('same')).not.toBe(await fake.etagOf('other'));
    expect(await fake.etagOf('same')).toMatch(/^"[0-9a-f]{32}"$/);
  });
});
