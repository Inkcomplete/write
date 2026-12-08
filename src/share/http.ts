// The small HTTP helper sharing uses (step 11, plan D21): separate from the sync providers, which
// are the most tested code in the app and are not touched by sharing.
//
// - The sign-in goes in the Authorization header only, never in an address; a request with it
//   goes only to the https hosts the target named. Nothing else is ever sent a token.
// - The token is asked for without a window (`getToken(false)`): a target asks the writer to
//   sign in itself, inside their click, before the first request.
// - No answer within 30 seconds (120 for an upload), a failed fetch or a body cut off on the way:
//   ShareError('offline'). Not tried again: the request may have arrived.
// - 401: the token is forgotten and the request tried once more with a fresh one.
// - 429, 5xx and a rate-limit 403: tried again up to three times, waiting as Retry-After says
//   (at most a minute) or else 1, 2 and 4 seconds.
// - A request marked `once` is the exception to both: sent one time, its refusal thrown as it is.
// - Any other refusal is thrown as ShareHttpError: the status and the service's short code, never
//   its words. A failed sign-in is thrown as the sign-in threw it.
// - Nothing is logged, and no error holds a token, an address or an answer's text.
import { ShareError } from './targets';

export const OFFLINE_TEXT = 'You seem to be offline. Try again when you are back online.';

const DEFAULT_TIMEOUT_MS = 30_000;
const UPLOAD_TIMEOUT_MS = 120_000;
const MAX_RETRIES = 3;
const RETRY_AFTER_CAP_MS = 60_000;
const RATE_LIMIT_REASONS = ['userRateLimitExceeded', 'rateLimitExceeded'];
const NULL_BODY_STATUSES = [101, 103, 204, 205, 304];

export interface ShareRequest {
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  url: string;
  /** Authorization is never taken from here. */
  headers?: Record<string, string>;
  body?: string | Uint8Array;
  /** Statuses handed back to the caller instead of thrown (a 404 that means "already gone"). */
  allow?: readonly number[];
  /** An upload of the copy: 120 seconds instead of 30. */
  upload?: boolean;
  /** Sent without Authorization and without asking for a token, to any https host: an upload address the service itself named. */
  anonymous?: boolean;
  /**
   * Sent one time only: whatever the refusal (a 401 too) it is thrown as it is, the sign-in is not
   * forgotten and nothing is tried again. For a request whose refusal is itself the answer
   * (OneDrive's link, preflight F1).
   */
  once?: boolean;
}

/** A refusal: the status and the service's short machine code ('' when it gave none that is a plain word). */
export class ShareHttpError extends Error {
  constructor(
    readonly status: number,
    readonly reason: string,
  ) {
    super(`The request was refused (${status}${reason ? ` ${reason}` : ''}).`);
    this.name = 'ShareHttpError';
  }
}

export interface ShareHttp {
  /** The answer, wholly received. Throws ShareError('offline'), ShareHttpError, or what the sign-in threw. */
  send(request: ShareRequest): Promise<Response>;
}

export interface ShareHttpOptions {
  /** The only hosts a request with the sign-in may go to. */
  hosts: readonly string[];
  fetchImpl?: typeof fetch;
  sleep?(ms: number): Promise<void>;
  timeoutMs?: number;
  uploadTimeoutMs?: number;
}

export function createShareHttp(getToken: (interactive: boolean) => Promise<string>, invalidate: () => void, options: ShareHttpOptions): ShareHttp {
  const fetchImpl: typeof fetch = options.fetchImpl ?? ((input, init) => fetch(input, init));
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  /** Whether sharing may send this request at all; decided before a token is asked for. */
  function allowed(request: ShareRequest): boolean {
    let url: URL;
    try {
      url = new URL(request.url);
    } catch {
      return false;
    }
    if (url.protocol !== 'https:' || url.username !== '' || url.password !== '' || url.port !== '') return false;
    // An address the service named for an upload carries its own grant, perhaps in its query; it is never sent the sign-in.
    if (request.anonymous === true) return true;
    if (/[?&](access_token|oauth_token|key)=/i.test(url.search)) return false;
    return options.hosts.includes(url.hostname);
  }

  async function once(request: ShareRequest, token: string | null): Promise<Response> {
    const headers: Record<string, string> = {};
    for (const [name, value] of Object.entries(request.headers ?? {})) if (name.toLowerCase() !== 'authorization') headers[name] = value;
    if (token !== null) headers.Authorization = `Bearer ${token}`;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timedOut = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => {
          controller.abort();
          reject(new ShareError('offline', OFFLINE_TEXT));
        },
        request.upload ? (options.uploadTimeoutMs ?? UPLOAD_TIMEOUT_MS) : (options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
      );
    });
    // The whole answer, body included, must arrive within the time; the caller gets it buffered.
    const answered = (async (): Promise<Response> => {
      const response = await fetchImpl(request.url, { method: request.method, headers, body: request.body as BodyInit | undefined, signal: controller.signal });
      const body = await response.arrayBuffer();
      const { status, statusText, headers: answerHeaders } = response;
      return new Response(NULL_BODY_STATUSES.includes(status) ? null : body, { status, statusText, headers: answerHeaders });
    })();
    answered.catch(() => undefined); // its failure after the time ran out is expected
    try {
      return await Promise.race([answered, timedOut]);
    } catch {
      // The fetch failed, was cut off, or took too long. Its own message may hold the address: it is not kept.
      throw new ShareError('offline', OFFLINE_TEXT);
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    async send(request) {
      if (!allowed(request)) throw new Error('Not a request sharing may make');
      let fresh = false;
      for (let attempt = 0; ; ) {
        const token = request.anonymous ? null : await getToken(false);
        if (token !== null && request.url.includes(token)) throw new Error('Not a request sharing may make');
        const response = await once(request, token);
        if (response.ok || request.allow?.includes(response.status)) return response;
        const reason = await reasonOf(response);
        if (request.once) throw new ShareHttpError(response.status, reason);
        if (response.status === 401 && token !== null) {
          invalidate();
          if (!fresh) {
            fresh = true;
            continue;
          }
        } else if ((response.status === 429 || response.status >= 500 || (response.status === 403 && RATE_LIMIT_REASONS.includes(reason))) && attempt < MAX_RETRIES) {
          await sleep(retryAfterMs(response) ?? 1000 * 2 ** attempt);
          attempt++;
          continue;
        }
        throw new ShareHttpError(response.status, reason);
      }
    },
  };
}

/** Retry-After in whole seconds, capped; undefined when absent. */
function retryAfterMs(response: Response): number | undefined {
  const raw = response.headers.get('Retry-After')?.trim() ?? '';
  return /^\d+$/.test(raw) ? Math.min(Number(raw) * 1000, RETRY_AFTER_CAP_MS) : undefined;
}

/** Google's `error.errors[0].reason` or Microsoft's `error.code`; only a plain word is kept, never the answer's text. */
async function reasonOf(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { error?: { code?: unknown; errors?: Array<{ reason?: unknown }> } };
    const reason = body.error?.errors?.[0]?.reason ?? body.error?.code;
    return typeof reason === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(reason) ? reason : '';
  } catch {
    return '';
  }
}
