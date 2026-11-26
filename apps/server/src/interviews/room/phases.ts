import type { GithubPhase } from '@thegrave/shared';

// Phase 1 runs INTRO -> DEEP_DIVE -> WRAP_UP on one agenda item. The full seven-phase plan is defined here so the
// timeline (and its tests) are final; `nextPhase` is the part that later phases widen.

export const PHASE_MINUTES: Record<GithubPhase, number> = {
  INTRO: 2,
  WALKTHROUGH: 4,
  DEEP_DIVE: 9,
  TRADEOFFS: 4,
  QUALITY: 2,
  CANDIDATE_QUESTIONS: 3,
  WRAP_UP: 1,
};
const ORDER = Object.keys(PHASE_MINUTES) as GithubPhase[];
const BASE_SECONDS = 25 * 60;

/** Seconds spent after the time is up before the server stops the interview itself. */
export const HARD_STOP_GRACE_SEC = 180;
/** WRAP_UP is forced this long before the end. */
export const WRAP_UP_LEAD_SEC = 60;
/** Follow-up answers the single Phase 1 agenda item allows before the interviewer moves on. */
export const MAX_ITEM_ANSWERS = 3;
/** Agenda items worked through in Phase 1; the budget's roomAgendaItems takes over once more phases exist. */
export const ROOM_ACTIVE_ITEMS = 1;

export interface PhaseSlot {
  phase: GithubPhase;
  startSec: number;
  endSec: number;
}

/** The seven phases scaled to the duration (15 and 35 min shrink or grow proportionally); the last ends exactly at it. */
export function phasePlan(durationSec: number): PhaseSlot[] {
  let start = 0;
  return ORDER.map((phase, i) => {
    const end =
      i === ORDER.length - 1
        ? durationSec
        : start + Math.round((PHASE_MINUTES[phase] * 60 * durationSec) / BASE_SECONDS);
    const slot = { phase, startSec: start, endSec: end };
    start = end;
    return slot;
  });
}

export interface PhaseSignals {
  /** The interviewer wrote <next/> in its last reply: the current agenda item is covered. */
  next?: boolean;
}

export interface PhaseState {
  phase: GithubPhase;
  elapsedSec: number;
  durationSec: number;
  /** Candidate answers received so far (this one included) and answers given inside the active item. */
  candidateAnswers: number;
  itemAnswers: number;
  /** Set once the interviewer's last reply carried <next/>. */
  itemDone: boolean;
}

/** Phase for the turn about to run. Monotonic: it never returns an earlier phase than `current`. */
export function nextPhase(s: PhaseState): GithubPhase {
  let phase: GithubPhase = s.phase;
  // The greeting is answered once, then the interview proper starts.
  if (phase === 'INTRO' && s.candidateAnswers >= 1) phase = 'DEEP_DIVE';
  if (phase === 'DEEP_DIVE' && (s.itemDone || s.itemAnswers >= MAX_ITEM_ANSWERS)) phase = 'WRAP_UP';
  if (s.elapsedSec >= s.durationSec - WRAP_UP_LEAD_SEC) phase = 'WRAP_UP';
  return ORDER.indexOf(phase) < ORDER.indexOf(s.phase) ? s.phase : phase;
}

export const isPastHardStop = (elapsedSec: number, durationSec: number) =>
  elapsedSec > durationSec + HARD_STOP_GRACE_SEC;

/** "9:40" */
export function clock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
