import type { Difficulty, InterviewLevel } from '@thegrave/shared';
import { prisma } from '../../lib/prisma.js';
import { DSA_NOTES } from '../../seed/dsa-notes.js';

export interface Candidate {
  id: string;
  slug: string;
  title: string;
  difficulty: Difficulty;
}

type Weights = Partial<Record<Difficulty, number>>;

/** How hard the problem should be for each level. AUTO is treated as MID: there is no repository to judge from. */
export const LEVEL_WEIGHTS: Record<InterviewLevel, Weights> = {
  AUTO: { MEDIUM: 80, HARD: 20 },
  INTERN: { EASY: 60, MEDIUM: 40 },
  JUNIOR: { EASY: 60, MEDIUM: 40 },
  MID: { MEDIUM: 80, HARD: 20 },
  SENIOR: { MEDIUM: 50, HARD: 50 },
};

/** Sessions whose problem is not offered again. */
export const RECENT_SESSIONS = 10;

function weightedDifficulty(pool: Candidate[], weights: Weights, rng: () => number): Difficulty | null {
  const present = new Set(pool.map((c) => c.difficulty));
  const options = (Object.entries(weights) as [Difficulty, number][]).filter(
    ([d, w]) => w > 0 && present.has(d),
  );
  const total = options.reduce((n, [, w]) => n + w, 0);
  if (total === 0) return null;
  let roll = rng() * total;
  for (const [d, w] of options) {
    roll -= w;
    if (roll < 0) return d;
  }
  return options[options.length - 1]![0];
}

/**
 * Pure choice of a problem. Prefers one the user has neither solved nor seen in a recent interview, then relaxes
 * (not recent, then anything) so a small library never leaves someone without a round. Inside the chosen pool the
 * difficulty is drawn by level weights; if the pool holds none of the weighted difficulties, any problem will do.
 */
export function pickProblem(
  level: InterviewLevel,
  candidates: Candidate[],
  solved: ReadonlySet<string>,
  recent: ReadonlySet<string>,
  rng: () => number = Math.random,
): Candidate | null {
  const tiers = [
    candidates.filter((c) => !solved.has(c.id) && !recent.has(c.id)),
    candidates.filter((c) => !recent.has(c.id)),
    candidates,
  ];
  const pool = tiers.find((t) => t.length > 0);
  if (!pool) return null;
  const difficulty = weightedDifficulty(pool, LEVEL_WEIGHTS[level], rng);
  const inDifficulty = difficulty ? pool.filter((c) => c.difficulty === difficulty) : pool;
  return inDifficulty[Math.floor(rng() * inDifficulty.length)] ?? null;
}

/** The single agenda item of a DSA session. Notes stay in code (DSA_NOTES), looked up by slug each turn. */
export interface DsaAgendaItem {
  id: 'p1';
  kind: 'DSA';
  topic: string;
  problemId: string;
  slug: string;
  state: 'pending' | 'active' | 'done';
}

export interface DsaSessionInput {
  level: InterviewLevel;
  language: 'python' | 'cpp';
  durationMin: number;
}

/** Creates a READY DSA session for the user, or null if the library has no problem with interviewer notes. */
export async function createDsaSession(
  userId: string,
  input: DsaSessionInput,
  rng: () => number = Math.random,
): Promise<{ id: string; slug: string } | null> {
  const [problems, solvedRows, recentRows] = await Promise.all([
    prisma.problem.findMany({
      where: { slug: { in: Object.keys(DSA_NOTES) } },
      select: { id: true, slug: true, title: true, difficulty: true },
    }),
    prisma.submission.findMany({
      where: { userId, kind: 'SUBMIT', verdict: 'ACCEPTED' },
      distinct: ['problemId'],
      select: { problemId: true },
    }),
    prisma.interviewSession.findMany({
      where: { userId, kind: 'DSA', problemId: { not: null } },
      orderBy: { createdAt: 'desc' },
      take: RECENT_SESSIONS,
      select: { problemId: true },
    }),
  ]);
  const picked = pickProblem(
    input.level,
    problems,
    new Set(solvedRows.map((r) => r.problemId)),
    new Set(recentRows.map((r) => r.problemId!)),
    rng,
  );
  if (!picked) return null;

  const agenda: DsaAgendaItem[] = [
    { id: 'p1', kind: 'DSA', topic: picked.title, problemId: picked.id, slug: picked.slug, state: 'active' },
  ];
  const row = await prisma.interviewSession.create({
    data: {
      userId,
      kind: 'DSA',
      status: 'READY',
      phase: 'INTRO',
      level: input.level,
      language: input.language,
      problemId: picked.id,
      durationSec: input.durationMin * 60,
      agenda: agenda as unknown as object[],
    },
    select: { id: true },
  });
  return { id: row.id, slug: picked.slug };
}
