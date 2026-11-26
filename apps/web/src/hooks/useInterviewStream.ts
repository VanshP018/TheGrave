import type { RoomStreamEvent, TurnRequest } from '@thegrave/shared';
import { useCallback, useEffect, useRef } from 'react';
import { ApiRequestError, apiStream, errorFromResponse } from '../lib/api';
import { SseParser } from '../lib/sse';

export type StreamHandler = (e: RoomStreamEvent) => void;

const BUSY_RETRIES = 3;
const BUSY_DELAY_MS = 150;

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const t = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => (clearTimeout(t), resolve()), { once: true });
  });

/**
 * One interview turn over POST + text/event-stream. `send` resolves when the stream ends (or is aborted);
 * events go to `onEvent` as they arrive. A turn the server refuses before streaming (busy, over, limits) is
 * reported as a synthetic `error` event so the caller has one place to handle failures. `abort()` cancels the
 * request, which the server treats as the candidate cutting in.
 */
export function useInterviewStream(sessionId: string, onEvent: StreamHandler) {
  const handler = useRef(onEvent);
  handler.current = onEvent;
  const controller = useRef<AbortController | null>(null);

  const abort = useCallback(() => {
    controller.current?.abort();
    controller.current = null;
  }, []);

  const send = useCallback(
    async (req: TurnRequest): Promise<void> => {
      abort();
      const ctl = new AbortController();
      controller.current = ctl;
      const emit: StreamHandler = (e) => {
        if (!ctl.signal.aborted) handler.current(e);
      };
      const fail = (code: string, message: string, retryAt: string | null = null) =>
        emit({ event: 'error', data: { code: code as never, message, retryAt } });

      try {
        let res: Response | null = null;
        for (let attempt = 0; attempt <= BUSY_RETRIES; attempt++) {
          res = await apiStream(`/interviews/sessions/${sessionId}/turns`, {
            method: 'POST',
            json: req,
            signal: ctl.signal,
          });
          // The previous turn's lock may still be draining (we just aborted it): a short, bounded retry.
          const busy =
            res.status === 409 &&
            (
              (await res
                .clone()
                .json()
                .catch(() => ({}))) as { code?: string }
            ).code === 'SESSION_BUSY';
          if (!busy || attempt === BUSY_RETRIES) break;
          await sleep(BUSY_DELAY_MS, ctl.signal);
        }
        if (ctl.signal.aborted || !res) return;
        if (!res.ok) {
          const err = await errorFromResponse(res);
          const code = (err.body as { code?: string }).code;
          if (res.status === 410) fail('SESSION_OVER', 'This interview is over.');
          else if (res.status === 429 && code === 'TURN_LIMIT')
            fail('TURN_LIMIT', 'This interview has reached its length limit.');
          else if (res.status === 503) fail('AI_CAPACITY', err.message);
          else fail(code ?? 'INTERNAL', err.message);
          return;
        }
        if (!res.body) return fail('INTERNAL', 'The server sent no stream.');

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        const parser = new SseParser();
        let finished = false;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          for (const e of parser.push(decoder.decode(value, { stream: true }))) {
            if (e.event === 'done' || e.event === 'error') finished = true;
            emit(e);
          }
        }
        // The connection closed without a verdict (proxy cut, server restart): the turn is retryable.
        if (!finished && !ctl.signal.aborted)
          fail('INTERNAL', 'The connection dropped before the interviewer finished.');
      } catch (err) {
        if (ctl.signal.aborted) return;
        if (err instanceof ApiRequestError) fail('INTERNAL', err.message);
        else fail('INTERNAL', 'Could not reach the server. Check your connection.');
      } finally {
        if (controller.current === ctl) controller.current = null;
      }
    },
    [abort, sessionId],
  );

  useEffect(() => abort, [abort]);
  return { send, abort };
}
