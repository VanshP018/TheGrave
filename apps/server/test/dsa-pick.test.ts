import { describe, expect, it } from 'vitest';
import {
  LEVEL_WEIGHTS,
  pickProblem,
  type Candidate,
} from '../src/interviews/dsa/pick.js';
import { DSA_NOTES } from '../src/seed/dsa-notes.js';
import { extraProblems } from '../src/seed/problems-extra.js';
import { problems } from '../src/seed/problems.js';

const c = (id: string, difficulty: Candidate['difficulty']): Candidate => ({
  id,
  slug: id,
  title: id,
  difficulty,
});
const pool = [c('e1', 'EASY'), c('e2', 'EASY'), c('m1', 'MEDIUM'), c('m2', 'MEDIUM'), c('h1', 'HARD')];
const none = new Set<string>();

/** A deterministic rng that walks through the given values. */
const seq = (...v: number[]) => {
  let i = 0;
  return () => v[i++ % v.length]!;
};

describe('pickProblem', () => {
  it('returns null for an empty library', () => {
    expect(pickProblem('MID', [], none, none)).toBeNull();
  });

  it.each([
    ['INTERN', ['EASY', 'MEDIUM']],
    ['MID', ['MEDIUM', 'HARD']],
    ['SENIOR', ['MEDIUM', 'HARD']],
  ] as const)('keeps %s inside its difficulty weights', (level, allowed) => {
    for (let i = 0; i < 200; i++) {
      const got = pickProblem(level, pool, none, none, Math.random)!;
      expect(allowed).toContain(got.difficulty);
    }
  });

  it('draws the difficulty by weight', () => {
    // INTERN: EASY 60, MEDIUM 40. A roll of 0.3 lands in EASY, 0.7 in MEDIUM.
    expect(pickProblem('INTERN', pool, none, none, seq(0.3, 0))!.difficulty).toBe('EASY');
    expect(pickProblem('INTERN', pool, none, none, seq(0.7, 0))!.difficulty).toBe('MEDIUM');
  });

  it('skips solved and recently used problems while others remain', () => {
    const solved = new Set(['m1']);
    const recent = new Set(['m2']);
    for (let i = 0; i < 100; i++)
      expect(['e1', 'e2', 'h1']).toContain(pickProblem('MID', pool, solved, recent)!.id);
  });

  it('relaxes to solved problems when everything fresh is used up', () => {
    const solved = new Set(pool.map((p) => p.id));
    expect(pickProblem('MID', pool, solved, none)).not.toBeNull();
  });

  it('relaxes to recent problems last, so a tiny library still gets a round', () => {
    const all = new Set(pool.map((p) => p.id));
    expect(pickProblem('MID', pool, all, all)).not.toBeNull();
  });

  it('falls back to any problem when the weighted difficulties are missing', () => {
    const easyOnly = [c('e1', 'EASY')];
    expect(pickProblem('SENIOR', easyOnly, none, none)!.id).toBe('e1');
  });

  it('has weights for every level', () => {
    for (const level of ['AUTO', 'INTERN', 'JUNIOR', 'MID', 'SENIOR'] as const)
      expect(Object.keys(LEVEL_WEIGHTS[level]).length).toBeGreaterThan(0);
  });
});

describe('DSA_NOTES', () => {
  const library = new Map([...problems, ...extraProblems].map((p) => [p.slug, p]));

  it('only describes problems that exist in the library', () => {
    for (const slug of Object.keys(DSA_NOTES)) expect(library.has(slug), slug).toBe(true);
  });

  it('covers every difficulty so no level runs dry', () => {
    const levels = new Set(Object.keys(DSA_NOTES).map((s) => library.get(s)!.difficulty));
    expect([...levels].sort()).toEqual(['EASY', 'HARD', 'MEDIUM']);
  });

  it.each(Object.entries(DSA_NOTES))('%s has complete notes', (_slug, n) => {
    for (const a of [n.bruteForce, n.optimal]) {
      expect(a.idea.length).toBeGreaterThan(10);
      expect(a.time).toMatch(/O\(|Exponential/);
      expect(a.space).toMatch(/O\(/);
    }
    expect(n.hints).toHaveLength(3);
    expect(n.hints.every((h) => h.length > 10)).toBe(true);
    expect(n.edgeCases.length).toBeGreaterThanOrEqual(3);
    expect(n.clarifications.length).toBeGreaterThanOrEqual(1);
    expect(n.followUps.length).toBeGreaterThanOrEqual(1);
  });
});
