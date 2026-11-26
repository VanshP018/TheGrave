import type { Redis } from 'ioredis';
import {
  INTERVIEW_ERROR_MESSAGES,
  type InterviewErrorCode,
  type InterviewPhase,
  type SessionView,
  type ShowFileAction,
} from '@thegrave/shared';
import type { InterviewSession } from '../../generated/prisma/client.js';
import { prisma } from '../../lib/prisma.js';
import type { TierBudget } from '../budget.js';
import { InterviewError } from '../errors.js';
import type { InterviewLogger } from '../llm.js';
import { dsaViewOf } from '../dsa/view.js';
import { buildAgenda, type AgendaItem } from './agenda.js';
import type { RoomFiles, RoomRepo } from './files.js';
import { ROOM_ACTIVE_ITEMS } from './phases.js';
import { buildBrief, renderFileIndex, renderPinned } from './prompt.js';

const BRIEF_TTL_SECONDS = 48 * 60 * 60;
const README_CHARS = 1500;
const PINNED_FILES = 3;

export const briefKey = (sessionId: string) => `interviews:room:brief:${sessionId}`;

export interface PrepareDeps {
  redis: Redis;
  files: RoomFiles;
  budget: TierBudget;
  log?: InterviewLogger;
}

type AnalysisProfile = { displayName?: string; summary?: string; focusAreas?: string[] };

/** The repo of a GITHUB session. DSA sessions have none, so asking for one is a bug. */
export const repoOf = (
  s: Pick<InterviewSession, 'repoOwner' | 'repoName' | 'commitSha'>,
): RoomRepo => {
  if (!s.repoOwner || !s.repoName) throw new Error('Session has no repository');
  return { repoOwner: s.repoOwner, repoName: s.repoName, commitSha: s.commitSha! };
};

export const agendaOf = (s: Pick<InterviewSession, 'agenda'>): AgendaItem[] =>
  Array.isArray(s.agenda) ? (s.agenda as unknown as AgendaItem[]) : [];

/** Build the frozen brief for a session and cache it: byte-identical on every turn, so Groq's prompt cache hits. */
export async function makeBrief(
  deps: PrepareDeps,
  session: Pick<
    InterviewSession,
    'id' | 'repoOwner' | 'repoName' | 'commitSha' | 'level' | 'agenda' | 'analysisId'
  >,
): Promise<string> {
  const { files, budget } = deps;
  const repo = repoOf(session);
  const agenda = agendaOf(session);
  const analysis = await prisma.interviewAnalysis.findUnique({
    where: { id: session.analysisId ?? '' },
    select: { profile: true },
  });
  const profile = (analysis?.profile ?? {}) as AnalysisProfile;
  const tree = await files.tree(repo);

  const first = agenda[0];
  const evidencePaths = [...new Set((first?.evidence ?? []).map((e) => e.path))];
  const pinnedFiles: { path: string; lines: string[]; start: number; end: number }[] = [];
  if (budget.roomPinnedTokens > 0)
    for (const ev of first?.evidence ?? []) {
      if (pinnedFiles.length >= PINNED_FILES || pinnedFiles.some((f) => f.path === ev.path))
        continue;
      const path = files.resolvePath(tree, ev.path);
      const file = path ? await files.read(repo, path) : null;
      if (path && file)
        pinnedFiles.push({ path, lines: file.lines, start: ev.startLine, end: ev.endLine });
    }

  const readmePath = tree
    .map((e) => e.path)
    .filter((p) => /^readme(\.(md|markdown|rst|txt))?$/i.test(p))
    .sort()[0];
  const readme = readmePath ? ((await files.read(repo, readmePath))?.text ?? null) : null;

  const brief = buildBrief({
    displayName: profile.displayName ?? `${session.repoOwner}/${session.repoName}`,
    level: session.level,
    summary: profile.summary ?? '',
    focusAreas: profile.focusAreas ?? [],
    readme: readme ? readme.slice(0, README_CHARS) : null,
    agenda,
    fileIndex: renderFileIndex(tree, budget.roomIndexTokens, evidencePaths),
    pinned: renderPinned(pinnedFiles, Math.floor(budget.roomPinnedTokens / PINNED_FILES)),
  });
  await deps.redis.set(briefKey(session.id), brief, 'EX', BRIEF_TTL_SECONDS).catch(() => undefined);
  return brief;
}

