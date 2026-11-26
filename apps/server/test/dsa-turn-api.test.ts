import { randomUUID } from 'node:crypto';
import type { SessionView } from '@thegrave/shared';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { TIER_PROFILES } from '../src/interviews/budget.js';
import { interviewsQueue } from '../src/interviews/queue.js';
import type { ChatMessage } from '../src/interviews/llm.js';
import {
  FakeRoomInterviewer,
  ScriptedRoomInterviewer,
} from '../src/interviews/room/fake-interviewer.js';
import type {
  RoomChunk,
  RoomInterviewer,
  RoomStreamOptions,
} from '../src/interviews/room/interviewer.js';
import { prisma } from '../src/lib/prisma.js';
import { buildTestCases, STARTER_CODE } from '../src/seed/build.js';
import { problems } from '../src/seed/problems.js';
import { closeAll, registerUser, resetState } from './helpers.js';

const budget = { ...TIER_PROFILES.developer, dailyLimit: 5, roomDailyLimit: 5 };

let script: RoomInterviewer;
const interviewer: RoomInterviewer = {
  stream: (m: ChatMessage[], o: RoomStreamOptions): AsyncIterable<RoomChunk> => script.stream(m, o),
};
let scripted: ScriptedRoomInterviewer;

let app: FastifyInstance;
let alice: { authorization: string };
let bob: { authorization: string };
// The one problem the library has, with notes.
const def = problems.find((p) => p.slug === 'coin-change')!;

beforeAll(async () => {
  app = await buildApp({ interviewsEnabled: true, interviewBudget: budget, roomInterviewer: interviewer });
  await app.ready();
});
afterAll(async () => {
  await interviewsQueue.close();
  await closeAll(app);
});
beforeEach(async () => {
  await resetState();
  await prisma.problem.create({
    data: {
      slug: def.slug,
      title: def.title,
      difficulty: def.difficulty,
      statement: def.statement,
      starterCode: STARTER_CODE,
      testCases: { create: buildTestCases(def) },
    },
  });
  alice = await registerUser(app, 'alice');
  bob = await registerUser(app, 'bob');
  scripted = new ScriptedRoomInterviewer([]);
  script = scripted;
});

interface Frame {
  event: string;
  data: Record<string, unknown>;
}
const frames = (res: LightMyRequestResponse): Frame[] =>
  res.body
    .split('\n\n')
    .filter((f) => f.startsWith('event:'))
    .map((f) => {
      const [e, d] = f.split('\n');
      return { event: e!.slice(7), data: JSON.parse(d!.slice(6)) as Record<string, unknown> };
    });
const spoken = (res: LightMyRequestResponse) =>
  frames(res)
    .filter((f) => f.event === 'delta')
    .map((f) => f.data.text)
    .join('');

const create = async (h = alice) => {
  const res = await app.inject({
    method: 'POST',
    url: '/api/interviews/sessions',
    headers: h,
    payload: { kind: 'DSA', language: 'python' },
  });
  expect(res.statusCode).toBe(201);
  return res.json<{ id: string }>().id;
};
const view = async (id: string, h = alice) =>
  (await app.inject({ method: 'GET', url: `/api/interviews/sessions/${id}`, headers: h })).json<SessionView>();
const turn = (id: string, body: Record<string, unknown>, h = alice) =>
  app.inject({
    method: 'POST',
    url: `/api/interviews/sessions/${id}/turns`,
    headers: h,
    payload: { clientTurnId: randomUUID(), inputMode: 'text', ...body },
  });
const start = (id: string) => turn(id, { kind: 'start' });
const answer = (id: string, text: string, extra: Record<string, unknown> = {}) =>
  turn(id, { kind: 'answer', text, ...extra });
const row = (id: string) => prisma.interviewSession.findUniqueOrThrow({ where: { id } });
/** Push the session clock forward by moving its start back. */
const age = (id: string, sec: number) =>
  prisma.interviewSession.update({ where: { id }, data: { startedAt: new Date(Date.now() - sec * 1000) } });

