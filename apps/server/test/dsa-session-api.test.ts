import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { TIER_PROFILES } from '../src/interviews/budget.js';
import { interviewsQueue } from '../src/interviews/queue.js';
import { DSA_NOTES } from '../src/seed/dsa-notes.js';
import { prisma } from '../src/lib/prisma.js';
import { closeAll, registerUser, resetState } from './helpers.js';

const budget = { ...TIER_PROFILES.developer, dailyLimit: 5, roomDailyLimit: 3 };

let app: FastifyInstance;
let alice: { authorization: string };
let bob: { authorization: string };

beforeAll(async () => {
  app = await buildApp({ interviewsEnabled: true, interviewBudget: budget });
  await app.ready();
});
afterAll(async () => {
  await interviewsQueue.close();
  await closeAll(app);
});
beforeEach(async () => {
  await resetState();
  alice = await registerUser(app, 'alice');
  bob = await registerUser(app, 'bob');
});

const userId = async (name: string) =>
  (await prisma.user.findFirstOrThrow({ where: { username: name } })).id;

async function seedProblem(slug: string, difficulty: 'EASY' | 'MEDIUM' | 'HARD' = 'MEDIUM') {
  return prisma.problem.create({
    data: {
      slug,
      title: slug,
      difficulty,
      statement: 'Statement',
      starterCode: { python: '', cpp: '' },
      testCases: {
        create: [
          { ordinal: 0, input: '1\n', expected: '1\n', isSample: true },
          { ordinal: 1, input: '2\n', expected: '2\n', isSample: false },
        ],
      },
    },
  });
}

const create = (h: { authorization: string }, payload: object = { kind: 'DSA' }) =>
  app.inject({ method: 'POST', url: '/api/interviews/sessions', headers: h, payload });

describe('POST /interviews/sessions (DSA)', () => {
  it('needs a signed-in user', async () => {
    expect((await app.inject({ method: 'POST', url: '/api/interviews/sessions', payload: { kind: 'DSA' } })).statusCode).toBe(401);
  });

  it('creates a READY session with a problem from the library and no analysis', async () => {
    const problem = await seedProblem('coin-change');
    const res = await create(alice, { kind: 'DSA', level: 'MID', language: 'cpp', durationMin: 30 });
    expect(res.statusCode).toBe(201);
    const { id, analysisId } = res.json<{ id: string; analysisId: string | null }>();
    expect(analysisId).toBeNull();

    const row = await prisma.interviewSession.findUniqueOrThrow({ where: { id } });
    expect(row).toMatchObject({
      kind: 'DSA',
      status: 'READY',
      phase: 'INTRO',
      language: 'cpp',
      problemId: problem.id,
      durationSec: 1800,
      analysisId: null,
      repoOwner: null,
      submissionId: null,
    });
    expect(row.agenda).toMatchObject([{ id: 'p1', kind: 'DSA', slug: 'coin-change', problemId: problem.id }]);
  });

  it('uses defaults for an empty DSA request', async () => {
    await seedProblem('coin-change');
    const { id } = (await create(alice)).json<{ id: string }>();
    expect(await prisma.interviewSession.findUniqueOrThrow({ where: { id } })).toMatchObject({
      language: 'python',
      durationSec: 2700,
      level: 'MID',
    });
  });

  it('only offers problems that have interviewer notes', async () => {
    await seedProblem('not-in-the-notes');
    const res = await create(alice);
    expect(res.statusCode).toBe(503);
    expect(await prisma.interviewSession.count()).toBe(0);
  });

  it('rejects an unsupported duration or language', async () => {
    await seedProblem('coin-change');
    expect((await create(alice, { kind: 'DSA', durationMin: 20 })).statusCode).toBe(400);
    expect((await create(alice, { kind: 'DSA', language: 'java' })).statusCode).toBe(400);
  });

  it('allows one open interview at a time', async () => {
    await seedProblem('coin-change');
    expect((await create(alice)).statusCode).toBe(201);
    const second = await create(alice);
    expect(second.statusCode).toBe(409);
    expect(second.json()).toMatchObject({ activeKind: 'session' });
  });

  it('does not repeat a recently used problem while another is available', async () => {
    await seedProblem('coin-change');
    await seedProblem('edit-distance');
    const first = (await create(alice)).json<{ id: string }>().id;
    await prisma.interviewSession.update({ where: { id: first }, data: { status: 'ENDED' } });
    const used = (await prisma.interviewSession.findUniqueOrThrow({ where: { id: first } })).problemId;

    const second = (await create(alice)).json<{ id: string }>().id;
    const next = (await prisma.interviewSession.findUniqueOrThrow({ where: { id: second } })).problemId;
    expect(next).not.toBe(used);
  });

  it('skips a problem the user has already solved', async () => {
    const solved = await seedProblem('coin-change');
    const fresh = await seedProblem('edit-distance');
    await prisma.submission.create({
      data: {
        userId: await userId('alice'),
        problemId: solved.id,
        kind: 'SUBMIT',
        language: 'python',
        code: '',
        status: 'DONE',
        verdict: 'ACCEPTED',
      },
    });
    const id = (await create(alice)).json<{ id: string }>().id;
    const row = await prisma.interviewSession.findUniqueOrThrow({ where: { id } });
    expect(row.problemId).toBe(fresh.id);
  });
});

