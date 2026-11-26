import type { DsaSessionView, Language } from '@thegrave/shared';
import type { InterviewSession } from '../../generated/prisma/client.js';
import { prisma } from '../../lib/prisma.js';
import { toProblemDetail } from '../../modules/problems/detail.js';
import { MAX_RUNS_PER_SESSION, signalsOf } from './state.js';

/**
 * What the browser may know about a DSA session. The problem stays hidden until the interviewer has presented it,
 * and nothing here ever mentions the submission's result: only whether one was made.
 */
export async function dsaViewOf(session: InterviewSession): Promise<DsaSessionView | null> {
  if (session.kind !== 'DSA' || !session.problemId) return null;
  const signals = signalsOf(session);
  const problem = signals.problemShownAt
    ? await prisma.problem.findUnique({
        where: { id: session.problemId },
        include: { testCases: { where: { isSample: true }, orderBy: { ordinal: 'asc' } } },
      })
    : null;
  return {
    problem: problem ? toProblemDetail(problem) : null,
    language: (session.language ?? 'python') as Language,
    editorUnlocked: !!signals.editorUnlockedAt,
    submitted: !!session.submissionId,
    code: session.code,
    runsLeft: Math.max(0, MAX_RUNS_PER_SESSION - session.runCount),
    highlights: signals.highlights ?? [],
  };
}
