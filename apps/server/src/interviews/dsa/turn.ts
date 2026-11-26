import {
  DSA_PHASES,
  type DsaAction,
  type DsaPhase,
  type RoomStreamEvent,
} from '@thegrave/shared';
import { Prisma } from '../../generated/prisma/client.js';
import { prisma } from '../../lib/prisma.js';
import { DSA_NOTES } from '../../seed/dsa-notes.js';
import { recordSpend } from '../capacity.js';
import { costMicroUsd } from '../cost.js';
import { InterviewError } from '../errors.js';
import type { LlmUsage } from '../llm.js';
import { isPastHardStop } from '../room/phases.js';
import type { HistoryTurn } from '../room/prompt.js';
import { estimateMessages } from '../room/prompt.js';
import { TagStreamParser, DSA_TAGS, type Piece } from '../room/protocol.js';
import {
  applyBargeIn,
  errorEvent,
  MAX_CAPACITY_WAIT_MS,
  MAX_TTFB_SAMPLES,
  MAX_WRAP_TURNS,
  metricsOf,
  replay,
  type RoomDeps,
  type TurnContext,
} from '../room/turn.js';
import { SentenceGuard } from './guard.js';
import { dsaPhasePlan, nextDsaPhase } from './phases.js';
import {
  buildDsaBrief,
  buildDsaTurnMessages,
  type RunLine,
} from './prompt.js';
import { signalsOf, type DsaSignals } from './state.js';

const MAX_LINES_PER_TURN = 2;
const MAX_RUN_LINES = 3;
const MAX_HIGHLIGHTS = 20;
const phaseIndex = (p: DsaPhase) => DSA_PHASES.indexOf(p);

interface RunResultRow {
  status?: string;
  stdout?: string;
  stderr?: string;
}

/** The last few Runs of this interview, newest last. Execution status only; never a verdict. */
async function recentRuns(userId: string, problemId: string, since: Date): Promise<RunLine[]> {
  const rows = await prisma.submission.findMany({
    where: { userId, problemId, kind: 'INTERVIEW_RUN', status: 'DONE', createdAt: { gte: since } },
    orderBy: { createdAt: 'desc' },
    take: MAX_RUN_LINES,
    select: { stdin: true, results: true },
  });
  return rows.reverse().map((r) => {
    const res = (r.results ?? {}) as RunResultRow;
    return {
      stdin: r.stdin ?? '',
      status: res.status ?? 'OK',
      stdout: res.stdout ?? '',
      stderr: res.stderr ?? '',
    };
  });
}

/**
 * One turn of the DSA interview (plan-dsa-interview.md §4.5), the sibling of the GitHub room's runTurn: persist the
 * candidate's words and their code, decide the phase, stream the interviewer's reply while stripping and applying
 * its tags (present the problem, open the editor, point at a line), then persist the reply and update the session.
 * The caller holds the session's turn lock.
 */
