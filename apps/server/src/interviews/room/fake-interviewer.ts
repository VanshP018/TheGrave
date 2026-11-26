import { DSA_BRIEF_MARK } from '../dsa/prompt.js';
import { fakeDsaStream } from '../dsa/fake.js';
import type { ChatMessage, LlmUsage } from '../llm.js';
import { estimateTokens } from '../pack.js';
import { estimateMessages } from '../prompts.js';
import type { RoomChunk, RoomInterviewer, RoomStreamOptions } from './interviewer.js';

const CHUNK_CHARS = 12;
const CHUNK_MS = 10;

const STOPWORDS = new Set(
  'about after again also because been before being could every from have just like make really should that their them then there these they this very want were what when where which while with would your'.split(
    ' ',
  ),
);

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const t = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(signal.reason);
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

const usageFor = (messages: ChatMessage[], text: string): LlmUsage => ({
  model: 'fake',
  inputTokens: estimateMessages(messages),
  outputTokens: estimateTokens(text),
  cachedInputTokens: 0,
  reasoningTokens: null,
});

/** Text in small chunks, ten ms apart, like a model streaming; then one usage event. */
export async function* stream(
  messages: ChatMessage[],
  text: string,
  signal: AbortSignal,
): AsyncGenerator<RoomChunk> {
  for (let i = 0; i < text.length; i += CHUNK_CHARS) {
    await sleep(CHUNK_MS, signal);
    yield { type: 'text', text: text.slice(i, i + CHUNK_CHARS) };
  }
  yield { type: 'usage', usage: usageFor(messages, text) };
}

/** The first word of an answer worth quoting back ("I used a retry loop" -> retry). */
export function keywordOf(text: string): string | null {
  for (const w of text.toLowerCase().match(/[a-z][a-z0-9_-]{4,}/g) ?? [])
    if (!STOPWORDS.has(w)) return w;
  return null;
}

interface FakeAgendaLine {
  topic: string;
  question: string;
  evidence: { path: string; start: number }[];
}

/** The first agenda line of the brief: "a1 | CATEGORY | topic | question | evidence: path:1-5; path:7-9". */
function firstAgenda(brief: string): FakeAgendaLine | null {
  const line = /^a1 \| [^|]*\| ([^|]*)\| ([^|]*)\| evidence: (.*)$/m.exec(brief);
  if (!line) return null;
  const evidence = line[3]!
    .split(';')
    .map((e) => /^\s*(.+?):(\d+)-\d+\s*$/.exec(e))
    .filter((m): m is RegExpExecArray => !!m)
    .map((m) => ({ path: m[1]!, start: Number(m[2]) }));
  return { topic: line[1]!.trim(), question: line[2]!.trim(), evidence };
}

/** The text of a pinned line ("12| code") so the fake's show tag carries a real anchor. */
function pinnedLine(brief: string, path: string, n: number): string | null {
  const block = new RegExp(
    `<repository_file path="${path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"[^>]*>\\n([\\s\\S]*?)</repository_file>`,
  ).exec(brief);
  const m = block ? new RegExp(`^${n}\\| (.*)$`, 'm').exec(block[1]!) : null;
  return m ? m[1]!.trim() : null;
}

/**
 * A deterministic interviewer for E2E and offline development (INTERVIEW_MODEL=fake). It follows the same phases
 * as the real one, opens real fixture evidence with a show tag, and quotes a word from the candidate's answer so
 * a test can see the answer made the round trip.
 */
