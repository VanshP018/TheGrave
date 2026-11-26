import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InterviewError } from '../src/interviews/errors.js';
import { GroqClient } from '../src/interviews/groq-client.js';
import type { StreamChatRequest, StreamEvent } from '../src/interviews/llm.js';
import { GroqLimiter } from '../src/interviews/rate-limit.js';
import { redis } from '../src/lib/redis.js';

const MODEL = 'openai/gpt-oss-120b';
const prefix = `test:groqstream:${Math.random().toString(36).slice(2)}`;
const signal = new AbortController().signal;

let clock: { t: number };
let sleeps: number[];
const now = () => clock.t;
const sleep = async (ms: number) => {
  sleeps.push(ms);
  clock.t += ms;
};

const req: StreamChatRequest = {
  model: MODEL,
  messages: [{ role: 'user', content: 'hi' }],
  reasoningEffort: 'low',
  maxCompletionTokens: 500,
};
const call = { signal, timeoutMs: 30_000, reserveTokens: 1500 };

const enc = new TextEncoder();
const delta = (content: string) =>
  `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`;

/** A 200 whose body yields the given strings, then ends (or errors with `then`). */
function sse(
  parts: string[],
  opts: { then?: Error; headers?: Record<string, string> } = {},
): Response {
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      for (const p of parts) c.enqueue(enc.encode(p));
      if (!opts.then) c.close();
    },
    // the failure comes on the read after the queued chunks, as a dropped connection would
    pull(c) {
      if (opts.then) c.error(opts.then);
    },
  });
  return new Response(body, {
    status: 200,
    headers: { 'content-type': 'text/event-stream', ...opts.headers },
  });
}

function fail(status: number, message: string, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify({ error: { message, type: 'x' } }), { status, headers });
}

function setup(responses: (Response | Error)[]) {
  const bodies: Record<string, unknown>[] = [];
  const fetchStub = vi.fn(async (_url: unknown, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init!.body)));
    const next = responses.shift();
    if (!next) throw new Error('no more responses');
    if (next instanceof Error) throw next;
    return next;
  });
  const limiter = new GroqLimiter(redis, { tpm: 100_000, rpm: 100, dailyTokens: 0 }, now, prefix);
  const client = new GroqClient({
    apiKey: 'k',
    baseUrl: 'https://groq.test/v1',
    limiter,
    fetch: fetchStub as unknown as typeof fetch,
    now,
    sleep,
    random: () => 0,
  });
  return { client, limiter, fetchStub, bodies };
}

async function collect(gen: AsyncIterable<StreamEvent>) {
  const events: StreamEvent[] = [];
  let error: unknown = null;
  try {
    for await (const e of gen) events.push(e);
  } catch (err) {
    error = err;
  }
  const text = events.map((e) => (e.type === 'text' ? e.text : '')).join('');
  const usage = events.find((e) => e.type === 'usage');
  return { events, text, usage: usage?.type === 'usage' ? usage.usage : null, error };
}

beforeEach(() => {
  clock = { t: 1_800_000_000_000 };
  sleeps = [];
});
afterEach(async () => {
  const keys = await redis.keys(`${prefix}*`);
  if (keys.length) await redis.del(...keys);
});
afterAll(async () => {
  await redis.quit();
});