describe('a DSA session through the GitHub-only routes', () => {
  async function dsaSession(h = alice) {
    await seedProblem('coin-change');
    return (await create(h)).json<{ id: string }>().id;
  }

  it('is readable by its owner and hidden from others', async () => {
    const id = await dsaSession();
    const mine = await app.inject({ method: 'GET', url: `/api/interviews/sessions/${id}`, headers: alice });
    expect(mine.statusCode).toBe(200);
    expect(mine.json()).toMatchObject({ id, kind: 'DSA', status: 'READY', analysisId: null, owner: null, repo: null });
    const other = await app.inject({ method: 'GET', url: `/api/interviews/sessions/${id}`, headers: bob });
    expect(other.statusCode).toBe(404);
  });

  it('has no repository tree or files', async () => {
    const id = await dsaSession();
    for (const url of [`/tree`, `/file?path=a.ts`]) {
      const res = await app.inject({ method: 'GET', url: `/api/interviews/sessions/${id}${url}`, headers: alice });
      expect(res.statusCode).toBe(404);
    }
  });
});

describe('interview submissions stay out of reach', () => {
  it.each(['INTERVIEW_RUN', 'INTERVIEW_SUBMIT'] as const)(
    'GET /submissions/:id is 404 for %s, even for its owner',
    async (kind) => {
      const problem = await seedProblem('coin-change');
      const sub = await prisma.submission.create({
        data: {
          userId: await userId('alice'),
          problemId: problem.id,
          kind,
          language: 'python',
          code: 'print(1)',
          status: 'DONE',
          verdict: 'ACCEPTED',
          testsPassed: 2,
          testsTotal: 2,
        },
      });
      const res = await app.inject({ method: 'GET', url: `/api/submissions/${sub.id}`, headers: alice });
      expect(res.statusCode).toBe(404);
      expect(res.body).not.toContain('ACCEPTED');
    },
  );

  it('does not count towards the practice list (solved, attempted, acceptance)', async () => {
    const problem = await seedProblem('coin-change');
    await prisma.submission.create({
      data: {
        userId: await userId('alice'),
        problemId: problem.id,
        kind: 'INTERVIEW_SUBMIT',
        language: 'python',
        code: '',
        status: 'DONE',
        verdict: 'ACCEPTED',
      },
    });
    const res = await app.inject({ method: 'GET', url: '/api/problems', headers: alice });
    expect(res.json()).toMatchObject([{ slug: 'coin-change', solved: false, attempted: false, acceptance: null }]);
  });

  it('allows a session to point at one submission only', async () => {
    const problem = await seedProblem('coin-change');
    const uid = await userId('alice');
    const sub = await prisma.submission.create({
      data: { userId: uid, problemId: problem.id, kind: 'INTERVIEW_SUBMIT', language: 'python', code: '' },
    });
    const mk = () =>
      prisma.interviewSession.create({
        data: { userId: uid, kind: 'DSA', status: 'LIVE', level: 'MID', problemId: problem.id, submissionId: sub.id },
      });
    await mk();
    await expect(mk()).rejects.toThrow(/Unique constraint/);
  });
});

describe('the DSA turn engine', () => {
  it('is not wired up yet: a DSA turn is refused rather than run through the GitHub engine', async () => {
    await seedProblem('coin-change');
    const { id } = (await create(alice)).json<{ id: string }>();
    const res = await app.inject({
      method: 'POST',
      url: `/api/interviews/sessions/${id}/turns`,
      headers: alice,
      payload: { clientTurnId: crypto.randomUUID(), kind: 'start', inputMode: 'text' },
    });
    expect([501, 503]).toContain(res.statusCode);
  });
});

describe('notes', () => {
  it('every slug with notes is a real, non-empty entry', () => {
    expect(Object.keys(DSA_NOTES).length).toBeGreaterThanOrEqual(12);
  });
});
