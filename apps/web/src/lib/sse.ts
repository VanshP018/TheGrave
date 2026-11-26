import type { RoomStreamEvent } from '@thegrave/shared';

/**
 * Incremental parser for the room's text/event-stream: feed it decoded text as it arrives, get whole events back.
 * Handles CRLF, comment lines (the server's heartbeat), multi-line data and frames split across chunks. Frames
 * with an unknown event name or broken JSON are dropped, never thrown.
 */
export class SseParser {
  private buf = '';

  push(chunk: string): RoomStreamEvent[] {
    this.buf += chunk;
    const out: RoomStreamEvent[] = [];
    for (;;) {
      const m = /\r?\n\r?\n/.exec(this.buf);
      if (!m) break;
      const frame = this.buf.slice(0, m.index);
      this.buf = this.buf.slice(m.index + m[0].length);
      const event = parseFrame(frame);
      if (event) out.push(event);
    }
    return out;
  }
}

const EVENTS = new Set(['turn', 'delta', 'action', 'phase', 'done', 'error']);

function parseFrame(frame: string): RoomStreamEvent | null {
  let name = 'message';
  const data: string[] = [];
  for (const line of frame.split(/\r?\n/)) {
    if (!line || line.startsWith(':')) continue;
    const colon = line.indexOf(':');
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'event') name = value;
    else if (field === 'data') data.push(value);
  }
  if (!EVENTS.has(name) || data.length === 0) return null;
  try {
    return { event: name, data: JSON.parse(data.join('\n')) } as RoomStreamEvent;
  } catch {
    return null;
  }
}