describe('starting', () => {
  it('opens with the interviewer greeting, makes the session LIVE, and shows no problem yet', async () => {
    const id = await create();
    scripted.calls.length = 0;
    (scripted as unknown as { script: unknown[] }).script.push(['Hi, I am Grave. ', 'Tell me about yourself.']);
    const res = await start(id);
    expect(res.statusCode).toBe(200);
    expect(spoken(res)).toBe('Hi, I am Grave. Tell me about yourself.');
    expect(frames(res).at(-1)).toMatchObject({ event: 'done', data: { ended: false } });

    const v = await view(id);
    expect(v).toMatchObject({ kind: 'DSA', status: 'LIVE', phase: 'INTRO' });
    expect(v.turns).toHaveLength(1);
    expect(v.turns[0]).toMatchObject({ role: 'INTERVIEWER', text: 'Hi, I am Grave. Tell me about yourself.' });
    expect(v.dsa).toMatchObject({ problem: null, editorUnlocked: false, submitted: false, runsLeft: 60 });
  });

  it('sends the interviewer the brief with the notes and no GitHub material', async () => {
    const id = await create();
    (scripted as unknown as { script: unknown[] }).script.push(['Hello. ']);
    await start(id);
    const sent = scripted.calls[0]!.messages;
    expect(sent[0]!.content).toContain('coding interview');
    expect(sent[1]!.content).toContain('<interviewer_notes>');
    expect(sent[1]!.content).toContain('Find the fewest coins'.slice(0, 8) && 'coin');
    expect(sent.at(-1)!.content).toContain('<event kind="start"/>');
    expect(sent.at(-1)!.content).toContain('phase=INTRO');
  });

  it('refuses a second start, an answer before the start, and other users', async () => {
    const id = await create();
    expect((await answer(id, 'hello')).statusCode).toBe(409);
    (scripted as unknown as { script: unknown[] }).script.push(['Hi. ']);
    expect((await start(id)).statusCode).toBe(200);
    expect((await start(id)).statusCode).toBe(409);
    expect((await start(id).then(() => turn(id, { kind: 'start' }, bob))).statusCode).toBe(404);
  });
});

describe('the problem and the editor', () => {
  async function liveAt(phase: string, extra: Record<string, unknown> = {}) {
    const id = await create();
    await prisma.interviewSession.update({
      where: { id },
      data: { status: 'LIVE', phase: phase as never, turnCount: 1, startedAt: new Date(), ...extra },
    });
    await prisma.interviewTurn.create({
      data: { sessionId: id, position: 0, role: 'INTERVIEWER', phase: 'INTRO', text: 'Hi.', raw: 'Hi.' },
    });
    return id;
  }
  const next = (...chunks: string[]) => (scripted as unknown as { script: unknown[] }).script.push(chunks);

  it('reveals the problem only when the interviewer presents it', async () => {
    const id = await liveAt('PROBLEM');
    expect((await view(id)).dsa!.problem).toBeNull();
    expect(JSON.stringify(await view(id))).not.toContain('Coin Change');

    next("<problem/>It's on your screen. ", 'Any questions?');
    const res = await answer(id, 'ok');
    expect(res.body).not.toContain('<problem/>');
    expect(spoken(res)).toBe("It's on your screen. Any questions?");
    expect(frames(res).filter((f) => f.event === 'dsa').map((f) => f.data)).toEqual([{ type: 'show_problem' }]);

    const v = await view(id);
    expect(v.dsa!.problem).toMatchObject({ slug: 'coin-change', title: def.title });
    // only the samples are in the view, never hidden tests
    expect(v.dsa!.problem!.samples.length).toBeGreaterThan(0);
    const hidden = buildTestCases(def).find((t) => !t.isSample)!;
    expect(JSON.stringify(v)).not.toContain(JSON.stringify(hidden.expected));
  });

  it('presents the problem only once', async () => {
    const id = await liveAt('PROBLEM', { signals: { problemShownAt: new Date().toISOString() } });
    next('<problem/>Again. ');
    const res = await answer(id, 'ok');
    expect(frames(res).filter((f) => f.event === 'dsa')).toHaveLength(0);
  });

  it('opens the editor on <code/> once the approach is being discussed, not before', async () => {
    const early = await liveAt('PROBLEM');
    next('<code/>Start coding. ');
    const e = await answer(early, 'ok');
    expect(frames(e).filter((f) => f.event === 'dsa')).toHaveLength(0);
    expect((await view(early)).dsa!.editorUnlocked).toBe(false);
    await prisma.interviewSession.update({ where: { id: early }, data: { status: 'ENDED' } });

    const ok = await liveAt('APPROACH', { signals: { problemShownAt: new Date().toISOString() } });
    next('<code/>Go ahead. ');
    const res = await answer(ok, 'I will use dp');
    expect(frames(res).filter((f) => f.event === 'dsa').map((f) => f.data)).toEqual([{ type: 'unlock_editor' }]);
    expect((await view(ok)).dsa!.editorUnlocked).toBe(true);
  });

  it('opens the editor by itself when the phase reaches CODING, even if the model forgets', async () => {
    const id = await liveAt('APPROACH', {
      signals: { problemShownAt: new Date().toISOString(), next: true },
    });
    next('Sounds good. ');
    const res = await answer(id, 'dp over amounts');
    expect(frames(res).filter((f) => f.event === 'phase')[0]!.data).toMatchObject({ phase: 'CODING' });
    expect((await view(id)).dsa!.editorUnlocked).toBe(true);
    expect(frames(res).some((f) => f.event === 'dsa' && f.data.type === 'unlock_editor')).toBe(true);
  });

  it('shows the problem by itself once the approach is being discussed', async () => {
    const id = await liveAt('PROBLEM', { signals: { next: true } });
    next('What is the simplest approach? ');
    await answer(id, 'no questions');
    expect((await view(id)).phase).toBe('APPROACH');
    expect((await view(id)).dsa!.problem).not.toBeNull();
  });
});

