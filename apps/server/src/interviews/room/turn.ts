import type { Redis } from 'ioredis';
import {
  INTERVIEW_ERROR_MESSAGES,
  type GithubPhase,
  type InterviewPhase,
  type RoomErrorCode,
  type RoomStreamEvent,
  type ShowFileAction,
  type TurnRequest,
} from '@thegrave/shared';
import {
  Prisma,
  type InterviewSession,
  type InterviewTurn,
} from '../../generated/prisma/client.js';
import { prisma } from '../../lib/prisma.js';
import type { TierBudget } from '../budget.js';
import { recordSpend } from '../capacity.js';
import { costMicroUsd } from '../cost.js';
import { InterviewError } from '../errors.js';
import type { InterviewLogger, LlmUsage } from '../llm.js';
import type { AgendaItem } from './agenda.js';
import type { RoomFiles } from './files.js';
import type { RoomInterviewer } from './interviewer.js';
import { isPastHardStop, nextPhase, phasePlan } from './phases.js';
import { buildTurnMessages, estimateMessages, type HistoryTurn } from './prompt.js';
import { TagStreamParser, type Piece } from './protocol.js';
import { selectTurnFiles } from './retrieve.js';
import { agendaOf, getBrief, repoOf } from './session.js';

export interface RoomDeps {
  redis: Redis;
  files: RoomFiles;
  interviewer: RoomInterviewer;
  budget: TierBudget;
  log?: InterviewLogger;
  now?: () => number;
}

export interface TurnContext {
  session: InterviewSession;
  req: TurnRequest;
}

/** How long a turn may wait for limiter capacity before it answers "busy" (spec 4, budget and capacity). */
export const MAX_CAPACITY_WAIT_MS = 8000;
/** A second closing turn ends the interview even if the model forgot <end/>. */
export const MAX_WRAP_TURNS = 2;
export const MAX_TTFB_SAMPLES = 20;

export interface Metrics {
  rejectedActions: number;
  showActions: number;
  bargeIns: number;
  ttfbMs: number[];
}

export function metricsOf(raw: unknown): Metrics {
  const m = (raw ?? {}) as Partial<Metrics>;
  return {
    rejectedActions: m.rejectedActions ?? 0,
    showActions: m.showActions ?? 0,
    bargeIns: m.bargeIns ?? 0,
    ttfbMs: Array.isArray(m.ttfbMs) ? m.ttfbMs : [],
  };
}

const actionsOf = (t: Pick<InterviewTurn, 'actions'>) =>
  (t.actions ?? []) as unknown as ShowFileAction[];

export function errorEvent(err: unknown): Extract<RoomStreamEvent, { event: 'error' }> {
  if (err instanceof InterviewError) {
    const code: RoomErrorCode = err.code;
    return {
      event: 'error',
      data: {
        code,
        message:
          err.code === 'AI_BUSY' ? 'The interviewer is gathering their thoughts…' : err.message,
        retryAt: err.retryAt?.toISOString() ?? null,
      },
    };
  }
  return {
    event: 'error',
    data: { code: 'INTERNAL', message: INTERVIEW_ERROR_MESSAGES.INTERNAL, retryAt: null },
  };
}

export function replay(emit: (e: RoomStreamEvent) => void, turn: InterviewTurn, ended: boolean) {
  emit({
    event: 'turn',
    data: { position: turn.position, phase: turn.phase, agendaId: turn.agendaId },
  });
  emit({
    event: 'done',
    data: { position: turn.position, text: turn.text, actions: actionsOf(turn), ended },
  });
}

/** A barge-in: what the interviewer actually got to say is all the candidate heard. */
export async function applyBargeIn(sessionId: string, req: TurnRequest, metrics: Metrics) {
  if (!req.interrupted) return;
  const cut = await prisma.interviewTurn.findFirst({
    where: { sessionId, position: req.interrupted.position, role: 'INTERVIEWER' },
  });
  if (!cut || cut.interrupted) return;
  await prisma.interviewTurn.update({
    where: { id: cut.id },
    data: {
      text: `${cut.text.slice(0, req.interrupted.spokenChars).trimEnd()}—`,
      interrupted: true,
    },
  });
  metrics.bargeIns++;
}

