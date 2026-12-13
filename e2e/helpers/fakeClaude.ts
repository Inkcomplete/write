// Anthropic, faked at the network level for end-to-end tests. Requests to https://api.anthropic.com
// get a scripted answer in the shape of the Messages API (plain JSON, or a server-sent stream when
// the request asks for one). Nothing here is a real key and nothing leaves the machine. The test
// key below is made up; the tests look for it in storage and in the requests.
import type { BrowserContext, Route } from '@playwright/test';

export const TEST_KEY = 'sk-ant-api03-FAKE-e2e-key-0123456789abcdefABCDEF';

export type CallKind = 'fix' | 'notes' | 'book' | 'selection' | 'stream' | 'other';

export interface ClaudeCall {
  kind: CallKind;
  stream: boolean;
  /** The key as the app sent it (this SDK version puts it in the Authorization header; x-api-key is read too). */
  key: string | null;
  body: Record<string, unknown>;
}

export interface FixScript {
  find: string;
  replace: string;
  kind: 'spelling' | 'typo' | 'punctuation';
}

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Expose-Headers': 'retry-after',
};

function kindOf(body: Record<string, unknown>, stream: boolean): CallKind {
  type Props = Record<string, { items?: { properties?: Record<string, unknown> } }>;
  const config = body.output_config as { format?: { schema?: { properties?: Props } } } | undefined;
  const props = config?.format?.schema?.properties ?? {};
  if ('fixes' in props) return 'fix';
  if ('notes' in props) return 'notes';
  // Check the selection's findings quote the passage; the whole-book check's name a scene.
  if ('findings' in props) return 'quote' in (props.findings?.items?.properties ?? {}) ? 'selection' : 'book';
  return stream ? 'stream' : 'other';
}

function message(text: string, model: string): Record<string, unknown> {
  return {
    id: 'msg_fake',
    type: 'message',
    role: 'assistant',
    model,
    content: [{ type: 'text', text }],
    stop_reason: 'end_turn',
    stop_sequence: null,
    usage: { input_tokens: 120, output_tokens: 30, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
  };
}

/** A streamed answer: the text in two pieces, then the end. */
function sse(text: string, model: string): string {
  const cut = Math.max(1, Math.floor(text.length / 2));
  const event = (type: string, data: Record<string, unknown>) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
  return [
    event('message_start', {
      message: { ...message('', model), content: [], stop_reason: null, usage: { input_tokens: 120, output_tokens: 1 } },
    }),
    event('content_block_start', { index: 0, content_block: { type: 'text', text: '' } }),
    event('content_block_delta', { index: 0, delta: { type: 'text_delta', text: text.slice(0, cut) } }),
    event('content_block_delta', { index: 0, delta: { type: 'text_delta', text: text.slice(cut) } }),
    event('content_block_stop', { index: 0 }),
    event('message_delta', { delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 30 } }),
    event('message_stop', {}),
  ].join('');
}

export class FakeClaude {
  /** Every request that reached api.anthropic.com, in order. */
  readonly calls: ClaudeCall[] = [];
  /** What a fix request answers. */
  fixes: FixScript[] = [];
  /** What a notes request answers (its notes; no facts). */
  notes: Record<string, unknown>[] = [];
  /** What a Check the selection request answers (its findings). */
  selection: Record<string, unknown>[] = [];
  /** What a streamed request without a schema answers: the continuation, or the answer to a question. */
  streamText = ' and nobody came.';
  /** When set, every request is answered with this status and an Anthropic error body. */
  failStatus: number | null = null;

  async install(context: BrowserContext): Promise<void> {
    // Registered after the other fakes of the context, so it is asked first.
    await context.route('https://api.anthropic.com/**', (route) => this.answer(route));
  }

  of(kind: CallKind): ClaudeCall[] {
    return this.calls.filter((c) => c.kind === kind);
  }

  private async answer(route: Route): Promise<void> {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const body = (request.postDataJSON() ?? {}) as Record<string, unknown>;
    const stream = body.stream === true;
    const kind = kindOf(body, stream);
    const headers = await request.allHeaders();
    this.calls.push({ kind, stream, key: headers['x-api-key'] ?? headers['authorization']?.replace(/^Bearer /, '') ?? null, body });
    const model = String(body.model ?? 'claude-haiku-5-5');
    if (this.failStatus !== null) {
      const type = this.failStatus === 529 ? 'overloaded_error' : 'api_error';
      return route.fulfill({
        status: this.failStatus,
        headers: { ...CORS, 'content-type': 'application/json' },
        body: JSON.stringify({ type: 'error', error: { type, message: 'Scripted failure' } }),
      });
    }
    const text =
      kind === 'fix'
        ? JSON.stringify({ fixes: this.fixes })
        : kind === 'notes'
          ? JSON.stringify({ notes: this.notes, facts: [] })
          : kind === 'book'
            ? JSON.stringify({ findings: [] })
            : kind === 'selection'
              ? JSON.stringify({ findings: this.selection })
              : this.streamText;
    if (stream) {
      return route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'text/event-stream' }, body: sse(text, model) });
    }
    return route.fulfill({
      status: 200,
      headers: { ...CORS, 'content-type': 'application/json' },
      body: JSON.stringify(message(text, model)),
    });
  }
}
