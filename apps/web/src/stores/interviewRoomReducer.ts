import type { InterviewPhase, ShowFileAction, TurnView } from '@thegrave/shared';

// The room's state as plain data and a pure reducer, so every transition is unit-testable without a browser.

export type RoomUiState =
  | 'idle'
  | 'listening'
  | 'awaitingSubmit'
  | 'submitting'
  | 'thinking'
  | 'speaking'
  | 'interrupted'
  | 'ended'
  | 'error';

export type InputMode = 'speech' | 'text';

export interface LiveTurn {
  position: number;
  text: string;
  actions: ShowFileAction[];
  /** The server finished the reply (its text is complete); speech may still be catching up. */
  streamDone: boolean;
}

export interface SidebarState {
  open: boolean;
  tab: 'code' | 'transcript';
  path: string | null;
  range: { startLine: number; endLine: number } | null;
  openedBy: 'interviewer' | 'candidate' | null;
  reason: string | null;
  /** The file the candidate chose themselves, so "Back to your file" can return to it. */
  ownPath: string | null;
}

export interface RoomError {
  code: string;
  message: string;
  retryAt: string | null;
}

export interface RoomState {
  sessionId: string | null;
  uiState: RoomUiState;
  phase: InterviewPhase;
  turns: TurnView[];
  live: LiveTurn | null;
  interim: string;
  inputMode: InputMode;
  headphones: boolean;
  captionsOn: boolean;
  sidebar: SidebarState;
  /** Set when the candidate cut the interviewer off: sent with their next answer so the server trims that turn. */
  pendingInterrupt: { position: number; spokenChars: number } | null;
  error: RoomError | null;
  ended: boolean;
}

export const initialRoomState: RoomState = {
  sessionId: null,
  uiState: 'idle',
  phase: 'INTRO',
  turns: [],
  live: null,
  interim: '',
  inputMode: 'speech',
  headphones: false,
  captionsOn: true,
  sidebar: {
    open: true,
    tab: 'code',
    path: null,
    range: null,
    openedBy: null,
    reason: null,
    ownPath: null,
  },
  pendingInterrupt: null,
  error: null,
  ended: false,
};

export type RoomAction =
  | { type: 'hydrate'; sessionId: string; turns: TurnView[]; phase: InterviewPhase; ended: boolean }
  | { type: 'candidateSubmitted'; text: string; at: string }
  | { type: 'beginTurn'; position: number; phase: InterviewPhase }
  | { type: 'delta'; text: string }
  | { type: 'action'; action: ShowFileAction }
  | { type: 'phase'; phase: InterviewPhase }
  | {
      type: 'finishTurn';
      position: number;
      text: string;
      actions: ShowFileAction[];
      ended: boolean;
    }
  /** Speech has caught up with the stream (or there was nothing to say): hand the floor to the candidate. */
  | { type: 'speechDrained' }
  | { type: 'interrupt'; spokenChars: number }
  /** Say the interviewer's last turn again (no model call). */
  | { type: 'replay' }
  | { type: 'interim'; text: string }
  | { type: 'awaitSubmit' }
  | { type: 'resumeListening' }
  | { type: 'streamError'; error: RoomError }
  | { type: 'clearError' }
  | { type: 'setInputMode'; mode: InputMode }
  | { type: 'setHeadphones'; on: boolean }
  | { type: 'toggleCaptions' }
  | {
      type: 'openFile';
      path: string;
      range: { startLine: number; endLine: number } | null;
      by: 'candidate' | 'interviewer';
      reason?: string;
    }
  | { type: 'backToOwnFile' }
  | { type: 'sidebar'; patch: Partial<Pick<SidebarState, 'open' | 'tab'>> }
  | { type: 'end' };

const lastPosition = (turns: TurnView[]) => turns.reduce((n, t) => Math.max(n, t.position), -1);

/** The interviewer turn that was on screen when the candidate cut in, cut to what had been spoken. */
function interrupted(live: LiveTurn, spokenChars: number): TurnView {
  return {
    position: live.position,
    role: 'INTERVIEWER',
    phase: 'DEEP_DIVE',
    text: `${live.text.slice(0, spokenChars).trimEnd()}—`,
    actions: live.actions,
    interrupted: true,
    createdAt: new Date().toISOString(),
  };
}

