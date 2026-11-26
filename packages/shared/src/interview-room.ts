import { z } from 'zod';
import { codeSubmissionSchema, MAX_CODE_BYTES, type Language, type ProblemDetail } from './judge.js';
import {
  interviewCreateSchema,
  type InterviewErrorCode,
  type InterviewEvidence,
} from './interview.js';

/** The live voice interview ("The Interview Room"): a spoken session on top of a finished analysis. */
export const INTERVIEW_KINDS = ['GITHUB', 'DSA'] as const;
export type InterviewKind = (typeof INTERVIEW_KINDS)[number];

export const INTERVIEW_PHASES = [
  'INTRO',
  'WALKTHROUGH',
  'DEEP_DIVE',
  'TRADEOFFS',
  'QUALITY',
  'CANDIDATE_QUESTIONS',
  'WRAP_UP',
] as const;
/** The GitHub interview's seven phases (INTERVIEW_PHASES is kept as its timeline). */
export type GithubPhase = (typeof INTERVIEW_PHASES)[number];
/** The DSA coding round's phases, in order. INTRO, CANDIDATE_QUESTIONS and WRAP_UP are shared with GitHub. */
export const DSA_PHASES = [
  'INTRO',
  'PROBLEM',
  'APPROACH',
  'CODING',
  'TESTING',
  'COMPLEXITY',
  'CANDIDATE_QUESTIONS',
  'WRAP_UP',
] as const;
export type DsaPhase = (typeof DSA_PHASES)[number];
export type InterviewPhase = GithubPhase | DsaPhase;
export type SessionStatus =
  'PREPARING' | 'READY' | 'LIVE' | 'ENDED' | 'DEBRIEFING' | 'DONE' | 'FAILED';

export const SESSION_DURATIONS = [15, 25, 35] as const;
const duration = z.union([z.literal(15), z.literal(25), z.literal(35)]).default(25);

export const DSA_DURATIONS = [30, 45, 60] as const;
export const dsaSessionCreateSchema = z.object({
  kind: z.literal('DSA'),
  level: z.enum(['AUTO', 'INTERN', 'JUNIOR', 'MID', 'SENIOR']).default('MID'),
  language: z.enum(['python', 'cpp']).default('python'),
  durationMin: z.union([z.literal(30), z.literal(45), z.literal(60)]).default(45),
});
export type DsaSessionCreateInput = z.infer<typeof dsaSessionCreateSchema>;

export const sessionCreateSchema = z.union([
  dsaSessionCreateSchema,
  z.object({ analysisId: z.uuid(), durationMin: duration }),
  interviewCreateSchema.extend({ durationMin: duration }),
]);
export type SessionCreateInput = z.infer<typeof sessionCreateSchema>;

export const viewingSchema = z.object({
  path: z.string().min(1).max(400),
  startLine: z.int().min(1),
  endLine: z.int().min(1),
});

export const turnRequestSchema = z
  .object({
    clientTurnId: z.uuid(),
    kind: z.enum(['start', 'answer', 'nudge']),
    text: z.string().trim().max(2000).optional(),
    inputMode: z.enum(['speech', 'whisper', 'text']),
    interrupted: z.object({ position: z.int().min(0), spokenChars: z.int().min(0) }).optional(),
    viewing: viewingSchema.nullable().optional(),
    answerMs: z.int().min(0).max(600_000).optional(),
    /** DSA: the editor as it is right now, so the interviewer reads what the candidate sees. */
    code: z.string().max(MAX_CODE_BYTES).optional(),
  })
  .refine((r) => r.kind !== 'answer' || !!r.text, { message: 'Answer text required' });
export type TurnRequest = z.infer<typeof turnRequestSchema>;

export const showFileActionSchema = z.object({
  type: z.literal('show_file'),
  path: z.string(),
  startLine: z.int().min(1),
  endLine: z.int().min(1),
  reason: z.string().max(120),
  resolvedBy: z.enum(['anchor', 'lines', 'top']),
});
export type ShowFileAction = z.infer<typeof showFileActionSchema>;

/** What a DSA interviewer can do to the room besides talk. */
export type DsaAction =
  | { type: 'show_problem' }
  | { type: 'unlock_editor' }
  | { type: 'highlight_line'; line: number; reason: string };