describe('the code the interviewer sees', () => {
  it('reads the editor sent with the turn, saves it, and snapshots it on the candidate turn', async () => {
    const id = await create();
    await prisma.interviewSession.update({
      where: { id },
      data: { status: 'LIVE', phase: 'CODING', turnCount: 1, startedAt: new Date(), signals: { problemShownAt: 'x', editorUnlockedAt: 'x' } },
    });
    await prisma.interviewTurn.create({
      data: { sessionId: id, position: 0, role: 'INTERVIEWER', phase: 'CODING', text: 'Go.', raw: 'Go.' },
    });
    (scripted as unknown as { script: unknown[] }).script.push(['Nice. ']);
    const code = 'def f(a):\n    return a\n';
    await answer(id, 'writing it now', { code });

    const sent = scripted.calls[0]!.messages.at(-1)!.content;
    expect(sent).toContain('1| def f(a):');
    expect(sent).toContain('2|     return a');
    expect((await row(id)).code).toBe(code);
    const cand = await prisma.interviewTurn.findFirstOrThrow({ where: { sessionId: id, role: 'CANDIDATE' } });
    expect(cand.codeSnapshot).toBe(code);
    expect(cand.phase).toBe('CODING');
    expect((await view(id)).dsa!.code).toBe(code);
  });

  it('rejects code over the size cap', async () => {
    const id = await create();
    expect((await turn(id, { kind: 'answer', text: 'x', code: 'x'.repeat(64 * 1024 + 1) })).statusCode).toBe(400);
  });

  it('tells the interviewer the candidate ran and submitted, without any result', async () => {
    const id = await create();
    const user = await prisma.user.findFirstOrThrow({ where: { username: 'alice' } });
    const problemId = (await row(id)).problemId!;
    const sub = await prisma.submission.create({
      data: { userId: user.id, problemId, kind: 'INTERVIEW_SUBMIT', language: 'python', code: 'x', status: 'DONE', verdict: 'WRONG_ANSWER', testsPassed: 1, testsTotal: 9 },
    });
    await prisma.submission.create({
      data: { userId: user.id, problemId, kind: 'INTERVIEW_RUN', language: 'python', code: 'x', stdin: '3\n1 2 3', status: 'DONE', results: { status: 'OK', stdout: '6\n', stderr: '', timeMs: 5, compileOutput: null } },
    });
    await prisma.interviewSession.update({
      where: { id },
      data: { status: 'LIVE', phase: 'TESTING', turnCount: 1, startedAt: new Date(), submissionId: sub.id, runCount: 1, signals: { problemShownAt: 'x', editorUnlockedAt: 'x' } },
    });
    await prisma.interviewTurn.create({
      data: { sessionId: id, position: 0, role: 'INTERVIEWER', phase: 'TESTING', text: 'Hi.', raw: 'Hi.' },
    });
    (scripted as unknown as { script: unknown[] }).script.push(['How would you test it? ']);
    await answer(id, 'I submitted');
    const sent = scripted.calls[0]!.messages.map((m) => m.content).join('\n');
    expect(sent).toContain('submitted=yes');
    expect(sent).toContain('status=OK');
    expect(sent).toContain('stdout="6"');
    expect(sent).not.toMatch(/WRONG_ANSWER|testsPassed|1 ?\/ ?9/);
  });
});

