import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  codeSubmissionSchema,
  type ProblemDetail,
  type ProblemListItem,
  type SubmissionKind,
  type SubmissionView,
  type TestResultView,
} from '@thegrave/shared';
import { z } from 'zod';
import { config } from '../../config.js';
import { enqueueSubmission, submissionsQueue } from '../../judge/queue.js';
import { prisma } from '../../lib/prisma.js';
import { userRateLimitKey } from '../../plugins/authenticate.js';
import { markSeen, toProblemDetail } from './detail.js';

const slugParams = z.object({ slug: z.string().max(100) });
const idParams = z.object({ id: z.uuid() });

const notFound = { error: 'Not Found', message: 'Not found' };

export async function problemRoutes(app: FastifyInstance) {
  // Problems are only visible to signed-in users, and viewing one marks it seen (decision.md D-029, D-042).
  app.addHook('onRequest', app.authenticate);

  app.get('/problems', async (req): Promise<ProblemListItem[]> => {
    const userId = req.auth!.userId;
    const done = { kind: 'SUBMIT', status: 'DONE' } as const;
    const [problems, totals, accepted, mine, seen] = await Promise.all([
      prisma.problem.findMany({
        select: { id: true, slug: true, title: true, difficulty: true, tags: true },
        orderBy: [{ difficulty: 'asc' }, { title: 'asc' }],
      }),
      prisma.submission.groupBy({
        by: ['problemId'],
        where: { ...done, user: { isBot: false } },
        _count: { _all: true },
      }),
      prisma.submission.groupBy({
        by: ['problemId'],
        where: { ...done, verdict: 'ACCEPTED', user: { isBot: false } },
        _count: { _all: true },
      }),
      prisma.submission.groupBy({
        by: ['problemId', 'verdict'],
        where: { userId, kind: 'SUBMIT' },
        _count: { _all: true },
      }),
      prisma.seenProblem.findMany({ where: { userId }, select: { problemId: true } }),
    ]);
    const count = (rows: { problemId: string; _count: { _all: number } }[]) =>
      new Map(rows.map((r) => [r.problemId, r._count._all]));
    const total = count(totals);
    const ok = count(accepted);
    const seenIds = new Set(seen.map((s) => s.problemId));
    return problems.map(({ id, ...p }) => {
      const n = total.get(id) ?? 0;
      return {
        ...p,
        acceptance: n ? (ok.get(id) ?? 0) / n : null,
        solved: mine.some((m) => m.problemId === id && m.verdict === 'ACCEPTED'),
        attempted: mine.some((m) => m.problemId === id),
        seen: seenIds.has(id),
      };
    });
  });

  app.get('/problems/:slug', async (req, reply) => {
    const { slug } = slugParams.parse(req.params);
    const p = await prisma.problem.findUnique({
      where: { slug },
      include: { testCases: { where: { isSample: true }, orderBy: { ordinal: 'asc' } } },
    });
    if (!p) return reply.code(404).send(notFound);
    await markSeen([req.auth!.userId], p.id);
    const body: ProblemDetail = toProblemDetail(p);
    return body;
  });

  const judgeLimit = {
    rateLimit: { max: 10, timeWindow: '1 minute', keyGenerator: userRateLimitKey },
  };

  const enqueue = (kind: SubmissionKind) => async (req: FastifyRequest, reply: FastifyReply) => {
    const { slug } = slugParams.parse(req.params);
    const { language, code } = codeSubmissionSchema.parse(req.body);
    const problem = await prisma.problem.findUnique({ where: { slug }, select: { id: true } });
    if (!problem) return reply.code(404).send(notFound);

    // Backpressure: fail fast instead of letting latency grow without bound.
    if ((await submissionsQueue.getWaitingCount()) >= config.JUDGE_QUEUE_MAX) {
      return reply
        .code(503)
        .header('Retry-After', '10')
        .send({ error: 'Service Unavailable', message: 'The judge is busy, try again shortly' });
    }

    const sub = await prisma.submission.create({
      data: { userId: req.auth!.userId, problemId: problem.id, kind, language, code },
    });
    await markSeen([req.auth!.userId], problem.id);
    await enqueueSubmission(sub.id);
    return reply.code(202).send({ id: sub.id, status: sub.status });
  };

  app.post('/problems/:slug/run', { config: judgeLimit }, enqueue('RUN'));
  app.post('/problems/:slug/submit', { config: judgeLimit }, enqueue('SUBMIT'));

  app.get('/submissions/:id', async (req, reply) => {
    const { id } = idParams.parse(req.params);
    const s = await prisma.submission.findUnique({
      where: { id },
      include: { problem: { select: { slug: true } } },
    });
    // 404 (not 403) for other users' submissions, so ids can't be probed.
    // Interview attempts are served only by the interview routes: their verdicts stay hidden until the report.
    if (!s || s.userId !== req.auth!.userId || s.kind.startsWith('INTERVIEW_'))
      return reply.code(404).send(notFound);
    const body: SubmissionView = {
      id: s.id,
      problemSlug: s.problem.slug,
      kind: s.kind,
      language: s.language,
      status: s.status,
      verdict: s.verdict,
      testsPassed: s.testsPassed,
      testsTotal: s.testsTotal,
      maxTimeMs: s.maxTimeMs,
      compileOutput: s.compileOutput,
      tests: (s.results as TestResultView[] | null) ?? [],
      createdAt: s.createdAt.toISOString(),
    };
    return body;
  });
}