export type RoomErrorCode = InterviewErrorCode | 'SESSION_BUSY' | 'SESSION_OVER' | 'TURN_LIMIT';

export type RoomStreamEvent =
  | { event: 'turn'; data: { position: number; phase: InterviewPhase; agendaId: string | null } }
  | { event: 'delta'; data: { text: string } }
  | { event: 'action'; data: ShowFileAction }
  | { event: 'dsa'; data: DsaAction }
  | { event: 'phase'; data: { phase: InterviewPhase; elapsedSec: number; remainingSec: number } }
  | {
      event: 'done';
      data: { position: number; text: string; actions: ShowFileAction[]; ended: boolean };
    }
  | { event: 'error'; data: { code: RoomErrorCode; message: string; retryAt: string | null } };

export interface TurnView {
  position: number;
  role: 'INTERVIEWER' | 'CANDIDATE';
  phase: InterviewPhase;
  text: string;
  actions: ShowFileAction[];
  interrupted: boolean;
  createdAt: string;
}

export interface SessionDebrief {
  summary: string;
  signal: 'STRONG' | 'SOLID' | 'MIXED' | 'NEEDS_WORK';
  strengths: string[];
  gaps: string[];
  nextSteps: string[];
  topics: {
    agendaId: string;
    topic: string;
    question: string;
    answerSummary: string;
    rating: 1 | 2 | 3 | 4;
    missed: string[];
    evidence: InterviewEvidence[];
  }[];
}

/** The coding half of a DSA session. The problem stays null until the interviewer presents it. */
export interface DsaSessionView {
  problem: ProblemDetail | null;
  language: Language;
  editorUnlocked: boolean;
  submitted: boolean;
  /** The last code the server has (from a turn, a Run or the Submit). */
  code: string | null;
  runsLeft: number;
  /** Line numbers the interviewer pointed at, newest last. */
  highlights: { line: number; reason: string }[];
}

export interface SessionView {
  id: string;
  kind: InterviewKind;
  /** null for DSA sessions */
  analysisId: string | null;
  owner: string | null;
  repo: string | null;
  commitSha: string | null;
  status: SessionStatus;
  phase: InterviewPhase;
  durationSec: number;
  startedAt: string | null;
  endedAt: string | null;
  serverNow: string;
  /** Hidden notes never leave the server. */
  agenda: { id: string; topic: string; state: 'pending' | 'active' | 'done' }[];
  turns: TurnView[];
  debrief: SessionDebrief | null;
  /** DSA sessions only */
  dsa: DsaSessionView | null;
  errorCode: string | null;
  voice: { whisper: boolean };
}

export interface RepoTreeView {
  entries: { path: string; size: number }[];
  truncated: boolean;
}

export interface RepoFileView {
  path: string;
  text: string;
  totalLines: number;
  language: string;
  redactions: number;
}

/** Longest answer text the server accepts; the client trims to this before sending. */
export const MAX_ANSWER_CHARS = 2000;

// ---- DSA interview: run and submit ---------------------------------------------------------------------------

/** Longest custom input a Run accepts. */
export const MAX_RUN_STDIN_BYTES = 16 * 1024;

/** `stdin` left out means "the statement's first sample". */
export const interviewRunSchema = codeSubmissionSchema.extend({
  stdin: z
    .string()
    .refine((s) => new TextEncoder().encode(s).length <= MAX_RUN_STDIN_BYTES, {
      message: 'Input is too large',
    })
    .optional(),
});
export type InterviewRunInput = z.infer<typeof interviewRunSchema>;

/** How a Run ended. This says whether the program ran, never whether its output is right. */
export type RunStatus = 'OK' | 'COMPILE_ERROR' | 'RUNTIME_ERROR' | 'TIME_LIMIT' | 'MEMORY_LIMIT';

export interface InterviewRunView {
  id: string;
  status: 'QUEUED' | 'RUNNING' | 'DONE' | 'FAILED';
  /** null until the run is DONE */
  result: {
    status: RunStatus;
    stdout: string;
    stderr: string;
    timeMs: number;
    compileOutput: string | null;
  } | null;
}

export interface InterviewSubmitResult {
  submitted: true;
  at: string;
}
