import { runDsaTurn } from '../../interviews/dsa/turn.js';
import { createDsaSession } from '../../interviews/dsa/pick.js';
import { randomUUID } from 'node:crypto';
import {
  sessionCreateSchema,
  type DsaSessionCreateInput,
  type SessionCreateInput,
  turnRequestSchema,
  type InterviewLevel,
  type RepoFileView,
  type RepoTreeView,
} from '@thegrave/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { config } from '../../config.js';
import type { InterviewSession } from '../../generated/prisma/client.js';
import { resolveBudget, type TierBudget } from '../../interviews/budget.js';
import { checkCapacity, ROOM_SESSION_DAILY_TOKENS } from '../../interviews/capacity.js';
import { MAX_FILE_BYTES, shouldConsider } from '../../interviews/filter.js';
import { interviewsEnabled } from '../../interviews/enabled.js';
import { createRoomInterviewer } from '../../interviews/create-llm.js';
import { treeScore } from '../../interviews/profile.js';
import { RoomFiles } from '../../interviews/room/files.js';
import type { RoomInterviewer } from '../../interviews/room/interviewer.js';
import { normalisePath } from '../../interviews/room/files.js';
import { openSse } from '../../interviews/room/sse.js';
import {
  repoOf,
  syncSession,
  toSessionView,
  type PrepareDeps,
} from '../../interviews/room/session.js';
import { errorEvent, runTurn, type RoomDeps } from '../../interviews/room/turn.js';
import type { RepoSource } from '../../interviews/source.js';
import { GitHubRepoSource } from '../../interviews/github.js';
import { TreeCachedSource } from '../../interviews/tree-cache.js';
import { prisma } from '../../lib/prisma.js';
import { redis } from '../../lib/redis.js';
import { userRateLimitKey } from '../../plugins/authenticate.js';
import { startAnalysis } from './routes.js';

const idParams = z.object({ id: z.uuid() });
const fileQuery = z.object({ path: z.string().min(1).max(400) });
const endBody = z.object({ reason: z.enum(['user', 'time']).default('user') });
const notFound = { error: 'Not Found', message: 'Not found' };
const DAY_MS = 86_400_000;
/** Newest sessions kept per user; older ones (and their transcripts) are deleted when a new one is created. */
export const SESSION_RETENTION = 20;

const isDsaInput = (i: SessionCreateInput): i is DsaSessionCreateInput => 'kind' in i;
/** A session that never finished is treated as abandoned after this long, so it cannot block its user forever. */
const STALE_SESSION_MS = 4 * 60 * 60 * 1000;
/** Turns one session may hold (both sides). */
export const MAX_TURNS = 80;
const TURN_LOCK_SECONDS = 90;
const TREE_CAP = 5000;

const LANGUAGES: Record<string, string> = {
  ts: 'typescript',
  tsx: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  js: 'javascript',
  jsx: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  py: 'python',
  go: 'go',
  java: 'java',
  rs: 'rust',
  rb: 'ruby',
  php: 'php',
  cs: 'csharp',
  kt: 'kotlin',
  swift: 'swift',
  c: 'c',
  h: 'c',
  cpp: 'cpp',
  cc: 'cpp',
  hpp: 'cpp',
  css: 'css',
  scss: 'scss',
  html: 'html',
  json: 'json',
  yml: 'yaml',
  yaml: 'yaml',
  md: 'markdown',
  sh: 'shell',
  sql: 'sql',
  xml: 'xml',
  toml: 'ini',
};
export function languageOf(path: string): string {
  const name = path.slice(path.lastIndexOf('/') + 1);
  if (name === 'Dockerfile') return 'dockerfile';
  return LANGUAGES[name.slice(name.lastIndexOf('.') + 1).toLowerCase()] ?? 'plaintext';
}

const retryAfter = (ms: number) => Math.max(1, Math.ceil(ms / 1000));
const active = ['PREPARING', 'READY', 'LIVE'] as const;

export interface SessionRouteOptions {
  enabled?: boolean;
  budget?: TierBudget;
  /** Tests: where repository files come from. Default: public GitHub behind the cached-tree wrapper. */
  source?: RepoSource;
  /** Tests: the interviewer. Default: Groq streaming (the deterministic fake for INTERVIEW_MODEL=fake). */
  interviewer?: RoomInterviewer | null;
}

