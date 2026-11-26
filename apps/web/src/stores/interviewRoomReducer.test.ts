import type { ShowFileAction, TurnView } from '@thegrave/shared';
import { describe, expect, it } from 'vitest';
import {
  initialRoomState,
  roomReducer,
  type RoomAction,
  type RoomState,
} from './interviewRoomReducer';

const run = (actions: RoomAction[], from: RoomState = initialRoomState) =>
  actions.reduce(roomReducer, from);

const show: ShowFileAction = {
  type: 'show_file',
  path: 'src/queue/worker.js',
  startLine: 13,
  endLine: 23,
  reason: 'ack ordering',
  resolvedBy: 'anchor',
};

const turn = (
  position: number,
  role: TurnView['role'],
  text: string,
  actions: ShowFileAction[] = [],
): TurnView => ({
  position,
  role,
  phase: 'INTRO',
  text,
  actions,
  interrupted: false,
  createdAt: '2026-01-01T00:00:00.000Z',
});

const hydrated = (turns: TurnView[] = []) =>
  roomReducer(initialRoomState, {
    type: 'hydrate',
    sessionId: 's1',
    turns,
    phase: 'INTRO',
    ended: false,
  });

describe('roomReducer: one full turn', () => {
  it('goes thinking -> speaking on the first delta, then listening once speech has drained', () => {
    let s = hydrated();
    s = roomReducer(s, { type: 'beginTurn', position: 0, phase: 'INTRO' });
    expect(s.uiState).toBe('thinking');
    expect(s.live).toEqual({ position: 0, text: '', actions: [], streamDone: false });
    s = roomReducer(s, { type: 'delta', text: 'Hi, ' });
    s = roomReducer(s, { type: 'delta', text: 'I am Grave.' });
    expect(s.uiState).toBe('speaking');
    expect(s.live?.text).toBe('Hi, I am Grave.');
    s = roomReducer(s, {
      type: 'finishTurn',
      position: 0,
      text: 'Hi, I am Grave.',
      actions: [],
      ended: false,
    });
    expect(s.turns).toHaveLength(1);
    expect(s.turns[0]).toMatchObject({ role: 'INTERVIEWER', position: 0, text: 'Hi, I am Grave.' });
    // the sentence is still being spoken: not yet the candidate's turn
    expect(s.uiState).toBe('speaking');
    s = roomReducer(s, { type: 'speechDrained' });
    expect(s.uiState).toBe('listening');
    expect(s.live).toBeNull();
  });

  it('ignores a drain that arrives before the server has finished the text', () => {
    let s = run(
      [
        { type: 'beginTurn', position: 0, phase: 'INTRO' },
        { type: 'delta', text: 'First sentence. ' },
      ],
      hydrated(),
    );
    s = roomReducer(s, { type: 'speechDrained' });
    expect(s.uiState).toBe('speaking');
    expect(s.live).not.toBeNull();
  });

  it('a candidate answer goes submitting -> thinking and gets the server position', () => {
    let s = run(
      [
        { type: 'speechDrained' },
        { type: 'candidateSubmitted', text: 'I used a retry loop', at: 't' },
      ],
      hydrated([turn(0, 'INTERVIEWER', 'Hello.')]),
    );
    expect(s.uiState).toBe('submitting');
    expect(s.turns.map((t) => [t.role, t.position])).toEqual([
      ['INTERVIEWER', 0],
      ['CANDIDATE', 1],
    ]);
    expect(s.interim).toBe('');
    s = roomReducer(s, { type: 'beginTurn', position: 2, phase: 'DEEP_DIVE' });
    expect(s.uiState).toBe('thinking');
    expect(s.phase).toBe('DEEP_DIVE');
    // a gap in positions (the server numbered it differently) is corrected from the reply's position
    const s2 = run(
      [
        { type: 'candidateSubmitted', text: 'x', at: 't' },
        { type: 'beginTurn', position: 5, phase: 'DEEP_DIVE' },
      ],
      hydrated([turn(0, 'INTERVIEWER', 'Hello.')]),
    );
    expect(s2.turns[1]!.position).toBe(4);
  });
});

describe('roomReducer: showing code', () => {
  it('opens the sidebar on the file the interviewer showed, with its lines', () => {
    const s = run(
      [
        { type: 'sidebar', patch: { open: false, tab: 'transcript' } },
        { type: 'beginTurn', position: 2, phase: 'DEEP_DIVE' },
        { type: 'action', action: show },
      ],
      hydrated(),
    );
    expect(s.sidebar).toMatchObject({
      open: true,
      tab: 'code',
      path: 'src/queue/worker.js',
      range: { startLine: 13, endLine: 23 },
      openedBy: 'interviewer',
      reason: 'ack ordering',
    });
    expect(s.live?.actions).toEqual([show]);
  });

  it('remembers the candidate’s own file so "Back to your file" returns to it, not to the interviewer’s', () => {
    let s = run(
      [
        { type: 'openFile', path: 'src/server.js', range: null, by: 'candidate' },
        { type: 'beginTurn', position: 2, phase: 'DEEP_DIVE' },
        { type: 'action', action: show },
      ],
      hydrated(),
    );
    expect(s.sidebar.ownPath).toBe('src/server.js');
    s = roomReducer(s, { type: 'backToOwnFile' });
    expect(s.sidebar).toMatchObject({ path: 'src/server.js', range: null, openedBy: 'candidate' });
    // a chip from the transcript is the interviewer's file: it does not become "your" file
    const chip = roomReducer(s, {
      type: 'openFile',
      path: 'src/queue/worker.js',
      range: { startLine: 1, endLine: 2 },
      by: 'interviewer',
    });
    expect(chip.sidebar.ownPath).toBe('src/server.js');
  });

  it('a refresh reopens the last file the interviewer showed', () => {
    const s = hydrated([turn(0, 'INTERVIEWER', 'Look.', [show]), turn(1, 'CANDIDATE', 'ok')]);
    expect(s.sidebar).toMatchObject({ path: 'src/queue/worker.js', openedBy: 'interviewer' });
  });
});

