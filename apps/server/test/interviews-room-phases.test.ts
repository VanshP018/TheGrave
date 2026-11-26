import { describe, expect, it } from 'vitest';
import { INTERVIEW_PHASES } from '@thegrave/shared';
import { buildAgenda, type AgendaSource } from '../src/interviews/room/agenda.js';
import {
  isPastHardStop,
  nextPhase,
  phasePlan,
  type PhaseState,
} from '../src/interviews/room/phases.js';

describe('phasePlan', () => {
  it.each([900, 1500, 2100])('covers exactly %i s, in order, with no gaps', (total) => {
    const plan = phasePlan(total);
    expect(plan.map((p) => p.phase)).toEqual([...INTERVIEW_PHASES]);
    expect(plan[0]!.startSec).toBe(0);
    expect(plan[plan.length - 1]!.endSec).toBe(total);
    for (let i = 1; i < plan.length; i++) expect(plan[i]!.startSec).toBe(plan[i - 1]!.endSec);
    expect(plan.every((p) => p.endSec > p.startSec)).toBe(true);
  });

  it('keeps the 25 minute shares at 2/4/9/4/2/3/1', () => {
    expect(phasePlan(1500).map((p) => (p.endSec - p.startSec) / 60)).toEqual([2, 4, 9, 4, 2, 3, 1]);
  });
});

const state = (over: Partial<PhaseState> = {}): PhaseState => ({
  phase: 'INTRO',
  elapsedSec: 10,
  durationSec: 1500,
  candidateAnswers: 0,
  itemAnswers: 0,
  itemDone: false,
  ...over,
});

describe('nextPhase', () => {
  it('stays in the intro until the greeting is answered, then moves to the deep dive', () => {
    expect(nextPhase(state())).toBe('INTRO');
    expect(nextPhase(state({ candidateAnswers: 1 }))).toBe('DEEP_DIVE');
  });

  it('wraps up after the item is done or after three answers on it', () => {
    expect(nextPhase(state({ phase: 'DEEP_DIVE', itemAnswers: 2 }))).toBe('DEEP_DIVE');
    expect(nextPhase(state({ phase: 'DEEP_DIVE', itemAnswers: 3 }))).toBe('WRAP_UP');
    expect(nextPhase(state({ phase: 'DEEP_DIVE', itemDone: true }))).toBe('WRAP_UP');
  });

  it('forces WRAP_UP in the last minute, from any phase', () => {
    expect(nextPhase(state({ elapsedSec: 1440 }))).toBe('WRAP_UP');
    expect(nextPhase(state({ phase: 'DEEP_DIVE', elapsedSec: 1500 }))).toBe('WRAP_UP');
  });

  it('is monotonic: it never goes back', () => {
    expect(nextPhase(state({ phase: 'WRAP_UP', candidateAnswers: 0, elapsedSec: 0 }))).toBe(
      'WRAP_UP',
    );
    expect(nextPhase(state({ phase: 'DEEP_DIVE', candidateAnswers: 0 }))).toBe('DEEP_DIVE');
    expect(nextPhase(state({ phase: 'TRADEOFFS', itemAnswers: 0 }))).toBe('TRADEOFFS');
  });
});

describe('hard stop', () => {
  it('is 180 s after the duration', () => {
    expect(isPastHardStop(1680, 1500)).toBe(false);
    expect(isPastHardStop(1681, 1500)).toBe(true);
  });
});

const q = (category: AgendaSource['category'], n: number, withEvidence = true): AgendaSource => ({
  category,
  question: `Question ${n}?`,
  followUps: ['f1', 'f2', 'f3', 'f4'],
  strongAnswer: ['s'],
  redFlags: ['r'],
  evidence: withEvidence ? [{ path: `src/f${n}.ts`, startLine: 1, endLine: 5, snippet: 'x' }] : [],
});

describe('buildAgenda', () => {
  it('orders by architecture, trade-offs, data/bugs, then testing/perf/security', () => {
    const items = buildAgenda(
      [
        q('TESTING', 1),
        q('DATA_MODEL', 2),
        q('DESIGN_TRADEOFF', 3),
        q('ARCHITECTURE', 4),
        q('DEVOPS', 5),
      ],
      4,
    );
    expect(items.map((i) => i.category)).toEqual([
      'ARCHITECTURE',
      'DESIGN_TRADEOFF',
      'DATA_MODEL',
      'TESTING',
    ]);
    expect(items.map((i) => i.id)).toEqual(['a1', 'a2', 'a3', 'a4']);
    expect(items[0]).toMatchObject({ state: 'pending', followUpsUsed: 0, topic: 'Architecture' });
    expect(items[0]!.followUps).toHaveLength(3);
  });

  it('fills with the remaining questions in analysis order, and skips ones without evidence', () => {
    const items = buildAgenda([q('DEVOPS', 1), q('CODE_QUALITY', 2, false), q('SECURITY', 3)], 5);
    expect(items.map((i) => i.question)).toEqual(['Question 3?', 'Question 1?']);
  });

  it('respects the maximum', () => {
    expect(buildAgenda([q('ARCHITECTURE', 1), q('SECURITY', 2)], 1)).toHaveLength(1);
    expect(buildAgenda([], 3)).toEqual([]);
  });
});
