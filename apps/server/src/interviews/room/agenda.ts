import type { InterviewCategory } from '@thegrave/shared';

/** One topic the interviewer works through. The strongAnswer and redFlags stay on the server (hidden notes). */
export interface AgendaItem {
  id: string;
  topic: string;
  question: string;
  category: InterviewCategory;
  followUps: string[];
  strongAnswer: string[];
  redFlags: string[];
  evidence: { path: string; startLine: number; endLine: number }[];
  state: 'pending' | 'active' | 'done';
  followUpsUsed: number;
}

export interface AgendaSource {
  category: InterviewCategory;
  question: string;
  followUps: unknown;
  strongAnswer: unknown;
  redFlags: unknown;
  evidence: unknown;
}

const TOPIC: Record<InterviewCategory, string> = {
  ARCHITECTURE: 'Architecture',
  DESIGN_TRADEOFF: 'Design trade-offs',
  CODE_QUALITY: 'Code quality',
  BUG_RISK: 'Bugs and risks',
  TESTING: 'Testing',
  PERFORMANCE_SCALING: 'Performance and scale',
  SECURITY: 'Security',
  DEPENDENCIES: 'Dependencies',
  DATA_MODEL: 'Data model',
  DEVOPS: 'DevOps',
};

/** Preference order of the interview: how it is built, why, what breaks, how it is checked. */
const GROUPS: InterviewCategory[][] = [
  ['ARCHITECTURE'],
  ['DESIGN_TRADEOFF'],
  ['DATA_MODEL', 'BUG_RISK'],
  ['TESTING', 'PERFORMANCE_SCALING', 'SECURITY'],
];

const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];

function evidenceOf(v: unknown): AgendaItem['evidence'] {
  if (!Array.isArray(v)) return [];
  const out: AgendaItem['evidence'] = [];
  for (const e of v as Record<string, unknown>[]) {
    if (
      typeof e?.path === 'string' &&
      typeof e.startLine === 'number' &&
      typeof e.endLine === 'number'
    )
      out.push({ path: e.path, startLine: e.startLine, endLine: e.endLine });
  }
  return out;
}

/**
 * Up to `max` agenda items from the analysis's verified questions, which arrive easiest first: one per preferred
 * category group in turn, then whatever is left in the analysis's own order. Only questions with evidence qualify,
 * since the interviewer opens files for them.
 */
export function buildAgenda(questions: AgendaSource[], max: number): AgendaItem[] {
  const pool = questions.filter((q) => evidenceOf(q.evidence).length > 0);
  const picked: AgendaSource[] = [];
  for (const group of GROUPS) {
    const hit = pool.find((q) => group.includes(q.category) && !picked.includes(q));
    if (hit) picked.push(hit);
  }
  for (const q of pool) if (picked.length < max && !picked.includes(q)) picked.push(q);
  return picked.slice(0, max).map((q, i) => ({
    id: `a${i + 1}`,
    topic: TOPIC[q.category],
    question: q.question,
    category: q.category,
    followUps: strings(q.followUps).slice(0, 3),
    strongAnswer: strings(q.strongAnswer).slice(0, 5),
    redFlags: strings(q.redFlags).slice(0, 4),
    evidence: evidenceOf(q.evidence).slice(0, 3),
    state: 'pending',
    followUpsUsed: 0,
  }));
}