export class FakeRoomInterviewer implements RoomInterviewer {
  stream(messages: ChatMessage[], opts: RoomStreamOptions): AsyncIterable<RoomChunk> {
    if (messages.some((m) => m.content.startsWith(DSA_BRIEF_MARK)))
      return fakeDsaStream(messages, opts.signal);
    const brief = messages.find((m) => m.content.startsWith('<interview_brief>'))?.content ?? '';
    const ctx = messages[messages.length - 1]!.content;
    const phase = /phase=([A-Z_]+)/.exec(ctx)?.[1] ?? 'INTRO';
    const changed = ctx.includes('phase_changed=true');
    const used = Number(/followups_used=(\d+)/.exec(ctx)?.[1] ?? 0);
    const said = /<candidate_said>([\s\S]*?)<\/candidate_said>/.exec(ctx)?.[1] ?? null;
    const nudge = ctx.includes('<event kind="nudge"/>');
    const repo = /^repo: (.*)$/m.exec(brief)?.[1] ?? 'your project';
    const key = said ? keywordOf(said) : null;
    const note = said
      ? `<note>${key ? `Mentioned ${key}` : 'Short answer'}; no specifics or numbers yet.</note>`
      : '';

    let text: string;
    if (nudge) text = 'Take your time. Would you like me to rephrase the question?';
    else if (phase === 'WRAP_UP')
      text = `${note}Thanks, this was a good conversation about ${repo}. Good luck!<end/>`;
    else if (phase === 'DEEP_DIVE' && changed) {
      const a = firstAgenda(brief);
      const ev = a?.evidence[0];
      const anchor = ev ? pinnedLine(brief, ev.path, ev.start) : null;
      const show = ev
        ? `<show path="${ev.path}"${anchor ? ` anchor="${anchor.replaceAll('"', "'")}"` : ''} reason="${a?.topic ?? 'a key file'}"/>`
        : '';
      text = `${note}Thanks. Let's look at this part of ${repo}. ${show}${a?.question ?? 'Walk me through how it works.'}`;
    } else if (phase === 'DEEP_DIVE') {
      text =
        `${note}Got it${key ? `. You mentioned ${key}` : ''}. ` +
        (used === 0
          ? 'Why did you build it that way instead of the alternatives?'
          : 'What happens when that fails halfway through?') +
        (used >= 1 ? '<next/>' : '');
    } else if (said !== null)
      text = `${note}Got it${key ? `. You mentioned ${key}` : ''}. Let's keep going. How are you finding the interview so far?`;
    else
      text = `Hi, I'm Grave, and I'll be your interviewer today. We'll spend a little while on ${repo}. How's your day going?`;
    return stream(messages, text, opts.signal);
  }
}

export type ScriptStep = string[] | Error | ((messages: ChatMessage[]) => string[] | Error);

/**
 * Replays canned chunks, one entry per turn, for unit and API tests. A string[] is the reply's chunks; an Error
 * thrown after the chunks before it (use `{ chunks, then: Error }` via a function if both are needed).
 */
export class ScriptedRoomInterviewer implements RoomInterviewer {
  readonly calls: { messages: ChatMessage[]; opts: RoomStreamOptions }[] = [];

  constructor(
    private readonly script: (ScriptStep | { chunks: string[]; then: Error })[],
    private readonly usage: Partial<LlmUsage> = {},
  ) {}

  stream(messages: ChatMessage[], opts: RoomStreamOptions): AsyncIterable<RoomChunk> {
    this.calls.push({ messages, opts });
    const step = this.script.shift();
    const extra = this.usage;
    return (async function* () {
      if (step === undefined) throw new Error('ScriptedRoomInterviewer: script exhausted');
      let resolved = typeof step === 'function' ? step(messages) : step;
      let after: Error | null = null;
      if (!Array.isArray(resolved) && !(resolved instanceof Error)) {
        after = resolved.then;
        resolved = resolved.chunks;
      }
      if (resolved instanceof Error) throw resolved;
      let text = '';
      for (const c of resolved as string[]) {
        if (opts.signal.aborted) return;
        text += c;
        yield { type: 'text', text: c };
      }
      yield {
        type: 'usage',
        usage: { ...usageFor(messages, text), model: 'openai/gpt-oss-120b', ...extra },
      };
      if (after) throw after;
    })();
  }
}
