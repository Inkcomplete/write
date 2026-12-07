// The in-memory fake S3 (src/storage/testing/fakeS3.ts) served over real HTTP on 127.0.0.1, on a
// port the system picks (step 6, Task 9a; F39). The browser then talks to it as to a real storage:
// CORS preflights (OPTIONS) included, so a storage without CORS, or one that hides the ETag header,
// fails in the browser exactly as it would for real. Signature checks stay on.
//
// Every request the server receives is recorded with its headers and body, for the secret search.
// Bodies pass through as bytes, never decoded (a picture arrives and leaves exactly as sent);
// `body` is only the recorded UTF-8 reading of them, for searching.
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createFakeS3, type FakeS3, type FakeS3Options } from '../../src/storage/testing/fakeS3';

export interface SeenRequest {
  method: string;
  url: string;
  headers: Record<string, string>;
  /** The body as text, for searching (a picture's bytes read as UTF-8: lossy, never sent on). */
  body: string;
  /** The body exactly as received. */
  bytes: Uint8Array;
  status: number;
}

export interface FakeS3Server {
  /** `http://127.0.0.1:<port>`: what the writer types as the endpoint. */
  endpoint: string;
  fake: FakeS3;
  seen: SeenRequest[];
  /** Object keys in the bucket, sorted. */
  keys(): string[];
  close(): Promise<void>;
}

const DROPPED = new Set(['host', 'connection', 'content-length', 'transfer-encoding', 'keep-alive']);

export async function startFakeS3Server(options: Omit<FakeS3Options, 'endpoint'> = {}): Promise<FakeS3Server> {
  let fake: FakeS3 | null = null;
  let endpoint = '';
  const seen: SeenRequest[] = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      void (async () => {
        const body = Buffer.concat(chunks);
        const headers = new Headers();
        const record: Record<string, string> = {};
        for (const [name, value] of Object.entries(req.headers)) {
          if (value === undefined) continue;
          const v = Array.isArray(value) ? value.join(', ') : value;
          record[name] = v;
          if (!DROPPED.has(name)) headers.set(name, v);
        }
        const method = req.method ?? 'GET';
        const entry: SeenRequest = { method, url: `${endpoint}${req.url ?? '/'}`, headers: record, body: body.toString('utf8'), bytes: new Uint8Array(body), status: 0 };
        seen.push(entry);
        try {
          const request = new Request(entry.url, { method, headers, body: method === 'PUT' || method === 'POST' ? new Uint8Array(body) : undefined });
          const answer = await fake!.handle(request);
          entry.status = answer.status;
          const out: Record<string, string> = {};
          answer.headers.forEach((v, k) => (out[k] = v));
          res.writeHead(answer.status, out);
          res.end(method === 'HEAD' ? undefined : Buffer.from(await answer.arrayBuffer()));
        } catch {
          entry.status = 500;
          res.writeHead(500);
          res.end();
        }
      })();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  fake = createFakeS3({ ...options, endpoint });
  const made = fake;
  return {
    endpoint,
    fake: made,
    seen,
    keys: () => [...made.objects.keys()].sort(),
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
