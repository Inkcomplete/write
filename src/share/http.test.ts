// The sharing HTTP helper (step 11 T5; plan D21): the sign-in in the Authorization header only,
// to the named hosts only, a timeout, one retry after 401, a few after 429 / 5xx, a failed fetch
// as "offline", and nothing logged.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OFFLINE_TEXT, ShareHttpError, createShareHttp } from './http';
import { ShareError } from './targets';

const TOKEN = 'fake-token-1';
const URL_OK = 'https://www.googleapis.com/drive/v3/files/abc?fields=id';

function answer(status: number, body: unknown = {}, headers: Record<string, string> = {}): Response {
  return new Response(status === 204 ? null : JSON.stringify(body), { status, headers });
}
const googleError = (status: number, reason: string) => answer(status, { error: { code: status, message: 'The words of Google, with a secret-looking-thing', errors: [{ reason, message: 'more words' }] } });

function setup(answers: Array<Response | Error | (() => Promise<Response>)>, options: { timeoutMs?: number; uploadTimeoutMs?: number } = {}) {
  let n = 0;
  const tokens: boolean[] = [];
  const sleeps: number[] = [];
  let invalidated = 0;
  const calls: Array<{ url: string; method: string; headers: Record<string, string>; body: unknown }> = [];
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    calls.push({ url: String(input), method: init?.method ?? 'GET', headers: { ...(init?.headers as Record<string, string>) }, body: init?.body });
    const next = answers.shift();
    if (!next) throw new Error('No answer left in this test');
    if (next instanceof Error) throw next;
    return typeof next === 'function' ? next() : next;
  });
  const http = createShareHttp(
    async (interactive) => {
      tokens.push(interactive);
      return `fake-token-${++n}`;
    },
    () => void invalidated++,
    { hosts: ['www.googleapis.com'], fetchImpl: fetchImpl as unknown as typeof fetch, sleep: async (ms) => void sleeps.push(ms), ...options },
  );
  return { http, calls, tokens, sleeps, fetchImpl, invalidations: () => invalidated };
}

