import type { FastifyInstance, FastifyReply } from 'fastify';
import {
  codeSubmissionSchema,
  interviewRunSchema,
  type InterviewRunView,
  type InterviewSubmitResult,
} from '@thegrave/shared';
import { z } from 'zod';
import { config } from '../../config.js';
import { enqueueSubmission, submissionsQueue } from '../../judge/queue.js';
import { prisma } from '../../lib/prisma.js';
import { userRateLimitKey } from '../../plugins/authenticate.js';
import { isEditorUnlocked, MAX_RUNS_PER_SESSION } from '../../interviews/dsa/state.js';

export { MAX_RUNS_PER_SESSION };

const idParams = z.object({ id: z.uuid() });
const runParams = z.object({ id: z.uuid(), runId: z.uuid() });

const notFound = { error: 'Not Found', message: 'Not found' };
const notLive = {
  error: 'Conflict',
  code: 'NOT_LIVE',
  message: 'The interview is not in progress',
};
const editorLocked = {
  error: 'Conflict',
  code: 'EDITOR_LOCKED',
  message: 'The interviewer has not opened the editor yet',
};
const limit = (max: number) => ({
  rateLimit: { max, timeWindow: '1 minute', keyGenerator: userRateLimitKey },
});

class AlreadySubmitted extends Error {}

/**
 * The coding half of the DSA interview (plan-dsa-interview.md §4.6). Nothing here ever tells the candidate
 * whether their code is correct: a Run returns output only, and a Submit returns an acknowledgement only. The
 * hidden tests' verdict is stored and first read when the report is built.
 */
export async function dsaRoutes(app: FastifyInstance) {
  app.addHook('onRequest', app.authenticate);

  /** The caller's own DSA session, or a 404 already sent. */
  async function ownSession(id: string, userId: string, reply: FastifyReply) {
    const row = await prisma.interviewSession.findFirst({
      where: { id, userId, kind: 'DSA' },
      select: { id: true, status: true, problemId: true, submissionId: true, signals: true },
    });
    if (!row || !row.problemId) {
      void reply.code(404).send(notFound);
      return null;
    }
    return { ...row, problemId: row.problemId };
  }

  async function judgeBusy(reply: FastifyReply) {
    if ((await submissionsQueue.getWaitingCount()) < config.JUDGE_QUEUE_MAX) return false;
    void reply
      .code(503)
      .header('Retry-After', '10')
      .send({ error: 'Service Unavailable', message: 'The judge is busy, try again shortly' });
    return true;
  }

  app.post(
    '/interviews/sessions/:id/run',
    { config: limit(10) },
    async (req, reply): Promise<{ id: string } | undefined> => {
      const { id } = idParams.parse(req.params);
      const body = interviewRunSchema.parse(req.body);
      const userId = req.auth!.userId;
      const session = await ownSession(id, userId, reply);
      if (!session) return;
      if (session.status !== 'LIVE') return void reply.code(409).send(notLive);
      if (!isEditorUnlocked(session)) return void reply.code(409).send(editorLocked);
      if (await judgeBusy(reply)) return;

      // Left out means the statement's first sample; an empty string is a real (empty) input.
      let stdin = body.stdin;
      if (stdin === undefined) {
        const sample = await prisma.testCase.findFirst({
          where: { problemId: session.problemId, isSample: true },
          orderBy: { ordinal: 'asc' },
          select: { input: true },
        });
        stdin = sample?.input ?? '';
      }

      // The counter and the code are saved together, atomically: the cap holds under parallel clicks.
      const counted = await prisma.interviewSession.updateMany({
        where: { id, userId, status: 'LIVE', runCount: { lt: MAX_RUNS_PER_SESSION } },
        data: { runCount: { increment: 1 }, code: body.code, language: body.language },
      });
      if (counted.count === 0) {
        return void reply.code(429).send({
          error: 'Too Many Requests',
          code: 'RUN_LIMIT',
          message: 'You have used all your runs for this interview',
        });
      }

      const sub = await prisma.submission.create({
        data: {
          userId,
          problemId: session.problemId,
          kind: 'INTERVIEW_RUN',
          language: body.language,
          code: body.code,
          stdin,
        },
        select: { id: true },
      });
      await enqueueSubmission(sub.id);
      return reply.code(202).send({ id: sub.id });
    },
  );

  app.get(
    '/interviews/sessions/:id/runs/:runId',
    { config: limit(120) },
    async (req, reply): Promise<InterviewRunView | undefined> => {
      const { id, runId } = runParams.parse(req.params);
      const userId = req.auth!.userId;
      const session = await ownSession(id, userId, reply);
      if (!session) return;
      const sub = await prisma.submission.findFirst({
        where: { id: runId, userId, problemId: session.problemId, kind: 'INTERVIEW_RUN' },
        select: { id: true, status: true, results: true },
      });
      if (!sub) return void reply.code(404).send(notFound);
      // Only these fields are ever copied out; nothing else on the row is reachable from here.
      const r = sub.results as InterviewRunView['result'] | null;
      return {
        id: sub.id,
        status: sub.status,
        result:
          sub.status === 'DONE' && r
            ? {
                status: r.status,
                stdout: r.stdout,
                stderr: r.stderr,
                timeMs: r.timeMs,
                compileOutput: r.compileOutput,
              }
            : null,
      };
    },
  );

  app.post(
    '/interviews/sessions/:id/submit',
    { config: limit(5) },
    async (req, reply): Promise<InterviewSubmitResult | undefined> => {
      const { id } = idParams.parse(req.params);
      const body = codeSubmissionSchema.parse(req.body);
      const userId = req.auth!.userId;
      const session = await ownSession(id, userId, reply);
      if (!session) return;
      if (session.submissionId)
        return void reply.code(409).send(alreadySubmitted);
      if (session.status !== 'LIVE') return void reply.code(409).send(notLive);
      if (!isEditorUnlocked(session)) return void reply.code(409).send(editorLocked);
      if (await judgeBusy(reply)) return;

      // The submission row and the claim on the session commit together or not at all. The claim is a conditional
      // update (submissionId IS NULL), and the column is unique, so two parallel Submits cannot both succeed.
      let sub: { id: string; createdAt: Date };
      try {
        sub = await prisma.$transaction(async (tx) => {
          const created = await tx.submission.create({
            data: {
              userId,
              problemId: session.problemId,
              kind: 'INTERVIEW_SUBMIT',
              language: body.language,
              code: body.code,
            },
            select: { id: true, createdAt: true },
          });
          const claimed = await tx.interviewSession.updateMany({
            where: { id, userId, status: 'LIVE', submissionId: null },
            data: { submissionId: created.id, code: body.code, language: body.language },
          });
          if (claimed.count === 0) throw new AlreadySubmitted();
          return created;
        });
      } catch (err) {
        if (err instanceof AlreadySubmitted) {
          // Either someone else submitted first, or the session ended in between.
          const now = await prisma.interviewSession.findUnique({
            where: { id },
            select: { submissionId: true },
          });
          return void reply.code(409).send(now?.submissionId ? alreadySubmitted : notLive);
        }
        throw err;
      }

      await enqueueSubmission(sub.id);
      // An acknowledgement and nothing else: no verdict, no counts, no timings.
      return reply.code(202).send({ submitted: true, at: sub.createdAt.toISOString() });
    },
  );
}

const alreadySubmitted = {
  error: 'Conflict',
  code: 'ALREADY_SUBMITTED',
  message: 'You have already submitted your solution',
};
