// The model is never told how the hidden tests went, so it cannot know. This is the second lock: if it claims
// a verdict about the code anyway, that sentence is dropped before it reaches the captions or the speaker.

const VERDICT_CLAIM = new RegExp(
  [
    // "your solution is correct", "the code looks wrong"
    String.raw`\b(?:your|the|that|this)\s+(?:code|solution|submission|answer|program|implementation)\b[^.!?\n]{0,40}\b(?:is|was|looks|seems|would be|will be|should be)\s+(?:definitely\s+|totally\s+|completely\s+)?(?:correct|right|wrong|incorrect|accepted|failing|passing)\b`,
    // "all the tests pass", "hidden tests failed"
    String.raw`\b(?:tests?|test cases)\b[^.!?\n]{0,30}\b(?:pass|passes|passed|passing|fail|fails|failed|failing)\b`,
    String.raw`\b(?:pass|passes|passed|fail|fails|failed)\s+(?:all\s+|the\s+|every\s+|some\s+|a few\s+)*(?:hidden\s+)?(?:tests?|test cases)\b`,
    String.raw`\bwrong answer\b`,
  ].join('|'),
  'i',
);

export const claimsVerdict = (sentence: string) => VERDICT_CLAIM.test(sentence);

/** Passes streamed text through one finished sentence at a time, dropping any that claim a verdict. */
export class SentenceGuard {
  private buf = '';
  dropped = 0;

  private take(final: boolean): string {
    let out = '';
    for (;;) {
      const m = /[.!?]+\s|\n/.exec(this.buf);
      if (!m) break;
      const end = m.index + m[0].length;
      const sentence = this.buf.slice(0, end);
      this.buf = this.buf.slice(end);
      if (claimsVerdict(sentence)) this.dropped++;
      else out += sentence;
    }
    if (final && this.buf) {
      if (claimsVerdict(this.buf)) this.dropped++;
      else out += this.buf;
      this.buf = '';
    }
    return out;
  }

  push(text: string): string {
    this.buf += text;
    return this.take(false);
  }

  /** The stream ended: whatever is left is the last sentence. */
  flush(): string {
    return this.take(true);
  }
}