let logged: ReturnType<typeof vi.spyOn>[];
beforeEach(() => {
  logged = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
});
afterEach(() => {
  // Nothing is ever logged: a log line could hold a link, a name or a refusal's words.
  for (const spy of logged) expect(spy).not.toHaveBeenCalled();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('createShareHttp', () => {
  it('sends the token in the Authorization header only, never asks for it interactively, and hands back the answer', async () => {
    const s = setup([answer(200, { id: 'abc' })]);
    const response = await s.http.send({ method: 'GET', url: URL_OK });
    expect(await response.json()).toEqual({ id: 'abc' });
    expect(s.calls).toHaveLength(1);
    expect(s.calls[0]!.headers.Authorization).toBe(`Bearer ${TOKEN}`);
    expect(s.calls[0]!.url).toBe(URL_OK);
    expect(s.calls[0]!.url).not.toContain(TOKEN);
    expect(s.tokens).toEqual([false]);
  });

  it('sends the body and the caller’s headers; a caller cannot set Authorization itself', async () => {
    const s = setup([answer(200)]);
    const bytes = new Uint8Array([0, 255, 13, 10]);
    await s.http.send({ method: 'PATCH', url: URL_OK, headers: { 'Content-Type': 'application/x-test', authorization: 'Bearer something-else' }, body: bytes });
    expect(s.calls[0]!.body).toBe(bytes);
    expect(s.calls[0]!.headers['Content-Type']).toBe('application/x-test');
    expect(Object.entries(s.calls[0]!.headers).filter(([k]) => k.toLowerCase() === 'authorization')).toEqual([['Authorization', `Bearer ${TOKEN}`]]);
  });

  it('refuses, before asking for a token, a URL that is not https on a named host, or that carries a name or password', async () => {
    const s = setup([]);
    for (const url of ['http://www.googleapis.com/drive/v3/files', 'https://example.com/drive/v3/files', 'https://www.googleapis.com.example.com/x', 'https://user:pw@www.googleapis.com/x', 'not a url']) {
      await expect(s.http.send({ method: 'GET', url })).rejects.toThrow('Not a request sharing may make');
    }
    expect(s.fetchImpl).not.toHaveBeenCalled();
    expect(s.tokens).toEqual([]);
  });

  it('an anonymous request (an upload address the service named) carries no Authorization and asks for no token; it must still be https', async () => {
    const s = setup([answer(202)]);
    const response = await s.http.send({ method: 'PUT', url: 'https://upload.example.com/session/1', anonymous: true, body: new Uint8Array([1]) });
    expect(response.status).toBe(202);
    expect(Object.keys(s.calls[0]!.headers).some((k) => k.toLowerCase() === 'authorization')).toBe(false);
    expect(s.tokens).toEqual([]);
    await expect(s.http.send({ method: 'PUT', url: 'http://upload.example.com/session/1', anonymous: true })).rejects.toThrow('Not a request sharing may make');
  });

  it('after a 401: forgets the token, asks for a fresh one (not interactively) and tries once more', async () => {
    const s = setup([googleError(401, 'authError'), answer(200, { ok: true })]);
    const response = await s.http.send({ method: 'GET', url: URL_OK });
    expect(response.status).toBe(200);
    expect(s.invalidations()).toBe(1);
    expect(s.tokens).toEqual([false, false]);
    expect(s.calls.map((c) => c.headers.Authorization)).toEqual(['Bearer fake-token-1', 'Bearer fake-token-2']);
  });

  it('a second 401 is thrown as a refusal with its status; the token is forgotten again', async () => {
    const s = setup([googleError(401, 'authError'), googleError(401, 'authError')]);
    const error = await s.http.send({ method: 'GET', url: URL_OK }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ShareHttpError);
    expect((error as ShareHttpError).status).toBe(401);
    expect(s.invalidations()).toBe(2);
    expect(s.calls).toHaveLength(2);
  });

  it('503 three times, then success: waits 1 s, 2 s, 4 s', async () => {
    const s = setup([answer(503), answer(503), answer(503), answer(200, { id: 'x' })]);
    const response = await s.http.send({ method: 'GET', url: URL_OK });
    expect(response.status).toBe(200);
    expect(s.sleeps).toEqual([1000, 2000, 4000]);
    expect(s.calls).toHaveLength(4);
  });

  it('503 four times: given up, thrown with the status', async () => {
    const s = setup([answer(503), answer(503), answer(503), answer(503)]);
    const error = await s.http.send({ method: 'GET', url: URL_OK }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ShareHttpError);
    expect((error as ShareHttpError).status).toBe(503);
    expect(s.calls).toHaveLength(4);
  });

  it('429 and a rate-limit 403 are waited for as Retry-After says (capped at a minute)', async () => {
    const s = setup([answer(429, {}, { 'Retry-After': '7' }), new Response(JSON.stringify({ error: { errors: [{ reason: 'userRateLimitExceeded' }] } }), { status: 403, headers: { 'Retry-After': '600' } }), answer(200)]);
    await s.http.send({ method: 'GET', url: URL_OK });
    expect(s.sleeps).toEqual([7000, 60_000]);
  });

  it('a request marked `once` is sent one time only: a 401 does not forget the sign-in, and a 401, a 429 or a 503 is thrown as it is', async () => {
    for (const status of [401, 429, 503]) {
      const s = setup([answer(status, { error: { code: 'accessDenied' } }), answer(200)]);
      const error = await s.http.send({ method: 'POST', url: URL_OK, once: true }).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ShareHttpError);
      expect((error as ShareHttpError).status).toBe(status);
      expect((error as ShareHttpError).reason).toBe('accessDenied');
      expect(s.calls).toHaveLength(1);
      expect(s.invalidations()).toBe(0);
      expect(s.sleeps).toEqual([]);
      expect(s.calls[0]!.headers.Authorization).toBe(`Bearer ${TOKEN}`);
    }
  });

  it('any other refusal is thrown at once with its status and short reason, and none of the answer’s words', async () => {
    const s = setup([googleError(403, 'publishOutNotPermitted')]);
    const error = (await s.http.send({ method: 'POST', url: URL_OK, body: '{}' }).catch((e: unknown) => e)) as ShareHttpError;
    expect(error).toBeInstanceOf(ShareHttpError);
    expect(error.status).toBe(403);
    expect(error.reason).toBe('publishOutNotPermitted');
    expect(error.message).toBe('The request was refused (403 publishOutNotPermitted).');
    expect(error.message).not.toContain('secret');
    expect(s.calls).toHaveLength(1);
  });

  it('reads Microsoft’s short code too, and keeps no reason that is not a plain word', async () => {
    const graph = setup([answer(403, { error: { code: 'accessDenied', message: 'words' } })]);
    expect(((await graph.http.send({ method: 'GET', url: URL_OK }).catch((e: unknown) => e)) as ShareHttpError).reason).toBe('accessDenied');
    const odd = setup([answer(400, { error: { errors: [{ reason: 'https://docs.google.com/document/d/secret words' }] } })]);
    const error = (await odd.http.send({ method: 'GET', url: URL_OK }).catch((e: unknown) => e)) as ShareHttpError;
    expect(error.reason).toBe('');
    expect(error.message).toBe('The request was refused (400).');
    const notJson = setup([new Response('<html>Bad gateway, with words</html>', { status: 400 })]);
    expect(((await notJson.http.send({ method: 'GET', url: URL_OK }).catch((e: unknown) => e)) as ShareHttpError).reason).toBe('');
  });

  it('statuses in `allow` are handed back instead of thrown', async () => {
    const s = setup([googleError(404, 'notFound')]);
    const response = await s.http.send({ method: 'DELETE', url: URL_OK, allow: [404] });
    expect(response.status).toBe(404);
  });

  it('a failed fetch (TypeError) is "offline", not tried again, and its message has no token or address', async () => {
    const s = setup([new TypeError(`Failed to fetch ${URL_OK} with ${TOKEN}`)]);
    const error = (await s.http.send({ method: 'GET', url: URL_OK }).catch((e: unknown) => e)) as ShareError;
    expect(error).toBeInstanceOf(ShareError);
    expect(error.code).toBe('offline');
    expect(error.message).toBe(OFFLINE_TEXT);
    expect(OFFLINE_TEXT).toBe('You seem to be offline. Try again when you are back online.');
    expect(s.calls).toHaveLength(1);
  });

  it('no answer within 30 seconds is "offline"; an upload is given 120 seconds', async () => {
    vi.useFakeTimers();
    const never = () => new Promise<Response>(() => {});
    const s = setup([never, never]);
    const plain = s.http.send({ method: 'GET', url: URL_OK }).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(29_999);
    let settled = false;
    void plain.then(() => (settled = true));
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(2);
    expect(((await plain) as ShareError).code).toBe('offline');
    const upload = s.http.send({ method: 'POST', url: URL_OK, upload: true, body: new Uint8Array(3) }).catch((e: unknown) => e);
    let uploadSettled = false;
    void upload.then(() => (uploadSettled = true));
    await vi.advanceTimersByTimeAsync(119_000);
    expect(uploadSettled).toBe(false);
    await vi.advanceTimersByTimeAsync(1_001);
    expect(((await upload) as ShareError).code).toBe('offline');
  });

  it('a body cut off on the way is "offline"', async () => {
    const broken = new Response(new ReadableStream({ start: (c) => c.error(new TypeError('network error')) }), { status: 200 });
    const s = setup([broken]);
    expect(((await s.http.send({ method: 'GET', url: URL_OK }).catch((e: unknown) => e)) as ShareError).code).toBe('offline');
  });

  it('a sign-in that fails is thrown as it is, and nothing is sent', async () => {
    const failure = new Error('sign-in closed');
    const fetchImpl = vi.fn();
    const http = createShareHttp(() => Promise.reject(failure), () => {}, { hosts: ['www.googleapis.com'], fetchImpl: fetchImpl as unknown as typeof fetch });
    await expect(http.send({ method: 'GET', url: URL_OK })).rejects.toBe(failure);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('an upload address the service named may carry its own grant in the query: sent, without the sign-in', async () => {
    const s = setup([answer(200)]);
    await s.http.send({ method: 'PUT', url: 'https://upload.example.com/session/1?key=abc&access_token=its-own', anonymous: true, body: new Uint8Array([1]) });
    expect(s.calls).toHaveLength(1);
    expect(Object.keys(s.calls[0]!.headers).map((h) => h.toLowerCase())).not.toContain('authorization');
    expect(s.tokens).toEqual([]);
    // With the sign-in, such an address is still refused.
    await expect(s.http.send({ method: 'GET', url: 'https://www.googleapis.com/x?key=abc' })).rejects.toThrow('Not a request sharing may make');
  });

  it('never sends a request whose address holds the token', async () => {
    const s = setup([]);
    await expect(s.http.send({ method: 'GET', url: `https://www.googleapis.com/drive/v3/files?access_token=${TOKEN}` })).rejects.toThrow('Not a request sharing may make');
    expect(s.fetchImpl).not.toHaveBeenCalled();
  });
});