describe('roomReducer: interrupting', () => {
  it('cuts the turn to what was spoken and remembers it for the next answer', () => {
    const s = run(
      [
        { type: 'beginTurn', position: 2, phase: 'DEEP_DIVE' },
        { type: 'delta', text: 'Walk me through how the worker acknowledges a job.' },
        { type: 'interrupt', spokenChars: 15 },
      ],
      hydrated(),
    );
    expect(s.uiState).toBe('listening');
    expect(s.live).toBeNull();
    expect(s.turns[s.turns.length - 1]).toMatchObject({
      role: 'INTERVIEWER',
      position: 2,
      text: 'Walk me through—',
      interrupted: true,
    });
    expect(s.pendingInterrupt).toEqual({ position: 2, spokenChars: 15 });
    // the next answer carries it once, then it is cleared
    const sent = roomReducer(s, { type: 'candidateSubmitted', text: 'sorry', at: 't' });
    expect(sent.pendingInterrupt).toBeNull();
  });

  it('does nothing without a turn in flight', () => {
    const s = hydrated();
    expect(roomReducer(s, { type: 'interrupt', spokenChars: 3 })).toBe(s);
  });
});

describe('roomReducer: listening and sending', () => {
  it('moves between listening and awaitingSubmit only from those states', () => {
    let s = roomReducer(hydrated(), { type: 'speechDrained' });
    expect(s.uiState).toBe('listening');
    s = roomReducer(s, { type: 'awaitSubmit' });
    expect(s.uiState).toBe('awaitingSubmit');
    s = roomReducer(s, { type: 'resumeListening' });
    expect(s.uiState).toBe('listening');
    const thinking = roomReducer(hydrated(), { type: 'beginTurn', position: 1, phase: 'INTRO' });
    expect(roomReducer(thinking, { type: 'awaitSubmit' }).uiState).toBe('thinking');
    expect(roomReducer(thinking, { type: 'resumeListening' }).uiState).toBe('thinking');
  });

  it('tracks the interim words', () => {
    expect(roomReducer(hydrated(), { type: 'interim', text: 'I used a' }).interim).toBe('I used a');
  });
});

describe('roomReducer: errors and the end', () => {
  it('an error before any text is a retryable error state', () => {
    const s = run(
      [
        { type: 'beginTurn', position: 2, phase: 'DEEP_DIVE' },
        { type: 'streamError', error: { code: 'AI_UNAVAILABLE', message: 'down', retryAt: null } },
      ],
      hydrated(),
    );
    expect(s.uiState).toBe('error');
    expect(s.error?.message).toBe('down');
    expect(s.live).toBeNull();
    expect(roomReducer(s, { type: 'clearError' })).toMatchObject({
      error: null,
      uiState: 'submitting',
    });
  });

  it('an error after some text keeps the partial reply and hands the floor back', () => {
    const s = run(
      [
        { type: 'beginTurn', position: 2, phase: 'DEEP_DIVE' },
        { type: 'delta', text: 'Half an ' },
        { type: 'streamError', error: { code: 'AI_UNAVAILABLE', message: 'cut', retryAt: null } },
      ],
      hydrated(),
    );
    expect(s.uiState).toBe('listening');
    expect(s.turns[s.turns.length - 1]).toMatchObject({ text: 'Half an', interrupted: true });
  });

  it('ending is final: the room shows ended once the closing words are spoken', () => {
    let s = run(
      [
        { type: 'beginTurn', position: 4, phase: 'WRAP_UP' },
        { type: 'delta', text: 'Good luck!' },
        { type: 'finishTurn', position: 4, text: 'Good luck!', actions: [], ended: true },
      ],
      hydrated(),
    );
    expect(s.ended).toBe(true);
    expect(s.uiState).toBe('speaking');
    s = roomReducer(s, { type: 'speechDrained' });
    expect(s.uiState).toBe('ended');
    expect(roomReducer(hydrated(), { type: 'end' })).toMatchObject({
      ended: true,
      uiState: 'ended',
    });
  });

  it('a replayed turn (done without deltas) still lands in the transcript once', () => {
    const s = run(
      [
        { type: 'beginTurn', position: 2, phase: 'DEEP_DIVE' },
        { type: 'finishTurn', position: 2, text: 'Replay.', actions: [show], ended: false },
        { type: 'finishTurn', position: 2, text: 'Replay.', actions: [show], ended: false },
      ],
      hydrated(),
    );
    expect(s.turns.filter((t) => t.position === 2)).toHaveLength(1);
    expect(s.turns[0]!.actions).toEqual([show]);
  });

  it('replay re-speaks the last interviewer turn', () => {
    const s = roomReducer(hydrated([turn(0, 'INTERVIEWER', 'Say again.')]), { type: 'replay' });
    expect(s.uiState).toBe('speaking');
    expect(s.live).toMatchObject({ text: 'Say again.', streamDone: true });
    expect(roomReducer(s, { type: 'speechDrained' }).uiState).toBe('listening');
  });

  it('keeps the user’s input preferences across hydrate', () => {
    let s = roomReducer(initialRoomState, { type: 'setInputMode', mode: 'text' });
    s = roomReducer(s, { type: 'toggleCaptions' });
    s = roomReducer(s, {
      type: 'hydrate',
      sessionId: 'x',
      turns: [],
      phase: 'INTRO',
      ended: false,
    });
    expect(s).toMatchObject({ inputMode: 'text', captionsOn: false });
  });
});
