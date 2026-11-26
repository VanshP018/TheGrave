import type { RunStatus, TestResultView, Verdict } from '@thegrave/shared';
import { scheduleBattleJob } from '../battle/queue.js';
import { prisma } from '../lib/prisma.js';
import { effectiveTimeLimitMs, type Executor } from './executor.js';
import { withDriver } from './signatures.js';

const RUN_STDOUT_LIMIT = 4096;
const RUN_STDERR_LIMIT = 2048;
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}\n… (truncated)` : s);

const RUN_STATUS: Record<Verdict, RunStatus> = {
  // A custom Run has no expected output, so a mismatch is meaningless and must not leak as "wrong".
  ACCEPTED: 'OK',
  WRONG_ANSWER: 'OK',
  TLE: 'TIME_LIMIT',
  MLE: 'MEMORY_LIMIT',
  RUNTIME_ERROR: 'RUNTIME_ERROR',
  COMPILE_ERROR: 'COMPILE_ERROR',
};

/** DSA interview Run: the candidate's own input, output only. Never compares against anything. */
async function processInterviewRun(sub: {
  id: string;
  problemId: string;
  language: 'python' | 'cpp';
  code: string;
  stdin: string | null;
}, executor: Executor) {
  const problem = await prisma.problem.findUniqueOrThrow({ where: { id: sub.problemId } });
  await prisma.submission.update({ where: { id: sub.id }, data: { status: 'RUNNING' } });
  const res = await executor.run(
    sub.language,
    withDriver(problem.slug, sub.language, sub.code),
    [{ input: sub.stdin ?? '', expected: '' }],
    {
      timeLimitMs: effectiveTimeLimitMs(problem.timeLimitMs, sub.language),
      memoryLimitMb: problem.memoryLimitMb,
    },
  );
  const t = res.tests[0];
  const result = {
    status: RUN_STATUS[t?.verdict ?? res.verdict],
    stdout: clip(t?.stdout ?? '', RUN_STDOUT_LIMIT),
    stderr: clip(t?.stderr ?? '', RUN_STDERR_LIMIT),
    timeMs: t?.timeMs ?? 0,
    compileOutput: res.compileOutput ? clip(res.compileOutput, RUN_STDERR_LIMIT) : null,
  };
  // No verdict and no counts: nothing here says whether the output is right.
  await prisma.submission.update({
    where: { id: sub.id },
    data: { status: 'DONE', results: result, compileOutput: result.compileOutput, finishedAt: new Date() },
  });
}

/** Judges one submission and persists the result. Safe to call again for the same id (retries). */
export async function processSubmission(submissionId: string, executor: Executor): Promise<void> {
  const sub = await prisma.submission.findUniqueOrThrow({ where: { id: submissionId } });
  if (sub.status === 'DONE') return;
  if (sub.kind === 'INTERVIEW_RUN') return processInterviewRun(sub, executor);

  const problem = await prisma.problem.findUniqueOrThrow({
    where: { id: sub.problemId },
    include: {
      testCases: {
        where: sub.kind === 'RUN' ? { isSample: true } : {},
        orderBy: { ordinal: 'asc' },
      },
    },
  });
  await prisma.submission.update({ where: { id: sub.id }, data: { status: 'RUNNING' } });

  const res = await executor.run(
    sub.language,
    withDriver(problem.slug, sub.language, sub.code),
    problem.testCases,
    {
      timeLimitMs: effectiveTimeLimitMs(problem.timeLimitMs, sub.language),
      memoryLimitMb: problem.memoryLimitMb,
    },
  );

  // Hidden test I/O never leaves the server: SUBMIT results carry verdicts and timings only.
  const results: TestResultView[] = res.tests.map((t) => {
    const base = { index: t.index, verdict: t.verdict, timeMs: t.timeMs };
    if (sub.kind !== 'RUN') return base;
    const tc = problem.testCases[t.index]!;
    return {
      ...base,
      input: tc.input,
      expected: tc.expected,
      stdout: clip(t.stdout, RUN_STDOUT_LIMIT),
      stderr: clip(t.stderr, RUN_STDERR_LIMIT),
    };
  });

  await prisma.submission.update({
    where: { id: sub.id },
    data: {
      status: 'DONE',
      verdict: res.verdict,
      testsPassed: res.passed,
      testsTotal: res.total,
      maxTimeMs: res.maxTimeMs,
      compileOutput: res.compileOutput,
      results: results as object[],
      finishedAt: new Date(),
    },
  });
  // The judge stays battle-agnostic: it only hands the verdict to the battle queue (decision.md D-043).
  if (sub.matchId)
    await scheduleBattleJob({ type: 'judged', matchId: sub.matchId, submissionId: sub.id });
}
