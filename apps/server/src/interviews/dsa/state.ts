import type { InterviewSession } from '../../generated/prisma/client.js';

/** Runs one DSA session may make; a Run is a container start, so this is a cost cap as much as a fairness one. */
export const MAX_RUNS_PER_SESSION = 60;

/** Kept in InterviewSession.signals. Everything the room and the report need that has no column of its own. */
export interface DsaSignals {
  /** The interviewer presented the problem: the statement may now be sent to the browser. */
  problemShownAt?: string;
  /** The editor is open for typing, Run and Submit. */
  editorUnlockedAt?: string;
  /** The last reply carried <next/>: the current phase is covered. Consumed by the next turn. */
  next?: boolean;
  /** Levels of the hints given, in order. */
  hints?: (1 | 2 | 3)[];
  highlights?: { line: number; reason: string }[];
  /** Reported by the browser (plan §6.2): lightweight integrity signals, never blocking. */
  tabHidden?: number;
  largePastes?: number;
  firstRunAt?: string;
}

export const signalsOf = (s: Pick<InterviewSession, 'signals'>): DsaSignals =>
  s.signals && typeof s.signals === 'object' && !Array.isArray(s.signals)
    ? { ...(s.signals as DsaSignals) }
    : {};

export const isEditorUnlocked = (s: Pick<InterviewSession, 'signals'>) =>
  !!signalsOf(s).editorUnlockedAt;
