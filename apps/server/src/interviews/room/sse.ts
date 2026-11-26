import type { RoomStreamEvent } from '@thegrave/shared';
import type { FastifyReply } from 'fastify';

const HEARTBEAT_MS = 15_000;

export interface SseChannel {
  send(e: RoomStreamEvent): void;
  close(): void;
  /** Aborted when the client goes away before `close()`. */
  closed: AbortSignal;
}

/**
 * Takes over the response and speaks text/event-stream. `no-transform` and X-Accel-Buffering keep proxies from
 * buffering or compressing it; the heartbeat comment keeps idle connections open while the model thinks.
 */
export function openSse(reply: FastifyReply): SseChannel {
  // Headers other hooks already set (helmet, CORS) are carried over: hijack skips the normal send path.
  const base = reply.getHeaders() as Record<string, string | number | string[]>;
  reply.hijack();
  const raw = reply.raw;
  raw.writeHead(200, {
    ...base,
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  raw.write(': open\n\n');

  const gone = new AbortController();
  let done = false;
  const heartbeat = setInterval(() => {
    if (!done && !raw.writableEnded) raw.write(': ping\n\n');
  }, HEARTBEAT_MS);
  raw.on('close', () => {
    clearInterval(heartbeat);
    if (!done) gone.abort();
  });

  return {
    send(e) {
      if (done || raw.writableEnded || raw.destroyed) return;
      raw.write(`event: ${e.event}\ndata: ${JSON.stringify(e.data)}\n\n`);
    },
    close() {
      if (done) return;
      done = true;
      clearInterval(heartbeat);
      if (!raw.writableEnded) raw.end();
    },
    closed: gone.signal,
  };
}