describe('what the interviewer may say and do', () => {
  async function coding() {
    const id = await create();
    await prisma.interviewSession.update({
      where: { id },
      data: { status: 'LIVE', phase: 'CODING', turnCount: 1, startedAt: new Date(), code: 'a = 1\nb = 2\n', signals: { problemShownAt: 'x', editorUnlockedAt: 'x' } },
    });
    await prisma.interviewTurn.create({
      data: { sessionId: id, position: 0, role: 'INTERVIEWER', phase: 'CODING', text: 'Go.', raw: 'Go.' },
    });
    return id;
  }
  const next = (...chunks: string[]) => (scripted as unknown as { script: unknown[] }).script.push(chunks);

  it('drops a sentence that claims a verdict, keeps the rest, and counts it', async () => {
    const id = await coding();
    next('Got it. ', 'Your solution is correct. ', 'What is the complexity? ');
    const res = await answer(id, 'done');
    expect(spoken(res)).toBe('Got it. What is the complexity? ');
    expect(res.body).not.toContain('correct');
    const stored = await prisma.interviewTurn.findFirstOrThrow({ where: { sessionId: id, role: 'INTERVIEWER', position: 2 } });
    expect(stored.text).toBe('Got it. What is the complexity?');
    expect(((await row(id)).metrics as { rejectedActions: number }).rejectedActions).toBe(1);
  });

  it('climbs the hint ladder one rung at a time', async () => {
    const id = await coding();
    next('Think about prefixes. <hint level="3"/>');
    await answer(id, 'stuck');
    expect((await row(id)).signals).not.toHaveProperty('hints');

    next('Think about sums. <hint level="1"/>');
    await answer(id, 'still stuck');
    next('A running total helps. <hint level="2"/>');
    await answer(id, 'hmm');
    expect(((await row(id)).signals as { hints: number[] }).hints).toEqual([1, 2]);
    expect(scripted.calls.at(-1)!.messages.at(-1)!.content).toContain('hints_given=1');
  });

  it('highlights a line that exists, at most two per turn, and ignores the rest', async () => {
    const id = await coding();
    next('Look here. <line n="1" reason="init"/><line n="2" reason="again"/><line n="1" reason="third"/><line n="99" reason="nope"/>');
    const res = await answer(id, 'ok', { code: 'a = 1\nb = 2\n' });
    const marks = frames(res).filter((f) => f.event === 'dsa').map((f) => f.data);
    expect(marks).toEqual([
      { type: 'highlight_line', line: 1, reason: 'init' },
      { type: 'highlight_line', line: 2, reason: 'again' },
    ]);
    expect((await view(id)).dsa!.highlights).toHaveLength(2);
  });

  it('keeps the phase moving on <next/> and ends after the closing turn', async () => {
    const id = await coding();
    next('Good. <next/>');
    await answer(id, 'finished');
    expect((await row(id)).signals).toMatchObject({ next: true });
    next('How would you test this? ');
    const res = await answer(id, 'with edge cases');
    expect(frames(res).find((f) => f.event === 'phase')!.data).toMatchObject({ phase: 'TESTING' });
    expect((await row(id)).signals).toMatchObject({ next: false });

    await age(id, 2700 - 30);
    next('Thank you, that is the interview. <end/>');
    const last = await answer(id, 'thanks');
    expect(frames(last).at(-1)).toMatchObject({ event: 'done', data: { ended: true } });
    expect(await row(id)).toMatchObject({ status: 'ENDED', phase: 'WRAP_UP' });
    expect((await answer(id, 'again')).statusCode).toBe(410);
  });

  it('forces the wrap-up and a hard stop when the time is far over', async () => {
    const id = await coding();
    await age(id, 2700 + 300);
    next('We are out of time, thank you. ');
    const res = await answer(id, 'ok');
    expect(frames(res).at(-1)).toMatchObject({ event: 'done', data: { ended: true } });
    expect((await row(id)).status).toBe('ENDED');
  });

  it('replays a repeated turn without calling the model again', async () => {
    const id = await coding();
    next('Fine. ');
    const clientTurnId = randomUUID();
    const first = await turn(id, { kind: 'answer', text: 'x', clientTurnId });
    const again = await turn(id, { kind: 'answer', text: 'x', clientTurnId });
    // a replay is one frame with the stored reply, not a new stream
    expect(frames(again).at(-1)).toMatchObject({ event: 'done', data: { text: 'Fine.' } });
    expect(spoken(first)).toBe('Fine. ');
    expect(scripted.calls).toHaveLength(1);
    expect(await prisma.interviewTurn.count({ where: { sessionId: id, role: 'CANDIDATE' } })).toBe(1);
  });

  it('keeps what was said and reports an error when the model fails mid-reply', async () => {
    const id = await coding();
    (scripted as unknown as { script: unknown[] }).script.push({ chunks: ['Half a thought. '], then: new Error('boom') });
    const res = await answer(id, 'ok');
    expect(spoken(res)).toBe('Half a thought. ');
    expect(frames(res).at(-1)!.event).toBe('error');
    expect((await row(id)).status).toBe('LIVE');
  });
});