/** The cached brief, rebuilt (deterministically, from the same pinned commit) if Redis lost it. */
export async function getBrief(deps: PrepareDeps, session: InterviewSession): Promise<string> {
  const hit = await deps.redis.get(briefKey(session.id)).catch(() => null);
  return hit ?? makeBrief(deps, session);
}

const failedCode = (err: unknown): InterviewErrorCode =>
  err instanceof InterviewError ? err.code : 'INTERNAL';

/**
 * Moves a PREPARING session forward from its analysis: DONE -> READY (commit, level, agenda and brief are fixed
 * here), FAILED -> FAILED with the same error code. Called on create and from every poll, so no job is needed;
 * concurrent callers race harmlessly on the conditional update.
 */
export async function syncSession(
  deps: PrepareDeps,
  session: InterviewSession,
): Promise<InterviewSession> {
  // DSA sessions have no analysis to wait for: they are READY when created.
  if (session.status !== 'PREPARING' || !session.analysisId) return session;
  const analysis = await prisma.interviewAnalysis.findUnique({
    where: { id: session.analysisId },
    include: { questions: { orderBy: { position: 'asc' } } },
  });
  if (!analysis || analysis.status === 'QUEUED' || analysis.status === 'RUNNING') return session;

  const fail = async (code: InterviewErrorCode) => {
    await prisma.interviewSession.updateMany({
      where: { id: session.id, status: 'PREPARING' },
      data: { status: 'FAILED', errorCode: code, endedAt: new Date() },
    });
    return prisma.interviewSession.findUniqueOrThrow({ where: { id: session.id } });
  };
  if (analysis.status === 'FAILED')
    return fail((analysis.errorCode as InterviewErrorCode | null) ?? 'INTERNAL');
  if (!analysis.commitSha) return fail('INTERNAL');

  const agenda = buildAgenda(
    analysis.questions,
    Math.min(deps.budget.roomAgendaItems, ROOM_ACTIVE_ITEMS),
  );
  if (agenda.length === 0) return fail('TOO_FEW_QUESTIONS');
  const level =
    analysis.requestedLevel === 'AUTO'
      ? (analysis.apparentLevel ?? 'AUTO')
      : analysis.requestedLevel;
  const ready = { ...session, commitSha: analysis.commitSha, level, agenda: agenda as never };
  try {
    await makeBrief(deps, ready);
  } catch (err) {
    deps.log?.warn({ sessionId: session.id, err: String(err) }, 'room_prepare_failed');
    return fail(failedCode(err));
  }
  await prisma.interviewSession.updateMany({
    where: { id: session.id, status: 'PREPARING' },
    data: {
      status: 'READY',
      commitSha: analysis.commitSha,
      level,
      agenda: agenda as never,
      agendaIndex: 0,
    },
  });
  return prisma.interviewSession.findUniqueOrThrow({ where: { id: session.id } });
}

export async function toSessionView(
  session: InterviewSession,
  now = Date.now(),
): Promise<SessionView> {
  const turns = await prisma.interviewTurn.findMany({
    where: { sessionId: session.id },
    orderBy: { position: 'asc' },
  });
  return {
    id: session.id,
    kind: session.kind,
    analysisId: session.analysisId,
    owner: session.repoOwner,
    repo: session.repoName,
    commitSha: session.commitSha,
    status: session.status,
    phase: session.phase as InterviewPhase,
    durationSec: session.durationSec,
    startedAt: session.startedAt?.toISOString() ?? null,
    endedAt: session.endedAt?.toISOString() ?? null,
    serverNow: new Date(now).toISOString(),
    // A DSA agenda item is the problem itself: its title would give it away before it is presented.
    agenda:
      session.kind === 'DSA'
        ? []
        : agendaOf(session).map((a) => ({ id: a.id, topic: a.topic, state: a.state })),
    turns: turns.map((t) => ({
      position: t.position,
      role: t.role,
      phase: t.phase as InterviewPhase,
      text: t.text,
      actions: (t.actions ?? []) as unknown as ShowFileAction[],
      interrupted: t.interrupted,
      createdAt: t.createdAt.toISOString(),
    })),
    debrief: null,
    dsa: await dsaViewOf(session),
    errorCode: session.errorCode,
    voice: { whisper: false },
  };
}

export const errorMessage = (code: InterviewErrorCode) => INTERVIEW_ERROR_MESSAGES[code];
