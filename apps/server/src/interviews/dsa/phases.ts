import type { DsaPhase } from '@thegrave/shared';
import { DSA_PHASES } from '@thegrave/shared';
import { WRAP_UP_LEAD_SEC } from '../room/phases.js';

/** The minutes of a 45 minute round; other durations scale proportionally. */
export const DSA_PHASE_MINUTES: Record<DsaPhase, number> = {
  INTRO: 3,
  PROBLEM: 4,
  APPROACH: 8,
  CODING: 15,
  TESTING: 6,
  COMPLEXITY: 4,
  CANDIDATE_QUESTIONS: 3,
  WRAP_UP: 2,
};
const BASE_SECONDS = 45 * 60;

/** Candidate answers a phase allows before the interviewer moves on whether or not it wrote <next/>. */
export const DSA_PHASE_ANSWER_CAP: Partial<Record<DsaPhase, number>> = {
  INTRO: 2,
  PROBLEM: 4,
  APPROACH: 6,
  CODING: 10,
  TESTING: 4,
  COMPLEXITY: 3,
  CANDIDATE_QUESTIONS: 2,
};

export interface DsaSlot {
  phase: DsaPhase;
  startSec: number;
  endSec: number;
}

/** The eight phases scaled to the duration; the last ends exactly at it. */
export function dsaPhasePlan(durationSec: number): DsaSlot[] {
  let start = 0;
  return DSA_PHASES.map((phase, i) => {
    const end =
      i === DSA_PHASES.length - 1
        ? durationSec
        : start + Math.round((DSA_PHASE_MINUTES[phase] * 60 * durationSec) / BASE_SECONDS);
    const slot = { phase, startSec: start, endSec: end };
    start = end;
    return slot;
  });
}

export interface DsaPhaseState {
  phase: DsaPhase;
  elapsedSec: number;
  durationSec: number;
  /** Candidate answers spoken in the current phase, this one included. */
  phaseAnswers: number;
  /** The interviewer's last reply carried <next/>. */
  advance: boolean;
  /** The candidate has made their one submission. */
  submitted: boolean;
}

const index = (p: DsaPhase) => DSA_PHASES.indexOf(p);

/**
 * Phase for the turn about to run. Monotonic, and moves at most one step at a time, except that a Submit
 * skips straight past the talking phases (a candidate who codes first still gets asked about testing) and the
 * last minute is always the wrap-up.
 */
export function nextDsaPhase(s: DsaPhaseState): DsaPhase {
  let phase = s.phase;
  if (s.elapsedSec >= s.durationSec - WRAP_UP_LEAD_SEC) phase = 'WRAP_UP';
  else if (s.submitted && index(phase) < index('TESTING')) phase = 'TESTING';
  else if (phase !== 'WRAP_UP') {
    const slot = dsaPhasePlan(s.durationSec).find((p) => p.phase === phase)!;
    const cap = DSA_PHASE_ANSWER_CAP[phase];
    const due =
      s.advance ||
      (cap !== undefined && s.phaseAnswers >= cap) ||
      s.elapsedSec >= slot.endSec ||
      (phase === 'CODING' && s.submitted);
    if (due) phase = DSA_PHASES[index(phase) + 1]!;
  }
  return index(phase) < index(s.phase) ? s.phase : phase;
}
