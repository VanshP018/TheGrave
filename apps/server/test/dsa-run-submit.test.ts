import type { InterviewRunView } from '@thegrave/shared';
import type { Worker } from 'bullmq';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DockerExecutor } from '../src/judge/docker-executor.js';
import { submissionsQueue } from '../src/judge/queue.js';
import { createJudgeWorker } from '../src/judge/worker.js';
import { prisma } from '../src/lib/prisma.js';
import { MAX_RUNS_PER_SESSION } from '../src/modules/interviews/dsa-routes.js';
import { buildTestCases, STARTER_CODE } from '../src/seed/build.js';
import { problems } from '../src/seed/problems.js';
import { closeAll, registerUser, resetState, setupApp } from './helpers.js';

let app: FastifyInstance;
let worker: Worker;
let alice: { authorization: string };
let bob: { authorization: string };
let problemId: string;

const def = problems.find((p) => p.slug === 'sum-of-array')!;
const tests = buildTestCases(def);
const SOLUTION = 'import sys\nd = sys.stdin.read().split()\nprint(sum(map(int, d[1:])))\n';
const WRONG = 'print(0)\n';

beforeAll(async () => {
  app = await setupApp();
  worker = createJudgeWorker(new DockerExecutor({ image: 'thegrave-judge:latest' }), {
    concurrency: 2,
  });
});
afterAll(async () => {
  await worker.close();
  await submissionsQueue.close();
  await closeAll(app);
});
beforeEach(async () => {
  await resetState();
  const p = await prisma.problem.create({
    data: {
      slug: def.slug,
      title: def.title,
      difficulty: def.difficulty,
      statement: def.statement,
      starterCode: STARTER_CODE,
      testCases: { create: tests },
    },
  });
  problemId = p.id;
  alice = await registerUser(app, 'alice');
  bob = await registerUser(app, 'bob');
});

async function session(name = 'alice', data: Record<string, unknown> = {}) {
  const user = await prisma.user.findFirstOrThrow({ where: { username: name } });
  return prisma.interviewSession.create({
    data: {
      userId: user.id,
      kind: 'DSA',
      status: 'LIVE',
      level: 'MID',
      problemId,
      signals: { editorUnlockedAt: new Date().toISOString() },
      ...data,
    },
  });
}

const run = (id: string, payload: object, headers = alice) =>
  app.inject({ method: 'POST', url: `/api/interviews/sessions/${id}/run`, payload, headers });
const submit = (id: string, payload: object, headers = alice) =>
  app.inject({ method: 'POST', url: `/api/interviews/sessions/${id}/submit`, payload, headers });
const poll = (id: string, runId: string, headers = alice) =>
  app.inject({ method: 'GET', url: `/api/interviews/sessions/${id}/runs/${runId}`, headers });

