// The action protocol (spec 2): the interviewer writes inline tags in its streamed text. The parser strips them
// before anything reaches captions or TTS, and only an allowlist is understood: any other `<...>` is plain text.

export interface ShowDirective {
  path: string;
  anchor: string | null;
  /** The model's own line range; only trusted when the file was shown to it this turn. */
  lines: { start: number; end: number } | null;
  reason: string;
}

export type Piece =
  | { kind: 'text'; text: string }
  | { kind: 'show'; attrs: ShowDirective }
  | { kind: 'note'; text: string }
  | { kind: 'next' }
  | { kind: 'end' }
  // DSA interview only
  | { kind: 'problem' }
  | { kind: 'code' }
  | { kind: 'hint'; level: 1 | 2 | 3 }
  | { kind: 'line'; line: number; reason: string }
  /** A tag that was understood but not honoured (a third show, a show without a path). */
  | { kind: 'rejected'; reason: 'too_many_shows' | 'bad_show' | 'bad_hint' | 'bad_line' };

const GITHUB_TAGS = ['show', 'note', 'next', 'end'] as const;
/** The DSA round has no files to show; it presents the problem, unlocks the editor, and points at lines. */
export const DSA_TAGS = ['problem', 'code', 'hint', 'line', 'note', 'next', 'end'] as const;
type TagSet = readonly string[];
/** A tag longer than this, or one that breaks across a newline, was never a tag. */
const MAX_TAG_CHARS = 400;
const MAX_NOTE_CHARS = 300;
export const MAX_SHOWS_PER_TURN = 2;
const MAX_ATTR_CHARS = 300;

