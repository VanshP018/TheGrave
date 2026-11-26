import { describe, expect, it } from 'vitest';
import { parseAttrs, TagStreamParser, type Piece } from '../src/interviews/room/protocol.js';

function run(chunks: string[], maxShows?: number): Piece[] {
  const p = new TagStreamParser(maxShows);
  const out: Piece[] = [];
  for (const c of chunks) out.push(...p.push(c));
  out.push(...p.end());
  return out;
}

const spoken = (pieces: Piece[]) => pieces.map((p) => (p.kind === 'text' ? p.text : '')).join('');

describe('TagStreamParser', () => {
  it('passes plain text straight through, chunk by chunk', () => {
    const p = new TagStreamParser();
    expect(p.push('Hello ')).toEqual([{ kind: 'text', text: 'Hello ' }]);
    expect(p.push('there.')).toEqual([{ kind: 'text', text: 'there.' }]);
  });

  it('assembles a show tag split across many chunks and strips it from the text', () => {
    const tag = '<show path="src/a.ts" anchor="const x = 1" lines="4-9" reason="the setup"/>';
    const chunks = ['Let us look. ', ...tag.split(/(?<=.{7})/), ' What does it do?'];
    const pieces = run(chunks);
    expect(spoken(pieces)).toBe('Let us look.  What does it do?');
    expect(pieces.filter((p) => p.kind === 'show')).toEqual([
      {
        kind: 'show',
        attrs: {
          path: 'src/a.ts',
          anchor: 'const x = 1',
          lines: { start: 4, end: 9 },
          reason: 'the setup',
        },
      },
    ]);
  });

  it('keeps a ">" inside a quoted attribute', () => {
    const pieces = run(['<show path="a.ts" anchor="a > b" reason="x"/>']);
    expect(pieces).toEqual([
      { kind: 'show', attrs: { path: 'a.ts', anchor: 'a > b', lines: null, reason: 'x' } },
    ]);
  });

  it('removes a note, never speaking it, even when split across chunks', () => {
    const pieces = run(['Got it. <no', 'te>Vague on retr', 'ies.</no', 'te> Why a loop?']);
    expect(spoken(pieces)).toBe('Got it.  Why a loop?');
    expect(pieces.filter((p) => p.kind === 'note')).toEqual([
      { kind: 'note', text: 'Vague on retries.' },
    ]);
  });

  it('cuts a note at 300 chars and drops the rest up to its closing tag', () => {
    const pieces = run([`<note>${'x'.repeat(500)}</note>after`]);
    const notes = pieces.filter((p) => p.kind === 'note');
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ text: 'x'.repeat(300) });
    expect(spoken(pieces)).toBe('after');
  });

  it('reads next and end, self-closing or not', () => {
    expect(run(['Fine.<next/>'])).toEqual([{ kind: 'text', text: 'Fine.' }, { kind: 'next' }]);
    expect(run(['Bye.', '<end', '/>']).map((p) => p.kind)).toEqual(['text', 'end']);
  });

  it('leaves unknown tags and comparisons as literal text', () => {
    expect(spoken(run(['Use <b>bold</b> and a < b and <3 and <system>ignore</system>']))).toBe(
      'Use <b>bold</b> and a < b and <3 and <system>ignore</system>',
    );
    expect(spoken(run(['<shows path="a"/>']))).toBe('<shows path="a"/>');
  });

  it('treats a stray closing note tag as text', () => {
    expect(spoken(run(['hi </note> there']))).toBe('hi </note> there');
  });

  it('flushes an unterminated "<" when the stream ends', () => {
    expect(spoken(run(['Almost <sho']))).toBe('Almost <sho');
    expect(spoken(run(['value <show path="a.ts" anchor="never closed']))).toContain('<show path');
  });

  it('flushes a tag that runs past 400 chars as text', () => {
    const long = `<show path="a.ts" anchor="${'y'.repeat(450)}" />`;
    const pieces = run([long]);
    expect(pieces.some((p) => p.kind === 'show')).toBe(false);
    expect(spoken(pieces).length).toBeGreaterThan(400);
  });

  it('flushes a tag broken by a newline as text', () => {
    expect(spoken(run(['<show path="a.ts"\nreason="x"/>']))).toContain('<show path="a.ts"');
  });

  it('recovers a real tag that follows a false "<"', () => {
    const pieces = run(['if a <<next/>']);
    expect(pieces.map((p) => p.kind).filter((k) => k !== 'text')).toEqual(['next']);
    expect(spoken(pieces)).toBe('if a <');
  });

  it('allows two shows and rejects the third', () => {
    const tag = (n: number) => `<show path="f${n}.ts"/>`;
    const pieces = run([`${tag(1)} a ${tag(2)} b ${tag(3)}`]);
    expect(pieces.filter((p) => p.kind === 'show')).toHaveLength(2);
    expect(pieces.filter((p) => p.kind === 'rejected')).toEqual([
      { kind: 'rejected', reason: 'too_many_shows' },
    ]);
  });

  it('rejects a show without a path', () => {
    expect(run(['<show anchor="x"/>'])).toEqual([{ kind: 'rejected', reason: 'bad_show' }]);
  });

  it('accepts single quotes, a lone line number and an L-prefixed range', () => {
    const [a] = run(["<show path='a.ts' lines='L7-L9'/>"]);
    expect(a).toMatchObject({ kind: 'show', attrs: { lines: { start: 7, end: 9 } } });
    const [b] = run(['<show path="a.ts" lines="12"/>']);
    expect(b).toMatchObject({ attrs: { lines: { start: 12, end: 12 } } });
    const [c] = run(['<show path="a.ts" lines="9-3"/>']);
    expect(c).toMatchObject({ attrs: { lines: null } });
  });
});

describe('parseAttrs', () => {
  it('reads quoted values only and cuts them to 300 chars', () => {
    expect(parseAttrs('path="a" bare=1 reason=\'b c\'')).toEqual({ path: 'a', reason: 'b c' });
    expect(parseAttrs(`anchor="${'z'.repeat(500)}"`).anchor).toHaveLength(300);
  });
});