/**
 * One interview turn, end to end (spec 5, turn.ts): persist the candidate's words, decide the phase, retrieve
 * files, stream the interviewer's reply while stripping and resolving its tags, then persist the reply and update
 * the session. The caller holds the session's turn lock. A reply that fails or is cut off is kept as far as it got.
 */
export async function runTurn(
  deps: RoomDeps,
  ctx: TurnContext,
  emit: (e: RoomStreamEvent) => void,
  signal: AbortSignal,
): Promise<void> {
  const { files, budget, redis, log } = deps;
  const now = deps.now ?? Date.now;
  const began = now();
  const { session, req } = ctx;
  const repo = repoOf(session);

  // Idempotency: the same clientTurnId again replays the stored reply at no LLM cost.
  const seen = await prisma.interviewTurn.findFirst({
    where: { sessionId: session.id, clientTurnId: req.clientTurnId },
  });
  let candidate: InterviewTurn | null = null;
  if (seen) {
    if (seen.role === 'INTERVIEWER') return replay(emit, seen, session.status === 'ENDED');
    const reply = await prisma.interviewTurn.findFirst({
      where: { sessionId: session.id, position: seen.position + 1, role: 'INTERVIEWER' },
    });
    if (reply) return replay(emit, reply, session.status === 'ENDED');
    candidate = seen; // its reply never got written: generate it now
  }

  // A barge-in: what the interviewer actually got to say is all the candidate heard.
  const metrics = metricsOf(session.metrics);
  if (!candidate) await applyBargeIn(session.id, req, metrics);

  const all = await prisma.interviewTurn.findMany({
    where: { sessionId: session.id },
    orderBy: { position: 'asc' },
  });
  const prior = candidate ? all.filter((t) => t.position < candidate!.position) : all;

  // --- time and phase ---
  const startedAt = session.startedAt ?? new Date(began);
  const elapsedSec = Math.max(0, (began - startedAt.getTime()) / 1000);
  const isAnswer = req.kind === 'answer';
  const agenda = agendaOf(session);
  const item: AgendaItem | undefined = agenda[session.agendaIndex];
  const candidateAnswers = prior.filter((t) => t.role === 'CANDIDATE').length + (isAnswer ? 1 : 0);
  const itemAnswers =
    prior.filter((t) => t.role === 'CANDIDATE' && t.phase === 'DEEP_DIVE').length +
    (isAnswer && session.phase === 'DEEP_DIVE' ? 1 : 0);
  const hardStop = isPastHardStop(elapsedSec, session.durationSec);
  const capped = session.inputTokens >= budget.roomSessionTokens;
  // This engine runs the GitHub interview; the DSA round gets its own adapter (spec: plan-dsa-interview.md §4.5).
  let phase: InterviewPhase = nextPhase({
    phase: session.phase as GithubPhase,
    elapsedSec,
    durationSec: session.durationSec,
    candidateAnswers,
    itemAnswers,
    itemDone: item?.state === 'done',
  });
  if (hardStop || capped) phase = 'WRAP_UP';
  const phaseChanged = phase !== session.phase;
  if (item && phase === 'DEEP_DIVE' && item.state === 'pending') item.state = 'active';
  const slot = phasePlan(session.durationSec).find((s) => s.phase === phase);
  const phaseLeftSec = Math.max(0, (slot?.endSec ?? session.durationSec) - elapsedSec);

  // --- persist the candidate's words (tagged with the phase they were spoken in) ---
  let position = (all[all.length - 1]?.position ?? -1) + 1;
  if (isAnswer && !candidate) {
    candidate = await prisma.interviewTurn.create({
      data: {
        sessionId: session.id,
        position,
        role: 'CANDIDATE',
        phase: session.phase,
        agendaId: item?.id ?? null,
        text: req.text!,
        inputMode: req.inputMode,
        clientTurnId: req.clientTurnId,
      },
    });
    position++;
  } else if (candidate) position = candidate.position + 1;

  // --- retrieval and prompt ---
  const brief = await getBrief({ redis, files, budget, log }, session);
  const pinned = new Set([...brief.matchAll(/<repository_file path="([^"]+)"/g)].map((m) => m[1]!));
  const lastReply = [...prior].reverse().find((t) => t.role === 'INTERVIEWER');
  let turnFiles = await selectTurnFiles({
    repo,
    files,
    pinned,
    openedLastTurn: lastReply ? actionsOf(lastReply) : [],
    viewing: req.viewing ?? null,
    agendaItem: phase === 'DEEP_DIVE' ? (item ?? null) : null,
    tokens: budget.roomTurnFileTokens,
  });
  const history: HistoryTurn[] = prior.map((t) => ({
    role: t.role,
    content: t.role === 'INTERVIEWER' && !t.interrupted ? (t.raw ?? t.text) : t.text,
    note: t.note,
  }));
  const build = (historyTokens: number) =>
    buildTurnMessages({
      brief,
      history,
      phase,
      phaseChanged,
      elapsedSec,
      durationSec: session.durationSec,
      phaseLeftSec,
      agendaItem: item
        ? {
            id: item.id,
            index: session.agendaIndex + 1,
            total: agenda.length,
            followUpsUsed: Math.max(0, itemAnswers - 1),
          }
        : null,
      viewing: req.viewing ?? null,
      files: turnFiles,
      candidateText: isAnswer ? req.text! : null,
      event: isAnswer ? null : req.kind === 'nudge' ? 'nudge' : 'start',
      historyTokens,
    });
  // Keep the request within roomMaxIn: shrink the history first, then drop retrieved files.
  let historyTokens = budget.roomHistoryTokens;
  let messages = build(historyTokens);
  while (estimateMessages(messages) > budget.roomMaxIn) {
    if (historyTokens > 200) historyTokens = Math.floor(historyTokens / 2);
    else if (turnFiles.length > 0) turnFiles = turnFiles.slice(0, -1);
    else break;
    messages = build(historyTokens);
  }
  const estimate = estimateMessages(messages);
  const shown = new Set([...pinned, ...turnFiles.map((f) => f.path)]);

  emit({ event: 'turn', data: { position, phase, agendaId: item?.id ?? null } });
  emit({
    event: 'phase',
    data: {
      phase,
      elapsedSec: Math.round(elapsedSec),
      remainingSec: Math.max(0, Math.round(session.durationSec - elapsedSec)),
    },
  });

  if (estimate > budget.roomMaxIn) {
    log?.warn({ sessionId: session.id, estimate, max: budget.roomMaxIn }, 'room_prompt_too_large');
    emit(errorEvent(new InterviewError('INTERNAL')));
    return;
  }

  // --- stream the reply ---
  const parser = new TagStreamParser();
  let spoken = '';
  let raw = '';
  let note: string | null = null;
  let next = false;
  let end = false;
  let rejected = 0;
  let usage: LlmUsage | null = null;
  let ttfbMs: number | null = null;
  let failure: unknown = null;
  const actions: ShowFileAction[] = [];

  const apply = async (pieces: Piece[]) => {
    for (const p of pieces) {
      if (p.kind === 'text') {
        if (!p.text) continue;
        ttfbMs ??= now() - began;
        spoken += p.text;
        emit({ event: 'delta', data: { text: p.text } });
      } else if (p.kind === 'show') {
        const r = await files.resolveShow(p.attrs, repo, shown);
        if (r.ok) {
          actions.push(r.action);
          emit({ event: 'action', data: r.action });
        } else {
          rejected++;
          log?.warn({ sessionId: session.id, reason: r.reason }, 'room_action_rejected');
        }
      } else if (p.kind === 'note') note = p.text;
      else if (p.kind === 'next') next = true;
      else if (p.kind === 'end') end = true;
      else if (p.kind === 'rejected') {
        rejected++;
        log?.warn({ sessionId: session.id, reason: p.reason }, 'room_action_rejected');
      }
    }
  };

  try {
    const stream = deps.interviewer.stream(messages, {
      signal,
      deadline: now() + MAX_CAPACITY_WAIT_MS + budget.roomTurnTimeoutMs,
      reserveTokens: estimate + budget.roomMaxOut,
    });
    for await (const chunk of stream) {
      if (chunk.type === 'usage') usage = chunk.usage;
      else {
        raw += chunk.text;
        await apply(parser.push(chunk.text));
      }
    }
    await apply(parser.end());
  } catch (err) {
    failure = err;
    await apply(parser.end()).catch(() => undefined);
  }

  const aborted = signal.aborted;
  const text = spoken.trim();
  const cost = usage ? costMicroUsd(usage) : 0;
  if (cost > 0) await recordSpend(redis, cost, now()).catch(() => undefined);
  const totals = usage
    ? {
        inputTokens: { increment: usage.inputTokens },
        outputTokens: { increment: usage.outputTokens },
        cacheReadTokens: { increment: usage.cachedInputTokens },
        costMicroUsd: { increment: cost },
      }
    : {};

  // Nothing worth keeping: leave the candidate's turn (a retry with the same id regenerates the reply).
  if (!text && actions.length === 0 && (failure || aborted)) {
    if (usage || candidate)
      await prisma.interviewSession.update({
        where: { id: session.id },
        data: {
          ...totals,
          ...(session.startedAt ? {} : { startedAt }),
          status: session.status === 'READY' ? 'LIVE' : undefined,
          inputMode: req.inputMode,
          turnCount: position,
        },
      });
    if (!aborted) emit(errorEvent(failure));
    return;
  }

  const interrupted = aborted || failure !== null;
  await prisma.interviewTurn.create({
    data: {
      sessionId: session.id,
      position,
      role: 'INTERVIEWER',
      phase,
      agendaId: item?.id ?? null,
      text,
      raw,
      note: note ?? null,
      actions: actions as unknown as Prisma.InputJsonValue,
      interrupted,
      // start and nudge have no candidate turn to carry the idempotency key
      clientTurnId: isAnswer ? null : req.clientTurnId,
      inputMode: null,
    },
  });

  if (item) {
    if (phase === 'DEEP_DIVE' && next) item.state = 'done';
    item.followUpsUsed = Math.max(0, itemAnswers - 1);
  }
  const wrapTurns = all.filter((t) => t.role === 'INTERVIEWER' && t.phase === 'WRAP_UP').length + 1;
  const ended =
    !interrupted &&
    phase === 'WRAP_UP' &&
    (end || hardStop || capped || wrapTurns >= MAX_WRAP_TURNS);
  if (ttfbMs !== null) metrics.ttfbMs = [...metrics.ttfbMs, ttfbMs].slice(-MAX_TTFB_SAMPLES);
  metrics.showActions += actions.length;
  metrics.rejectedActions += rejected;

  await prisma.interviewSession.update({
    where: { id: session.id },
    data: {
      ...totals,
      phase,
      agenda: agenda as unknown as Prisma.InputJsonValue,
      status: ended ? 'ENDED' : 'LIVE',
      endedAt: ended ? new Date(now()) : undefined,
      startedAt: session.startedAt ?? startedAt,
      inputMode: req.inputMode,
      turnCount: position + 1,
      metrics: metrics as unknown as Prisma.InputJsonValue,
    },
  });
  log?.info(
    { sessionId: session.id, position, phase, ttfbMs, shows: actions.length, rejected, ended },
    'room_turn',
  );

  if (failure && !aborted) emit(errorEvent(failure));
  else if (!aborted) emit({ event: 'done', data: { position, text, actions, ended } });
}