/** Quoted attributes only: `name="value"`. Values are cut at 300 chars. */
export function parseAttrs(src: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of src.matchAll(/([a-zA-Z_][\w-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
    const key = m[1]!.toLowerCase();
    if (!(key in out)) out[key] = (m[2] ?? m[3] ?? '').slice(0, MAX_ATTR_CHARS);
  }
  return out;
}

function parseLines(value: string | undefined): { start: number; end: number } | null {
  const m = /^\s*L?(\d{1,6})\s*(?:[-–]\s*L?(\d{1,6}))?\s*$/.exec(value ?? '');
  if (!m) return null;
  const start = Number(m[1]);
  const end = m[2] ? Number(m[2]) : start;
  return start >= 1 && end >= start ? { start, end } : null;
}

/** Could `buf` (starting with `<`) still turn into one of our tags? Decides how soon plain text is let through. */
function couldBeTag(buf: string, tags: TagSet): boolean {
  const m = /^<(\/?)([a-zA-Z]*)/.exec(buf)!;
  const name = m[2]!.toLowerCase();
  const rest = buf.slice(m[0].length);
  if (rest === '') return name === '' || tags.some((t) => t.startsWith(name));
  return tags.includes(name) && /^[\s/>]/.test(rest);
}

/**
 * Streaming tag parser. Text flows through until a `<`; from there it buffers until `>` (a `>` inside a quoted
 * attribute does not count), or flushes the buffer as text as soon as it cannot be a tag, hits a newline or
 * passes 400 chars. `<note>` swallows everything up to `</note>` (kept to 300 chars, never spoken).
 */
export class TagStreamParser {
  private buf = '';
  private quote = false;
  private note: string | null = null;
  private noteDone = false;
  private shows = 0;

  constructor(
    private readonly maxShows = MAX_SHOWS_PER_TURN,
    private readonly tags: TagSet = GITHUB_TAGS,
  ) {}

  push(chunk: string): Piece[] {
    const out: Piece[] = [];
    let text = '';
    const flushText = () => {
      if (text) out.push({ kind: 'text', text });
      text = '';
    };

    for (const ch of chunk) {
      if (this.note !== null) {
        this.note += ch;
        if (this.note.endsWith('</note>')) {
          if (!this.noteDone)
            out.push({
              kind: 'note',
              text: this.note.slice(0, -7).trim().slice(0, MAX_NOTE_CHARS),
            });
          this.note = null;
          this.noteDone = false;
        } else if (this.note.length > MAX_NOTE_CHARS + 7 && !this.noteDone) {
          // Too long: keep what fits and drop the rest of the note up to its closing tag.
          out.push({ kind: 'note', text: this.note.trim().slice(0, MAX_NOTE_CHARS) });
          this.noteDone = true;
          this.note = this.note.slice(-6);
        } else if (this.noteDone && this.note.length > 7) {
          this.note = this.note.slice(-6);
        }
        continue;
      }

      if (this.buf) {
        this.buf += ch;
        if (ch === '"') this.quote = !this.quote;
        if (ch === '>' && !this.quote) {
          flushText();
          this.finishTag(out);
        } else if (ch === '\n' || this.buf.length >= MAX_TAG_CHARS || !couldBeTag(this.buf, this.tags)) {
          // Not a tag after all. A fresh `<` inside the buffer may still start a real one.
          const rest = this.buf;
          this.buf = '';
          this.quote = false;
          const lt = rest.indexOf('<', 1);
          if (lt === -1 || ch === '\n') text += rest;
          else {
            text += rest.slice(0, lt);
            this.buf = '';
            flushText();
            out.push(...this.push(rest.slice(lt)));
          }
        }
        continue;
      }

      if (ch === '<') {
        flushText();
        this.buf = '<';
        this.quote = false;
      } else text += ch;
    }
    flushText();
    return out;
  }

  /** The stream ended: an unfinished tag was just text, an unfinished note is kept as it is. */
  end(): Piece[] {
    const out: Piece[] = [];
    if (this.note !== null) {
      if (!this.noteDone && this.note.trim())
        out.push({ kind: 'note', text: this.note.trim().slice(0, MAX_NOTE_CHARS) });
      this.note = null;
    }
    if (this.buf) out.push({ kind: 'text', text: this.buf });
    this.buf = '';
    this.quote = false;
    return out;
  }

  private finishTag(out: Piece[]) {
    const tag = this.buf;
    this.buf = '';
    this.quote = false;
    const m = /^<(\/?)([a-zA-Z]+)([\s\S]*?)(\/?)>$/.exec(tag);
    const name = m?.[2]?.toLowerCase();
    if (!m || !name || m[1] || !this.tags.includes(name)) {
      // Unknown or stray closing tag: literal text.
      out.push({ kind: 'text', text: tag });
      return;
    }
    if (name === 'note') {
      if (!m[4]) this.note = '';
      return;
    }
    if (name === 'next') out.push({ kind: 'next' });
    else if (name === 'end') out.push({ kind: 'end' });
    else if (name === 'problem') out.push({ kind: 'problem' });
    else if (name === 'code') out.push({ kind: 'code' });
    else if (name === 'hint') {
      const level = Number(parseAttrs(m[3]!).level);
      if (level === 1 || level === 2 || level === 3) out.push({ kind: 'hint', level });
      else out.push({ kind: 'rejected', reason: 'bad_hint' });
    } else if (name === 'line') {
      const a = parseAttrs(m[3]!);
      const line = Number(a.n);
      if (Number.isInteger(line) && line >= 1 && line <= 100_000)
        out.push({ kind: 'line', line, reason: (a.reason ?? '').replace(/\s+/g, ' ').trim().slice(0, 120) });
      else out.push({ kind: 'rejected', reason: 'bad_line' });
    } else {
      const a = parseAttrs(m[3]!);
      if (!a.path) out.push({ kind: 'rejected', reason: 'bad_show' });
      else if (this.shows >= this.maxShows)
        out.push({ kind: 'rejected', reason: 'too_many_shows' });
      else {
        this.shows++;
        out.push({
          kind: 'show',
          attrs: {
            path: a.path,
            anchor: a.anchor?.trim() ? a.anchor : null,
            lines: parseLines(a.lines),
            reason: (a.reason ?? '').replace(/\s+/g, ' ').trim().slice(0, 120),
          },
        });
      }
    }
  }
}
