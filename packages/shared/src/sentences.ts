/**
 * Splits streamed text into speakable sentences. Shared by the web (so TTS and captions agree) and the
 * server tests. A boundary is `.`, `!` or `?` (plus any closing quote or bracket) followed by whitespace; the
 * whitespace has to have arrived, so "3.5" or "e.g. " mid-stream never split early. A run with no boundary
 * is cut at the last comma or space once it passes `maxChars`, so a long clause still starts speaking.
 */
const ABBREVIATION = /(?:\b(?:e\.g|i\.e|vs|mr|mrs|ms|dr|etc)\.)$/i;

export class SentenceSplitter {
  private buf = '';

  constructor(private readonly maxChars = 140) {}

  /** Feed a chunk; returns the sentences completed by it (trimmed, never empty). */
  push(chunk: string): string[] {
    this.buf += chunk;
    const out: string[] = [];
    for (;;) {
      const end = this.boundary();
      if (end === -1) break;
      const sentence = this.buf.slice(0, end).trim();
      this.buf = this.buf.slice(end);
      if (sentence) out.push(sentence);
    }
    return out;
  }

  /** The unfinished tail at the end of the stream. */
  flush(): string[] {
    const rest = this.buf.trim();
    this.buf = '';
    return rest ? [rest] : [];
  }

  /** Index just past the first complete sentence in the buffer, or -1. */
  private boundary(): number {
    const re = /[.!?]+["')\]]*\s/g;
    for (let m = re.exec(this.buf); m; m = re.exec(this.buf)) {
      const end = m.index + m[0].length;
      if (ABBREVIATION.test(this.buf.slice(0, m.index + 1))) continue;
      return end;
    }
    if (this.buf.length >= this.maxChars) {
      const window = this.buf.slice(0, this.maxChars);
      const comma = Math.max(window.lastIndexOf(', '), window.lastIndexOf('; '));
      if (comma > 20) return comma + 2;
      const space = window.lastIndexOf(' ');
      if (space > 20) return space + 1;
    }
    return -1;
  }
}

/** Splits finished text the same way the stream does. */
export function splitSentences(text: string, maxChars = 140): string[] {
  const s = new SentenceSplitter(maxChars);
  return [...s.push(`${text} `), ...s.flush()];
}