describe('a whole interview with the offline interviewer', () => {
  it('runs from the greeting to the closing message, through every phase', async () => {
    script = new FakeRoomInterviewer();
    const id = await create();
    const seen: string[] = [];
    const record = (res: LightMyRequestResponse) => {
      const p = frames(res).find((f) => f.event === 'phase')?.data.phase as string | undefined;
      if (p && seen.at(-1) !== p) seen.push(p);
    };

    const first = await start(id);
    record(first);
    expect(spoken(first)).toMatch(/Grave/);
    expect(spoken(first)).toMatch(/background/);

    let ended = false;
    for (let i = 0; i < 40 && !ended; i++) {
      // pretend the clock moves so the time-based rules are exercised too
      const res = await answer(id, 'I would use a hashmap approach here', { code: 'x = 1\ny = 2\n' });
      expect(res.statusCode).toBe(200);
      record(res);
      ended = (frames(res).at(-1)!.data as { ended?: boolean }).ended === true;
    }
    expect(ended).toBe(true);
    expect(seen).toEqual(['INTRO', 'PROBLEM', 'APPROACH', 'CODING', 'TESTING', 'COMPLEXITY', 'CANDIDATE_QUESTIONS', 'WRAP_UP']);

    const final = await view(id);
    expect(final.status).toBe('ENDED');
    expect(final.dsa).toMatchObject({ editorUnlocked: true, submitted: false });
    expect(final.dsa!.problem).not.toBeNull();
    // the interviewer quoted something the candidate said
    expect(final.turns.some((t) => t.role === 'INTERVIEWER' && /hashmap/.test(t.text))).toBe(true);
    // no tag ever reached the transcript
    expect(final.turns.every((t) => !/<\/?(problem|code|next|end|hint|line|note)\b/.test(t.text))).toBe(true);
  });
});
