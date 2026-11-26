import { describe, expect, it } from 'vitest';
import { classifyRecognitionError, rankVoices, wordCount } from './speech';

const v = (name: string, lang = 'en-US', extra: { default?: boolean } = {}) => ({
  name,
  lang,
  ...extra,
});

describe('rankVoices', () => {
  it('prefers neural/online voices, then Google US English, then Samantha/Ava/Alex, then the rest', () => {
    const ranked = rankVoices([
      v('Zarvox'),
      v('Alex'),
      v('Google US English'),
      v('Microsoft Aria Online (Natural)'),
      v('Daniel', 'en-GB'),
    ]).map((x) => x.name);
    expect(ranked).toEqual([
      'Microsoft Aria Online (Natural)',
      'Google US English',
      'Alex',
      'Daniel',
      'Zarvox',
    ]);
  });

  it('keeps only voices in the language', () => {
    expect(rankVoices([v('Amélie', 'fr-FR'), v('Alex')]).map((x) => x.name)).toEqual(['Alex']);
    expect(rankVoices([v('Amélie', 'fr-FR')])).toEqual([]);
    expect(rankVoices([v('Amélie', 'fr-FR')], 'fr').map((x) => x.name)).toEqual(['Amélie']);
  });

  it('breaks ties with the default voice, then the name', () => {
    expect(
      rankVoices([v('Bob'), v('Al', 'en-US', { default: true }), v('Cy')]).map((x) => x.name),
    ).toEqual(['Al', 'Bob', 'Cy']);
  });

  it('does not mutate its input', () => {
    const input = [v('B'), v('A')];
    rankVoices(input);
    expect(input.map((x) => x.name)).toEqual(['B', 'A']);
  });
});

describe('classifyRecognitionError', () => {
  it('treats no-speech and aborted as normal', () => {
    expect(classifyRecognitionError('no-speech', 1)).toEqual({ retry: true, networkStrikes: 0 });
    expect(classifyRecognitionError('aborted', 0)).toEqual({ retry: true, networkStrikes: 0 });
  });

  it('gives up on a denied service or a missing microphone', () => {
    expect(classifyRecognitionError('not-allowed', 0)).toEqual({ fatal: 'denied' });
    expect(classifyRecognitionError('service-not-allowed', 0)).toEqual({ fatal: 'denied' });
    expect(classifyRecognitionError('audio-capture', 0)).toEqual({ fatal: 'no-mic' });
    expect(classifyRecognitionError('language-not-supported', 0)).toEqual({
      fatal: 'unsupported-language',
    });
  });

  it('allows one network error, not two in a row', () => {
    expect(classifyRecognitionError('network', 0)).toEqual({ retry: true, networkStrikes: 1 });
    expect(classifyRecognitionError('network', 1)).toEqual({ fatal: 'network' });
  });

  it('retries unknown errors without counting them', () => {
    expect(classifyRecognitionError('something-new', 1)).toEqual({
      retry: true,
      networkStrikes: 1,
    });
  });
});

describe('wordCount', () => {
  it('counts words', () => {
    expect(wordCount('  I used  a retry loop ')).toBe(5);
    expect(wordCount('')).toBe(0);
  });
});