/** The live interview room (spec 4): sessions, streamed turns, and the repo tree and files for the code sidebar. */
export async function sessionRoutes(app: FastifyInstance, opts: SessionRouteOptions) {
  const budget = opts.budget ?? resolveBudget(config);
  const enabled =
    (opts.enabled ?? interviewsEnabled(config)) &&
    config.INTERVIEW_ROOM_ENABLED &&
    (opts.interviewer !== undefined ? opts.interviewer !== null : true);
  const interviewer =
    opts.interviewer !== undefined
      ? opts.interviewer
      : createRoomInterviewer(config, budget, app.log);
  const source =
    opts.source ??
    new TreeCachedSource(
      new GitHubRepoSource({ token: config.GITHUB_TOKEN, maxRepoMb: config.INTERVIEW_MAX_REPO_MB }),
      redis,
    );
  const files = new RoomFiles(source, redis);
  const prepare: PrepareDeps = { redis, files, budget, log: app.log };
  const turnDeps: RoomDeps | null = interviewer
    ? { redis, files, interviewer, budget, log: app.log }
    : null;
  const capacity = () =>
    checkCapacity({
      redis,
      budget,
      models: [budget.roomModel],
      dailyBudgetUsd: config.INTERVIEW_DAILY_BUDGET_USD,
      headroomTokens: ROOM_SESSION_DAILY_TOKENS,
    });
  // A new analysis is written by the writer, triage and critique models, not the room's.
  const analysisCapacity = () =>
    checkCapacity({
      redis,
      budget,
      models: [
        config.INTERVIEW_MODEL,
        config.INTERVIEW_TRIAGE_MODEL,
        config.INTERVIEW_CRITIQUE_MODEL,
      ],
      dailyBudgetUsd: config.INTERVIEW_DAILY_BUDGET_USD,
    });
  const unavailable = {
    error: 'Service Unavailable',
    message: 'The live interview room is not set up on this server',
  };
  app.addHook('onRequest', app.authenticate);

  /** The caller's session, brought up to date with its analysis; null if it is not theirs (404, never 403). */
  async function load(id: string, userId: string): Promise<InterviewSession | null> {
    const row = await prisma.interviewSession.findFirst({ where: { id, userId } });
    return row ? syncSession(prepare, row) : null;
  }

  /** Keeps only the user's newest SESSION_RETENTION sessions. */
  async function pruneSessions(userId: string) {
    const old = await prisma.interviewSession.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      skip: SESSION_RETENTION,
      select: { id: true },
    });
    if (old.length)
      await prisma.interviewSession.deleteMany({ where: { id: { in: old.map((o) => o.id) } } });
  }

  app.post(
    '/interviews/sessions',
    { config: { rateLimit: { max: 5, timeWindow: '1 minute', keyGenerator: userRateLimitKey } } },
    async (req, reply) => {
      const input = sessionCreateSchema.parse(req.body);
      const userId = req.auth!.userId;
      if (!enabled) return reply.code(503).send(unavailable);

      const lock = `interviews:session:post:${userId}`;
      if ((await redis.set(lock, '1', 'EX', 15, 'NX')) !== 'OK')
        return reply
          .code(409)
          .send({ error: 'Conflict', message: 'You are already starting a session' });
      try {
        const open = await prisma.interviewSession.findFirst({
          where: {
            userId,
            status: { in: [...active] },
            createdAt: { gte: new Date(Date.now() - STALE_SESSION_MS) },
          },
          select: { id: true },
        });
        if (open)
          return reply.code(409).send({
            error: 'Conflict',
            message: 'You already have a live interview open',
            activeId: open.id,
            activeKind: 'session',
          });

        const recent = await prisma.interviewSession.findMany({
          where: {
            userId,
            status: { not: 'FAILED' },
            createdAt: { gte: new Date(Date.now() - DAY_MS) },
          },
          select: { createdAt: true },
          orderBy: { createdAt: 'asc' },
        });
        if (recent.length >= budget.roomDailyLimit) {
          const freeing = recent[recent.length - budget.roomDailyLimit]!;
          const retryAfterMs = Math.max(1000, freeing.createdAt.getTime() + DAY_MS - Date.now());
          return reply
            .code(429)
            .header('Retry-After', retryAfter(retryAfterMs))
            .send({ error: 'Too Many Requests', message: 'Daily limit reached', retryAfterMs });
        }

        const cap = await capacity();
        if (!cap.available) {
          const retryAfterMs = Math.max(1000, cap.retryAt.getTime() - Date.now());
          return reply.code(503).header('Retry-After', retryAfter(retryAfterMs)).send({
            error: 'Service Unavailable',
            message: 'The AI has reached its limit for today',
            retryAfterMs,
          });
        }

        if (isDsaInput(input)) {
          // DSA: no repository to analyse, so the session is READY the moment it exists.
          const made = await createDsaSession(userId, input);
          if (!made)
            return reply.code(503).send({
              error: 'Service Unavailable',
              message: 'No interview problems are available yet',
            });
          await pruneSessions(userId);
          return reply.code(201).send({ id: made.id, analysisId: null });
        }

        let analysis: {
          id: string;
          repoOwner: string;
          repoName: string;
          requestedLevel: InterviewLevel;
        };
        if ('analysisId' in input) {
          const found = await prisma.interviewAnalysis.findFirst({
            where: { id: input.analysisId, userId },
            select: {
              id: true,
              repoOwner: true,
              repoName: true,
              requestedLevel: true,
              status: true,
            },
          });
          if (!found) return reply.code(404).send(notFound);
          if (found.status !== 'DONE')
            return reply
              .code(409)
              .send({ error: 'Conflict', message: 'That analysis has not finished yet' });
          analysis = found;
        } else {
          const started = await startAnalysis({ budget, capacity: analysisCapacity }, userId, {
            repoUrl: input.repoUrl,
            level: input.level as InterviewLevel,
          });
          if (!started.ok) {
            if (started.retryAfterSec !== undefined)
              reply.header('Retry-After', started.retryAfterSec);
            return reply.code(started.status).send(started.body);
          }
          const row = await prisma.interviewAnalysis.findUniqueOrThrow({
            where: { id: started.row.id },
            select: { id: true, repoOwner: true, repoName: true, requestedLevel: true },
          });
          analysis = row;
        }

        const created = await prisma.interviewSession.create({
          data: {
            userId,
            analysisId: analysis.id,
            repoOwner: analysis.repoOwner,
            repoName: analysis.repoName,
            level: analysis.requestedLevel,
            durationSec: input.durationMin * 60,
          },
        });
        await syncSession(prepare, created);
        await pruneSessions(userId);
        return reply.code(201).send({ id: created.id, analysisId: analysis.id });
      } finally {
        await redis.del(lock).catch(() => undefined);
      }
    },
  );

  app.get('/interviews/sessions/:id', async (req, reply) => {
    const { id } = idParams.parse(req.params);
    const row = await load(id, req.auth!.userId);
    if (!row) return reply.code(404).send(notFound);
    return toSessionView(row);
  });

  app.post(
    '/interviews/sessions/:id/end',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute', keyGenerator: userRateLimitKey } } },
    async (req, reply) => {
      const { id } = idParams.parse(req.params);
      endBody.parse(req.body ?? {});
      const row = await prisma.interviewSession.findFirst({
        where: { id, userId: req.auth!.userId },
      });
      if (!row) return reply.code(404).send(notFound);
      // Phase 3 hands ENDED sessions to the debrief queue; for now ending just closes the room.
      await prisma.interviewSession.updateMany({
        where: { id, status: { in: [...active] } },
        data: { status: 'ENDED', endedAt: new Date() },
      });
      return reply.code(202).send();
    },
  );

  app.get(
    '/interviews/sessions/:id/tree',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute', keyGenerator: userRateLimitKey } } },
    async (req, reply): Promise<RepoTreeView | undefined> => {
      const { id } = idParams.parse(req.params);
      const row = await load(id, req.auth!.userId);
      if (!row || row.kind !== 'GITHUB') return void reply.code(404).send(notFound);
      if (!row.commitSha)
        return void reply
          .code(409)
          .send({ error: 'Conflict', message: 'The session is not ready' });
      const all = await files.tree(repoOf(row));
      const picked =
        all.length > TREE_CAP
          ? [...all]
              .sort((a, b) => treeScore(b.path, b.size ?? 0) - treeScore(a.path, a.size ?? 0))
              .slice(0, TREE_CAP)
          : all;
      return {
        entries: picked
          .map((e) => ({ path: e.path, size: e.size ?? 0 }))
          .sort((a, b) => a.path.localeCompare(b.path)),
        truncated: all.length > TREE_CAP,
      };
    },
  );

  app.get(
    '/interviews/sessions/:id/file',
    { config: { rateLimit: { max: 120, timeWindow: '1 minute', keyGenerator: userRateLimitKey } } },
    async (req, reply): Promise<RepoFileView | undefined> => {
      const { id } = idParams.parse(req.params);
      const { path: asked } = fileQuery.parse(req.query);
      const row = await load(id, req.auth!.userId);
      if (!row || row.kind !== 'GITHUB') return void reply.code(404).send(notFound);
      if (!row.commitSha)
        return void reply
          .code(409)
          .send({ error: 'Conflict', message: 'The session is not ready' });
      const repo = repoOf(row);
      // Only a path of the pinned commit's tree, exactly as listed: no fuzzy matching for the user's own request.
      const path = normalisePath(asked);
      const entry = (await files.rawTree(repo)).entries.find(
        (e) => e.type === 'blob' && e.path === path,
      );
      if (!entry) return void reply.code(404).send(notFound);
      if (entry.size !== undefined && entry.size > MAX_FILE_BYTES)
        return void reply
          .code(413)
          .send({ error: 'Payload Too Large', message: 'File too large to show' });
      if (!shouldConsider(entry)) return void reply.code(404).send(notFound);
      const file = await files.read(repo, path);
      if (!file)
        return void reply
          .code(415)
          .send({ error: 'Unsupported Media Type', message: 'This file cannot be shown' });
      return {
        path,
        text: file.text,
        totalLines: file.lines.length,
        language: languageOf(path),
        redactions: file.redactions,
      };
    },
  );

  app.post(
    '/interviews/sessions/:id/turns',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute', keyGenerator: userRateLimitKey } } },
    async (req, reply) => {
      const { id } = idParams.parse(req.params);
      const body = turnRequestSchema.parse(req.body);
      if (!turnDeps) return reply.code(503).send(unavailable);
      const row = await load(id, req.auth!.userId);
      if (!row) return reply.code(404).send(notFound);

      if (row.status === 'PREPARING')
        return reply.code(409).send({
          error: 'Conflict',
          code: 'NOT_READY',
          message: 'The interview is still being prepared',
        });
      if (row.status !== 'READY' && row.status !== 'LIVE')
        return reply
          .code(410)
          .send({ error: 'Gone', code: 'SESSION_OVER', message: 'This interview is over' });

      // A replayed turn is free: it never counts against the limits below.
      const replayed = await prisma.interviewTurn.findFirst({
        where: { sessionId: id, clientTurnId: body.clientTurnId },
        select: { id: true },
      });
      if (!replayed) {
        if (row.turnCount >= MAX_TURNS)
          return reply.code(429).send({
            error: 'Too Many Requests',
            code: 'TURN_LIMIT',
            message: 'This interview has reached its turn limit',
          });
        if (body.kind === 'start' && row.turnCount > 0)
          return reply.code(409).send({
            error: 'Conflict',
            code: 'ALREADY_STARTED',
            message: 'The interview already started',
          });
        if (body.kind !== 'start' && row.turnCount === 0)
          return reply.code(409).send({
            error: 'Conflict',
            code: 'NOT_STARTED',
            message: 'The interview has not started',
          });
        const cap = await capacity();
        if (!cap.available) {
          const retryAfterMs = Math.max(1000, cap.retryAt.getTime() - Date.now());
          return reply.code(503).header('Retry-After', retryAfter(retryAfterMs)).send({
            error: 'Service Unavailable',
            message: 'The AI has reached its limit for today',
            retryAfterMs,
          });
        }
      }

      // One turn at a time per session. The token makes sure a slow turn never frees a newer one's lock.
      const lockKey = `interviews:room:turn:${id}`;
      const token = randomUUID();
      if ((await redis.set(lockKey, token, 'EX', TURN_LOCK_SECONDS, 'NX')) !== 'OK')
        return reply.code(409).send({
          error: 'Conflict',
          code: 'SESSION_BUSY',
          message: 'The interviewer is still answering',
        });

      const sse = openSse(reply);
      try {
        await (row.kind === 'DSA' ? runDsaTurn : runTurn)(
          turnDeps,
          { session: row, req: body },
          (e) => sse.send(e),
          sse.closed,
        );
      } catch (err) {
        req.log.error(err, 'room turn failed');
        sse.send(errorEvent(err));
      } finally {
        sse.close();
        if ((await redis.get(lockKey).catch(() => null)) === token)
          await redis.del(lockKey).catch(() => undefined);
      }
    },
  );
}