describe('GroqClient.chatStream', () => {
  it('streams plain text with no response_format and reads usage from x_groq', async () => {
    const { client, bodies, limiter } = setup([
      sse([
        delta('Hello '),
        // an SSE line split across two network chunks
        'data: {"choices":[{"delta":{"con',
        'tent":"there."}}]}\n\n',
        `data: ${JSON.stringify({
          choices: [{ delta: {} }],
          x_groq: {
            usage: {
              prompt_tokens: 900,
              completion_tokens: 40,
              prompt_tokens_details: { cached_tokens: 600 },
            },
          },
        })}\n\n`,
        'data: [DONE]\n\n',
      ]),
    ]);
    const r = await collect(client.chatStream(req, call));
    expect(r.error).toBeNull();
    expect(r.text).toBe('Hello there.');
    expect(r.usage).toMatchObject({
      model: MODEL,
      inputTokens: 900,
      outputTokens: 40,
      cachedInputTokens: 600,
    });
    expect(bodies[0]).toMatchObject({
      model: MODEL,
      stream: true,
      reasoning_effort: 'low',
      include_reasoning: false,
      max_completion_tokens: 500,
    });
    expect(bodies[0]).not.toHaveProperty('response_format');
    // the reservation was settled to what the call really cost: uncached input + output
    expect(await limiter.windowTokens(MODEL)).toBe(900 - 600 + 40);
  });

  it('also reads a plain `usage` on the last chunk, and estimates when there is none', async () => {
    const a = setup([
      sse([
        delta('ok'),
        `data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 10, completion_tokens: 2 } })}\n\n`,
        'data: [DONE]\n\n',
      ]),
    ]);
    expect((await collect(a.client.chatStream(req, call))).usage).toMatchObject({
      inputTokens: 10,
      outputTokens: 2,
    });
    const b = setup([sse([delta('some words here'), 'data: [DONE]\n\n'])]);
    const r = await collect(b.client.chatStream(req, call));
    // reserve 1500 - max completion 500 = 1000 prompt tokens assumed
    expect(r.usage).toMatchObject({ inputTokens: 1000, cachedInputTokens: 0 });
    expect(r.usage!.outputTokens).toBeGreaterThan(0);
  });

  it('ignores comments, non-data lines and malformed JSON', async () => {
    const { client } = setup([
      sse([': keep-alive\n\n', 'data: not json\n\n', delta('fine'), 'data: [DONE]\n\n']),
    ]);
    expect((await collect(client.chatStream(req, call))).text).toBe('fine');
  });

  it('retries a 429 before the first byte, after pausing for the retry-after', async () => {
    const { client, fetchStub } = setup([
      fail(429, 'slow down', { 'retry-after': '3' }),
      sse([delta('ok'), 'data: [DONE]\n\n']),
    ]);
    const r = await collect(client.chatStream(req, call));
    expect(r.text).toBe('ok');
    expect(fetchStub).toHaveBeenCalledTimes(2);
    expect(sleeps.reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(3000);
  });

  it('retries a 5xx before the first byte', async () => {
    const { client, fetchStub } = setup([
      fail(503, 'down'),
      sse([delta('back'), 'data: [DONE]\n\n']),
    ]);
    expect((await collect(client.chatStream(req, call))).text).toBe('back');
    expect(fetchStub).toHaveBeenCalledTimes(2);
  });

  it('gives up with AI_BUSY when the 429 wait would pass the deadline', async () => {
    const { client } = setup([fail(429, 'slow', { 'retry-after': '20' })]);
    const r = await collect(client.chatStream(req, { ...call, deadline: now() + 5000 }));
    expect(r.error).toBeInstanceOf(InterviewError);
    expect((r.error as InterviewError).code).toBe('AI_BUSY');
    expect((r.error as InterviewError).retryable).toBe(true);
  });

  it('turns a daily-limit 429 into AI_CAPACITY and flags the model', async () => {
    const { client, limiter } = setup([fail(429, 'Rate limit reached ... tokens per day (TPD)')]);
    const r = await collect(client.chatStream(req, call));
    expect((r.error as InterviewError).code).toBe('AI_CAPACITY');
    expect(await limiter.exhaustedUntil(MODEL)).not.toBeNull();
  });

  it('does not retry a rejected request', async () => {
    const { client, fetchStub } = setup([fail(400, 'bad request')]);
    const r = await collect(client.chatStream(req, call));
    expect((r.error as InterviewError).code).toBe('AI_UNAVAILABLE');
    expect(fetchStub).toHaveBeenCalledTimes(1);
  });

  it('after the first byte an error yields the partial text and usage, then throws AI_UNAVAILABLE', async () => {
    const { client, limiter } = setup([
      sse([delta('Half an ans'), delta('wer')], { then: new Error('socket hang up') }),
    ]);
    const r = await collect(client.chatStream(req, call));
    expect(r.text).toBe('Half an answer');
    expect(r.usage).not.toBeNull();
    expect((r.error as InterviewError).code).toBe('AI_UNAVAILABLE');
    // settled with the estimate (prompt 1000 + a few output tokens), not left at the 1500 reservation
    expect(await limiter.windowTokens(MODEL)).toBeLessThan(1500);
  });

  it('settles the reservation when the consumer stops early', async () => {
    const { client, limiter } = setup([
      sse([delta('one '), delta('two '), delta('three'), 'data: [DONE]\n\n']),
    ]);
    const it = client.chatStream(req, call)[Symbol.asyncIterator]();
    await it.next();
    await it.return?.(undefined);
    expect(await limiter.windowTokens(MODEL)).toBeLessThan(1500);
  });

  it('settles and throws TIMEOUT when the caller aborts mid-stream', async () => {
    const ctl = new AbortController();
    // fetch aborts the body when its signal fires; the stub does the same
    const fetchStub = vi.fn(async (_u: unknown, init?: RequestInit) => {
      const sig = init!.signal!;
      let sent = false;
      const body = new ReadableStream<Uint8Array>({
        pull(c) {
          if (!sent) {
            sent = true;
            c.enqueue(enc.encode(delta('start ')));
            return undefined;
          }
          return new Promise<void>((_res, rej) =>
            sig.addEventListener('abort', () => rej(sig.reason)),
          );
        },
      });
      return new Response(body, { status: 200 });
    });
    const limiter = new GroqLimiter(redis, { tpm: 100_000, rpm: 100, dailyTokens: 0 }, now, prefix);
    const client = new GroqClient({
      apiKey: 'k',
      baseUrl: 'https://groq.test/v1',
      limiter,
      fetch: fetchStub as unknown as typeof fetch,
      now,
      sleep,
      random: () => 0,
    });
    const events: StreamEvent[] = [];
    let error: unknown = null;
    try {
      for await (const e of client.chatStream(req, { ...call, signal: ctl.signal })) {
        events.push(e);
        if (e.type === 'text') ctl.abort();
      }
    } catch (err) {
      error = err;
    }
    expect(events[0]).toMatchObject({ type: 'text', text: 'start ' });
    expect((error as InterviewError).code).toBe('TIMEOUT');
    expect(await limiter.windowTokens(MODEL)).toBeLessThan(1500);
  });

  it('refuses at once while the model is flagged exhausted', async () => {
    const { client, limiter, fetchStub } = setup([]);
    await limiter.markExhausted(MODEL, 60_000);
    const r = await collect(client.chatStream(req, call));
    expect((r.error as InterviewError).code).toBe('AI_CAPACITY');
    expect(fetchStub).not.toHaveBeenCalled();
  });
});