export function roomReducer(state: RoomState, a: RoomAction): RoomState {
  switch (a.type) {
    case 'hydrate':
      return {
        ...initialRoomState,
        inputMode: state.inputMode,
        headphones: state.headphones,
        captionsOn: state.captionsOn,
        sessionId: a.sessionId,
        turns: a.turns,
        phase: a.phase,
        ended: a.ended,
        uiState: a.ended ? 'ended' : 'idle',
        sidebar: (() => {
          // Reopen the last file the interviewer showed, so a refresh lands where the conversation was.
          const shown = [...a.turns].reverse().flatMap((t) => [...t.actions].reverse())[0];
          return shown
            ? {
                ...initialRoomState.sidebar,
                path: shown.path,
                range: { startLine: shown.startLine, endLine: shown.endLine },
                openedBy: 'interviewer' as const,
                reason: shown.reason,
              }
            : initialRoomState.sidebar;
        })(),
      };

    case 'candidateSubmitted': {
      const turn: TurnView = {
        // Provisional: the server's `turn` event for the reply tells us the real position (reply - 1).
        position: lastPosition(state.turns) + 1,
        role: 'CANDIDATE',
        phase: state.phase,
        text: a.text,
        actions: [],
        interrupted: false,
        createdAt: a.at,
      };
      return {
        ...state,
        turns: [...state.turns, turn],
        interim: '',
        uiState: 'submitting',
        error: null,
        pendingInterrupt: null,
      };
    }

    case 'beginTurn': {
      // Line the candidate's provisional position up with the server's.
      const turns = [...state.turns];
      const last = turns[turns.length - 1];
      if (last?.role === 'CANDIDATE' && last.position !== a.position - 1)
        turns[turns.length - 1] = { ...last, position: a.position - 1 };
      return {
        ...state,
        turns,
        phase: a.phase,
        live: { position: a.position, text: '', actions: [], streamDone: false },
        uiState: 'thinking',
        error: null,
      };
    }

    case 'delta':
      if (!state.live) return state;
      return {
        ...state,
        live: { ...state.live, text: state.live.text + a.text },
        uiState: state.uiState === 'thinking' ? 'speaking' : state.uiState,
      };

    case 'action': {
      if (!state.live) return state;
      return {
        ...state,
        live: { ...state.live, actions: [...state.live.actions, a.action] },
        sidebar: {
          ...state.sidebar,
          open: true,
          tab: 'code',
          path: a.action.path,
          range: { startLine: a.action.startLine, endLine: a.action.endLine },
          openedBy: 'interviewer',
          reason: a.action.reason,
        },
      };
    }

    case 'phase':
      return { ...state, phase: a.phase };

    case 'finishTurn': {
      const base = state.live ?? { position: a.position, text: '', actions: [], streamDone: false };
      const turn: TurnView = {
        position: a.position,
        role: 'INTERVIEWER',
        phase: state.phase,
        text: a.text || base.text,
        actions: a.actions.length ? a.actions : base.actions,
        interrupted: false,
        createdAt: new Date().toISOString(),
      };
      const turns = state.turns.filter(
        (t) => t.position !== a.position || t.role !== 'INTERVIEWER',
      );
      return {
        ...state,
        turns: [...turns, turn],
        live: { ...base, text: turn.text, streamDone: true },
        ended: a.ended || state.ended,
      };
    }

    case 'speechDrained': {
      // Speech may only hand over once the text is complete; an early drain waits for finishTurn.
      if (state.live && !state.live.streamDone) return state;
      if (state.ended) return { ...state, live: null, uiState: 'ended' };
      if (state.uiState !== 'speaking' && state.uiState !== 'thinking' && state.uiState !== 'idle')
        return { ...state, live: null };
      return { ...state, live: null, uiState: 'listening' };
    }

    case 'interrupt': {
      if (!state.live) return state;
      const turn = interrupted(state.live, a.spokenChars);
      const turns = state.turns.filter(
        (t) => !(t.role === 'INTERVIEWER' && t.position === turn.position),
      );
      return {
        ...state,
        turns: [...turns, { ...turn, phase: state.phase }],
        live: null,
        pendingInterrupt: { position: turn.position, spokenChars: a.spokenChars },
        uiState: 'listening',
      };
    }

    case 'replay': {
      const last = [...state.turns].reverse().find((t) => t.role === 'INTERVIEWER');
      if (!last || state.ended) return state;
      return {
        ...state,
        interim: '',
        live: { position: last.position, text: last.text, actions: [], streamDone: true },
        uiState: 'speaking',
      };
    }

    case 'interim':
      return { ...state, interim: a.text };

    case 'awaitSubmit':
      return state.uiState === 'listening' ? { ...state, uiState: 'awaitingSubmit' } : state;

    case 'resumeListening':
      return state.uiState === 'awaitingSubmit' ? { ...state, uiState: 'listening' } : state;

    case 'streamError': {
      // A reply that already produced text stays in the transcript as it was; the floor goes back to the candidate.
      if (state.live && state.live.text.trim()) {
        const turn: TurnView = {
          position: state.live.position,
          role: 'INTERVIEWER',
          phase: state.phase,
          text: state.live.text.trim(),
          actions: state.live.actions,
          interrupted: true,
          createdAt: new Date().toISOString(),
        };
        return {
          ...state,
          turns: [
            ...state.turns.filter(
              (t) => !(t.role === 'INTERVIEWER' && t.position === turn.position),
            ),
            turn,
          ],
          live: null,
          uiState: 'listening',
          error: a.error,
        };
      }
      return { ...state, live: null, uiState: 'error', error: a.error };
    }

    case 'clearError':
      return {
        ...state,
        error: null,
        uiState: state.uiState === 'error' ? 'submitting' : state.uiState,
      };

    case 'setInputMode':
      return { ...state, inputMode: a.mode, interim: a.mode === 'text' ? '' : state.interim };

    case 'setHeadphones':
      return { ...state, headphones: a.on };

    case 'toggleCaptions':
      return { ...state, captionsOn: !state.captionsOn };

    case 'openFile':
      return {
        ...state,
        sidebar: {
          ...state.sidebar,
          open: true,
          tab: 'code',
          path: a.path,
          range: a.range,
          openedBy: a.by,
          reason: a.reason ?? null,
          // "Back to your file" returns to what the candidate chose themselves, not to the interviewer's files.
          ownPath: a.by === 'candidate' ? a.path : state.sidebar.ownPath,
        },
      };

    case 'backToOwnFile':
      return {
        ...state,
        sidebar: {
          ...state.sidebar,
          path: state.sidebar.ownPath,
          range: null,
          openedBy: state.sidebar.ownPath ? 'candidate' : null,
          reason: null,
        },
      };

    case 'sidebar':
      return { ...state, sidebar: { ...state.sidebar, ...a.patch } };

    case 'end':
      return { ...state, ended: true, live: null, uiState: 'ended' };
  }
}