export async function runDsaTurn(
  deps: RoomDeps,
  ctx: TurnContext,
  emit: (e: RoomStreamEvent) => void,
  signal: AbortSignal,
): Promise<void> {
  const { budget, redis, log } = deps;
  const now = deps.now ?? Date.now;
  const began = now();
  const { session, req } = ctx;
  if (!session.problemId) throw new InterviewError('INTERNAL');

  // Idempotency: the same clientTurnId again replays the stored reply at no LLM cost.
  const seen = await prisma.interviewTurn.findFirst({
    where: { sessionId: session.id, clientTurnId: req.clientTurnId },
  });
  let candidate = null as Awaited<ReturnType<typeof prisma.interviewTurn.create>> | null;
  if (seen) {
    if (seen.role === 'INTERVIEWER') return replay(emit, seen, session.status === 'ENDED');
    const reply = await prisma.interviewTurn.findFirst({
      where: { sessionId: session.id, position: seen.position + 1, role: 'INTERVIEWER' },
    });
    if (reply) return replay(emit, reply, session.status === 'ENDED');
    candidate = seen;
  }

  const metrics = metricsOf(session.metrics);
  if (!candidate) await applyBargeIn(session.id, req, metrics);

  const problem = await prisma.problem.findUniqueOrThrow({ where: { id: session.problemId } });
  const notes = DSA_NOTES[problem.slug];
  if (!notes) throw new InterviewError('INTERNAL');

  const all = await prisma.interviewTurn.findMany({
    where: { sessionId: session.id },
    orderBy: { position: 'asc' },
  });
  const prior = candidate ? all.filter((t) => t.position < candidate!.position) : all;
  const signals: DsaSignals = signalsOf(session);
  const language = session.language ?? 'python';
  // The editor as the candidate sees it right now beats the last saved copy.
  const code = req.code ?? session.code;

  // --- time and phase ---
  const startedAt = session.startedAt ?? new Date(began);
  const elapsedSec = Math.max(0, (began - startedAt.getTime()) / 1000);
  const isAnswer = req.kind === 'answer';
  const phaseAnswers =
    prior.filter((t) => t.role === 'CANDIDATE' && t.phase === session.phase).length +
    (isAnswer ? 1 : 0);
  const hardStop = isPastHardStop(elapsedSec, session.durationSec);
  const capped = session.inputTokens >= budget.roomSessionTokens;
  let phase = nextDsaPhase({
    phase: session.phase as DsaPhase,
    elapsedSec,
    durationSec: session.durationSec,
    phaseAnswers,
    advance: signals.next === true,
    submitted: !!session.submissionId,
  });
  if (hardStop || capped) phase = 'WRAP_UP';
  const phaseChanged = phase !== session.phase;
  signals.next = false;

  const actions: DsaAction[] = [];
  const act = (a: DsaAction) => {
    actions.push(a);
    emit({ event: 'dsa', data: a });
  };
  // Safety nets so a forgetful model cannot strand the candidate: the statement is on screen once the approach
  // is being discussed, and the editor is open once it is time to code.
  if (!signals.problemShownAt && phaseIndex(phase) >= phaseIndex('APPROACH')) {
    signals.problemShownAt = new Date(now()).toISOString();
    act({ type: 'show_problem' });
  }
  if (!signals.editorUnlockedAt && phaseIndex(phase) >= phaseIndex('CODING')) {
    signals.editorUnlockedAt = new Date(now()).toISOString();
    act({ type: 'unlock_editor' });
  }
  const slot = dsaPhasePlan(session.durationSec).find((s) => s.phase === phase);
  const phaseLeftSec = Math.max(0, (slot?.endSec ?? session.durationSec) - elapsedSec);

  // --- persist the candidate's words, with the code they were looking at ---
  let position = (all[all.length - 1]?.position ?? -1) + 1;
  if (isAnswer && !candidate) {
    candidate = await prisma.interviewTurn.create({
      data: {
        sessionId: session.id,
        position,
        role: 'CANDIDATE',
        phase: session.phase,
        agendaId: 'p1',
        text: req.text!,
        inputMode: req.inputMode,
        clientTurnId: req.clientTurnId,
        codeSnapshot: code ?? null,
      },
    });
    position++;
  } else if (candidate) position = candidate.position + 1;

  // --- prompt ---
  const brief = buildDsaBrief({
    statement: problem.statement,
    title: problem.title,
    difficulty: problem.difficulty,
    notes,
    level: session.level,
    language,
    durationMin: Math.round(session.durationSec / 60),
  });
  const history: HistoryTurn[] = prior.map((t) => ({
    role: t.role,
    content: t.role === 'INTERVIEWER' && !t.interrupted ? (t.raw ?? t.text) : t.text,
    note: t.note,
  }));
  const runs = await recentRuns(session.userId, session.problemId, session.createdAt);
  const build = (historyTokens: number) =>
    buildDsaTurnMessages({
      brief,
      history,
      phase,
      phaseChanged,
      elapsedSec,
      durationSec: session.durationSec,
      phaseLeftSec,
      hintsGiven: signals.hints?.length ?? 0,
      submitted: !!session.submissionId,
      editorOpen: !!signals.editorUnlockedAt,
      runCount: session.runCount,
      code,
      language,
      runs,
      candidateText: isAnswer ? req.text! : null,
      event: isAnswer ? null : req.kind === 'nudge' ? 'nudge' : 'start',
      historyTokens,
    });
  let historyTokens = budget.roomHistoryTokens;
  let messages = build(historyTokens);
  while (estimateMessages(messages) > budget.roomMaxIn && historyTokens > 200) {
    historyTokens = Math.floor(historyTokens / 2);
    messages = build(historyTokens);
  }
  const estimate = estimateMessages(messages);

  emit({ event: 'turn', data: { position, phase, agendaId: 'p1' } });
  emit({
    event: 'phase',
    data: {
      phase,
      elapsedSec: Math.round(elapsedSec),
      remainingSec: Math.max(0, Math.round(session.durationSec - elapsedSec)),
    },
  });
  if (estimate > budget.roomMaxIn) {
    log?.warn({ sessionId: session.id, estimate, max: budget.roomMaxIn }, 'dsa_prompt_too_large');
    emit(errorEvent(new InterviewError('INTERNAL')));
    return;
  }

  // --- stream the reply ---
  const parser = new TagStreamParser(MAX_LINES_PER_TURN, DSA_TAGS);
  const guard = new SentenceGuard();
  const lineCount = code ? code.split('\n').length : 0;
  let spoken = '';
  let raw = '';
  let note: string | null = null;
  let next = false;
  let end = false;
  let rejected = 0;
  let lines = 0;
  let usage: LlmUsage | null = null;
  let ttfbMs: number | null = null;
  let failure: unknown = null;

  const speak = (text: string) => {
    if (!text) return;
    ttfbMs ??= now() - began;
    spoken += text;
    emit({ event: 'delta', data: { text } });
  };
  const apply = (pieces: Piece[]) => {
    for (const p of pieces) {
      if (p.kind === 'text') speak(guard.push(p.text));
      else if (p.kind === 'note') note = p.text;
      else if (p.kind === 'next') next = true;
      else if (p.kind === 'end') end = true;
      else if (p.kind === 'problem') {
        if (signals.problemShownAt) continue;
        signals.problemShownAt = new Date(now()).toISOString();
        act({ type: 'show_problem' });
      } else if (p.kind === 'code') {
        // Opening the editor before the approach is agreed is the model getting ahead of itself.
        if (signals.editorUnlockedAt || phaseIndex(phase) < phaseIndex('APPROACH')) {
          if (!signals.editorUnlockedAt) rejected++;
          continue;
        }
        signals.editorUnlockedAt = new Date(now()).toISOString();
        act({ type: 'unlock_editor' });
      } else if (p.kind === 'hint') {
        // Hints climb one rung at a time: a level-3 hint with none before it is a skipped ladder.
        const given = signals.hints ?? [];
        if (p.level === given.length + 1) signals.hints = [...given, p.level];
        else rejected++;
      } else if (p.kind === 'line') {
        if (lines >= MAX_LINES_PER_TURN || p.line > lineCount) {
          rejected++;
          continue;
        }
        lines++;
        const hl = { line: p.line, reason: p.reason };
        signals.highlights = [...(signals.highlights ?? []), hl].slice(-MAX_HIGHLIGHTS);
        act({ type: 'highlight_line', ...hl });
      } else if (p.kind === 'rejected') {
        rejected++;
        log?.warn({ sessionId: session.id, reason: p.reason }, 'dsa_action_rejected');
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
        apply(parser.push(chunk.text));
      }
    }
    apply(parser.end());
  } catch (err) {
    failure = err;
    apply(parser.end());
  }
  speak(guard.flush());
  rejected += guard.dropped;

  const aborted = signal.aborted;
  const text = spoken.trim();
  const cost = usage ? costMicroUsd(usage) : 0;
  if (cost > 0) await recordSpend(redis, cost, now()).catch(() => undefined);
  const totals = usage
    ? {
        inputTokens: { increment: (usage as LlmUsage).inputTokens },
        outputTokens: { increment: (usage as LlmUsage).outputTokens },
        cacheReadTokens: { increment: (usage as LlmUsage).cachedInputTokens },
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
          code: code ?? undefined,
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
      agendaId: 'p1',
      text,
      raw,
      note: note ?? null,
      actions: actions as unknown as Prisma.InputJsonValue,
      interrupted,
      clientTurnId: isAnswer ? null : req.clientTurnId,
      inputMode: null,
    },
  });

  signals.next = next && !interrupted;
  const wrapTurns = all.filter((t) => t.role === 'INTERVIEWER' && t.phase === 'WRAP_UP').length + 1;
  const ended =
    !interrupted &&
    phase === 'WRAP_UP' &&
    (end || hardStop || capped || wrapTurns >= MAX_WRAP_TURNS);
  if (ttfbMs !== null) metrics.ttfbMs = [...metrics.ttfbMs, ttfbMs].slice(-MAX_TTFB_SAMPLES);
  metrics.rejectedActions += rejected;

  await prisma.interviewSession.update({
    where: { id: session.id },
    data: {
      ...totals,
      phase,
      signals: signals as unknown as Prisma.InputJsonValue,
      code: code ?? undefined,
      status: ended ? 'ENDED' : 'LIVE',
      endedAt: ended ? new Date(now()) : undefined,
      startedAt: session.startedAt ?? startedAt,
      inputMode: req.inputMode,
      turnCount: position + 1,
      metrics: metrics as unknown as Prisma.InputJsonValue,
    },
  });
  log?.info(
    { sessionId: session.id, position, phase, ttfbMs, rejected, ended, runs: runs.length },
    'dsa_turn',
  );

  if (failure && !aborted) emit(errorEvent(failure));
  else if (!aborted)
    emit({
      event: 'done',
      data: {
        position,
        text,
        // The browser reads the room's changes from the dsa events; `actions` stays the GitHub file list.
        actions: [],
        ended,
      },
    });
}