async function finished(id: string, runId: string): Promise<InterviewRunView> {
  for (let i = 0; i < 300; i++) {
    const body = (await poll(id, runId)).json<InterviewRunView>();
    if (body.status === 'DONE' || body.status === 'FAILED') return body;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('run never finished');
}

async function judged(submissionId: string) {
  for (let i = 0; i < 300; i++) {
    const s = await prisma.submission.findUniqueOrThrow({ where: { id: submissionId } });
    if (s.status === 'DONE' || s.status === 'FAILED') return s;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('submission never finished');
}

describe('POST /interviews/sessions/:id/run', () => {
  it('requires authentication, ownership and a DSA session', async () => {
    const s = await session();
    const body = { language: 'python', code: SOLUTION, stdin: '1\n1\n' };
    expect((await run(s.id, body, {} as never)).statusCode).toBe(401);
    expect((await run(s.id, body, bob)).statusCode).toBe(404);
    const github = await prisma.interviewSession.update({ where: { id: s.id }, data: { kind: 'GITHUB' } });
    expect((await run(github.id, body)).statusCode).toBe(404);
  });

  it('runs the candidate input and returns the output', async () => {
    const s = await session();
    const res = await run(s.id, { language: 'python', code: SOLUTION, stdin: '3\n1 2 3\n' });
    expect(res.statusCode).toBe(202);
    const { id: runId } = res.json<{ id: string }>();
    const view = await finished(s.id, runId);
    expect(view.result).toMatchObject({ status: 'OK', stdout: '6\n' });
  });

  it('says nothing about correctness: wrong code is still just OK, and no verdict fields exist', async () => {
    const s = await session();
    const { id: runId } = (await run(s.id, { language: 'python', code: WRONG, stdin: '3\n1 2 3\n' })).json<{ id: string }>();
    const view = await finished(s.id, runId);
    expect(view.result).toMatchObject({ status: 'OK', stdout: '0\n' });
    const raw = JSON.stringify(view);
    for (const leaked of ['verdict', 'expected', 'passed', 'WRONG_ANSWER', 'ACCEPTED', 'testsTotal'])
      expect(raw).not.toContain(leaked);
    expect(Object.keys(view).sort()).toEqual(['id', 'result', 'status']);
  });

  it('defaults to the first sample input when stdin is left out', async () => {
    const s = await session();
    const sample = tests.find((t) => t.isSample)!;
    const { id: runId } = (await run(s.id, { language: 'python', code: SOLUTION })).json<{ id: string }>();
    const view = await finished(s.id, runId);
    expect(view.result!.stdout.trim()).toBe(sample.expected.trim());
    expect((await prisma.submission.findUniqueOrThrow({ where: { id: runId } })).stdin).toBe(sample.input);
  });

  it('reports runtime and compile errors as execution status', async () => {
    const s = await session();
    const crash = (await run(s.id, { language: 'python', code: 'raise SystemExit(3)\n', stdin: '' })).json<{ id: string }>();
    expect((await finished(s.id, crash.id)).result!.status).toBe('RUNTIME_ERROR');
    const broken = (await run(s.id, { language: 'cpp', code: 'int main( {', stdin: '' })).json<{ id: string }>();
    const view = await finished(s.id, broken.id);
    expect(view.result!.status).toBe('COMPILE_ERROR');
    expect(view.result!.compileOutput).toBeTruthy();
  });

  it('saves the latest code on the session and counts the run', async () => {
    const s = await session();
    await run(s.id, { language: 'cpp', code: 'int main(){}', stdin: '' });
    expect(await prisma.interviewSession.findUniqueOrThrow({ where: { id: s.id } })).toMatchObject({
      code: 'int main(){}',
      language: 'cpp',
      runCount: 1,
    });
  });

  it('does not run on a session that is not live', async () => {
    for (const status of ['READY', 'ENDED'] as const) {
      const s = await session('alice', { status });
      const res = await run(s.id, { language: 'python', code: SOLUTION, stdin: '' });
      expect(res.statusCode).toBe(409);
      expect(res.json()).toMatchObject({ code: 'NOT_LIVE' });
    }
    expect(await prisma.submission.count()).toBe(0);
  });

  it('stops at the per-session run cap', async () => {
    const s = await session('alice', { runCount: MAX_RUNS_PER_SESSION - 1 });
    const body = { language: 'python', code: SOLUTION, stdin: '1\n1\n' };
    expect((await run(s.id, body)).statusCode).toBe(202);
    const over = await run(s.id, body);
    expect(over.statusCode).toBe(429);
    expect(over.json()).toMatchObject({ code: 'RUN_LIMIT' });
    expect(await prisma.submission.count({ where: { kind: 'INTERVIEW_RUN' } })).toBe(1);
  });

  it('rejects oversized code and input, and unknown languages', async () => {
    const s = await session();
    expect((await run(s.id, { language: 'python', code: 'x'.repeat(64 * 1024 + 1) })).statusCode).toBe(400);
    expect((await run(s.id, { language: 'python', code: SOLUTION, stdin: 'x'.repeat(16 * 1024 + 1) })).statusCode).toBe(400);
    expect((await run(s.id, { language: 'java', code: SOLUTION })).statusCode).toBe(400);
    expect((await run(s.id, { language: 'python', code: '' })).statusCode).toBe(400);
  });
});

describe('GET /interviews/sessions/:id/runs/:runId', () => {
  it("is private to the run's owner and its own kind", async () => {
    const s = await session();
    const { id: runId } = (await run(s.id, { language: 'python', code: SOLUTION, stdin: '' })).json<{ id: string }>();
    expect((await poll(s.id, runId, bob)).statusCode).toBe(404);
    expect((await poll(s.id, crypto.randomUUID())).statusCode).toBe(404);

    // A real submission of the same user is not a run, so it cannot be read through here.
    const sub = await prisma.submission.create({
      data: {
        userId: s.userId,
        problemId,
        kind: 'SUBMIT',
        language: 'python',
        code: '',
        status: 'DONE',
        verdict: 'ACCEPTED',
      },
    });
    expect((await poll(s.id, sub.id)).statusCode).toBe(404);
  });
});

describe('POST /interviews/sessions/:id/submit', () => {
  it('acknowledges and nothing more', async () => {
    const s = await session();
    const res = await submit(s.id, { language: 'python', code: SOLUTION });
    expect(res.statusCode).toBe(202);
    expect(Object.keys(res.json()).sort()).toEqual(['at', 'submitted']);
    expect(res.json()).toMatchObject({ submitted: true });

    const row = await prisma.interviewSession.findUniqueOrThrow({ where: { id: s.id } });
    expect(row.submissionId).toBeTruthy();
    expect(row.code).toBe(SOLUTION);
    const sub = await prisma.submission.findUniqueOrThrow({ where: { id: row.submissionId! } });
    expect(sub.kind).toBe('INTERVIEW_SUBMIT');
  });

  it('can be done only once', async () => {
    const s = await session();
    expect((await submit(s.id, { language: 'python', code: SOLUTION })).statusCode).toBe(202);
    const again = await submit(s.id, { language: 'python', code: WRONG });
    expect(again.statusCode).toBe(409);
    expect(again.json()).toMatchObject({ code: 'ALREADY_SUBMITTED' });
    expect(await prisma.submission.count({ where: { kind: 'INTERVIEW_SUBMIT' } })).toBe(1);
    // The first solution is the one that stays.
    expect((await prisma.interviewSession.findUniqueOrThrow({ where: { id: s.id } })).code).toBe(SOLUTION);
  });

  it('lets exactly one of several parallel submits through', async () => {
    const s = await session();
    const results = await Promise.all(
      Array.from({ length: 4 }, () => submit(s.id, { language: 'python', code: SOLUTION })),
    );
    expect(results.map((r) => r.statusCode).sort()).toEqual([202, 409, 409, 409]);
    expect(await prisma.submission.count({ where: { kind: 'INTERVIEW_SUBMIT' } })).toBe(1);
  });

  it('is refused when the session is not live, and leaves nothing behind', async () => {
    for (const status of ['READY', 'ENDED', 'DONE'] as const) {
      const s = await session('alice', { status });
      const res = await submit(s.id, { language: 'python', code: SOLUTION });
      expect(res.statusCode).toBe(409);
      expect(res.json()).toMatchObject({ code: 'NOT_LIVE' });
    }
    expect(await prisma.submission.count()).toBe(0);
  });

  it("belongs to the session's owner", async () => {
    const s = await session();
    expect((await submit(s.id, { language: 'python', code: SOLUTION }, bob)).statusCode).toBe(404);
    expect(await prisma.submission.count()).toBe(0);
  });

  it('is judged on every test, and the stored result holds no hidden input or output', async () => {
    const s = await session();
    await submit(s.id, { language: 'python', code: SOLUTION });
    const { submissionId } = await prisma.interviewSession.findUniqueOrThrow({ where: { id: s.id } });
    const done = await judged(submissionId!);
    expect(done).toMatchObject({ status: 'DONE', verdict: 'ACCEPTED', testsTotal: tests.length });
    for (const r of done.results as object[]) {
      expect(Object.keys(r).sort()).toEqual(['index', 'timeMs', 'verdict']);
    }
  });

  it('is invisible through the practice submission endpoint, whatever its verdict', async () => {
    const s = await session();
    await submit(s.id, { language: 'python', code: SOLUTION });
    const { submissionId } = await prisma.interviewSession.findUniqueOrThrow({ where: { id: s.id } });
    await judged(submissionId!);
    const res = await app.inject({ method: 'GET', url: `/api/submissions/${submissionId}`, headers: alice });
    expect(res.statusCode).toBe(404);
  });

  it('never appears in the session view the room polls', async () => {
    const s = await session();
    await submit(s.id, { language: 'python', code: SOLUTION });
    const { submissionId } = await prisma.interviewSession.findUniqueOrThrow({ where: { id: s.id } });
    await judged(submissionId!);
    const res = await app.inject({ method: 'GET', url: `/api/interviews/sessions/${s.id}`, headers: alice });
    const raw = res.body;
    for (const leaked of ['verdict', 'ACCEPTED', 'testsPassed', 'submissionId', 'WRONG_ANSWER'])
      expect(raw).not.toContain(leaked);
  });
});
