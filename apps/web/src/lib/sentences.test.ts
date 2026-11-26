import { SentenceSplitter, splitSentences } from '@thegrave/shared';
import { describe, expect, it } from 'vitest';

const stream = (chunks: string[], max?: number) => {
  const s = new SentenceSplitter(max);
  return [...chunks.flatMap((c) => s.push(c)), ...s.flush()];
};

describe('SentenceSplitter', () => {
  it('emits a sentence only once its trailing space has arrived', () => {
    const s = new SentenceSplitter();
    expect(s.push('Hello there.')).toEqual([]);
    expect(s.push(' How are')).toEqual(['Hello there.']);
    expect(s.push(' you?')).toEqual([]);
    expect(s.flush()).toEqual(['How are you?']);
  });

  it('splits on ! and ? and keeps closing quotes with their sentence', () => {
    expect(splitSentences('Really? Yes! He said "go." Then left.')).toEqual([
      'Really?',
      'Yes!',
      'He said "go."',
      'Then left.',
    ]);
  });

  it('does not split decimals, versions or common abbreviations', () => {
    expect(splitSentences('Version 3.5 is fine, e.g. for this. Next one.')).toEqual([
      'Version 3.5 is fine, e.g. for this.',
      'Next one.',
    ]);
    expect(splitSentences('Ask Dr. Smith about it. Then go.')).toEqual([
      'Ask Dr. Smith about it.',
      'Then go.',
    ]);
  });

  it('is the same however the text is chunked', () => {
    const text = 'First, a sentence. Second one here! And a third? Done.';
    const expected = splitSentences(text);
    for (let i = 1; i < text.length; i++)
      expect(stream([text.slice(0, i), text.slice(i)]), `cut ${i}`).toEqual(expected);
    expect(stream([...text])).toEqual(expected);
  });

  it('cuts a long run at a comma once it passes the limit', () => {
    const long = `${'word '.repeat(12).trim()}, then ${'more '.repeat(20).trim()}`;
    const out = stream([long], 80);
    expect(out.length).toBeGreaterThan(1);
    expect(out[0]!.endsWith(',')).toBe(true);
    expect(out.join(' ')).toBe(long);
  });

  it('falls back to a space when there is no comma', () => {
    const run = 'abcdefghij '.repeat(30).trim();
    const out = stream([run], 60);
    expect(out.length).toBeGreaterThan(2);
    expect(out.every((s) => s.length <= 61)).toBe(true);
    expect(out.join(' ')).toBe(run);
  });

  it('never yields empty strings and flush is idempotent', () => {
    const s = new SentenceSplitter();
    expect(s.push('   ')).toEqual([]);
    expect(s.flush()).toEqual([]);
    s.push('Tail');
    expect(s.flush()).toEqual(['Tail']);
    expect(s.flush()).toEqual([]);
  });
});
