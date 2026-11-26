import { describe, expect, it } from 'vitest';
import { SseParser } from './sse';

const frame = (event: string, data: unknown) =>
  `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

describe('SseParser', () => {
  it('parses whole frames', () => {
    const p = new SseParser();
    const out = p.push(
      frame('delta', { text: 'Hi' }) +
        frame('done', { position: 1, text: 'Hi', actions: [], ended: false }),
    );
    expect(out.map((e) => e.event)).toEqual(['delta', 'done']);
    expect(out[0]).toEqual({ event: 'delta', data: { text: 'Hi' } });
  });

  it('reassembles a frame split at any point', () => {
    const whole = frame('delta', { text: 'héllo wörld' });
    for (let cut = 1; cut < whole.length; cut++) {
      const p = new SseParser();
      const got = [...p.push(whole.slice(0, cut)), ...p.push(whole.slice(cut))];
      expect(got, `cut at ${cut}`).toEqual([{ event: 'delta', data: { text: 'héllo wörld' } }]);
    }
  });

  it('handles CRLF line endings', () => {
    const p = new SseParser();
    const out = p.push(
      'event: delta\r\ndata: {"text":"a"}\r\n\r\nevent: delta\r\ndata: {"text":"b"}\r\n\r\n',
    );
    expect(out.map((e) => (e as { data: { text: string } }).data.text)).toEqual(['a', 'b']);
  });

  it('skips heartbeat comments, unknown events and broken JSON, and keeps going', () => {
    const p = new SseParser();
    const out = p.push(
      `: open\n\n: ping\n\nevent: weird\ndata: {}\n\nevent: delta\ndata: {not json\n\n${frame('delta', { text: 'ok' })}`,
    );
    expect(out).toEqual([{ event: 'delta', data: { text: 'ok' } }]);
  });

  it('joins multi-line data and tolerates a missing space after the colon', () => {
    const p = new SseParser();
    const out = p.push('event:delta\ndata:{"text":\ndata:"x"}\n\n');
    expect(out).toEqual([{ event: 'delta', data: { text: 'x' } }]);
  });

  it('holds an incomplete trailing frame until its end arrives', () => {
    const p = new SseParser();
    expect(p.push('event: delta\ndata: {"text":"a"}')).toEqual([]);
    expect(p.push('\n\n')).toHaveLength(1);
  });

  it('reads the error and turn events the server sends', () => {
    const p = new SseParser();
    const out = p.push(
      frame('turn', { position: 2, phase: 'DEEP_DIVE', agendaId: 'a1' }) +
        frame('error', { code: 'AI_BUSY', message: 'busy', retryAt: null }),
    );
    expect(out.map((e) => e.event)).toEqual(['turn', 'error']);
  });
});
