import {
  MAX_ANSWER_CHARS,
  SentenceSplitter,
  type DsaAction,
  type RoomStreamEvent,
  type TurnRequest,
} from '@thegrave/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { SPEECH_FAILURE_TEXT, wordCount, type SpeechFailure } from '../lib/speech';
import { uuid } from '../lib/uuid';
import { useInterviewRoom } from '../stores/interviewRoom';
import { useInterviewStream } from './useInterviewStream';
import { useSpeechRecognition } from './useSpeechRecognition';
import { useSpeechSynthesis } from './useSpeechSynthesis';

/** Quiet this long after a finished phrase, then the answer is about to go. */
const SILENCE_MS = 2000;
/** The visible countdown before an answer is sent on its own; speaking again cancels it. */
const COUNTDOWN_MS = 1200;
/** Answers shorter than this are never sent on their own ("uh", "yes"). */
const MIN_AUTO_WORDS = 3;
const MAX_AUTO_RETRIES = 1;
const MAX_BUSY_WAIT_MS = 8000;

const pendingKey = (id: string) => `grave:room:pending:${id}`;

function readPending(id: string): TurnRequest | null {
  try {
    const raw = sessionStorage.getItem(pendingKey(id));
    return raw ? (JSON.parse(raw) as TurnRequest) : null;
  } catch {
    return null;
  }
}
function writePending(id: string, req: TurnRequest | null) {
  try {
    if (req) sessionStorage.setItem(pendingKey(id), JSON.stringify(req));
    else sessionStorage.removeItem(pendingKey(id));
  } catch {
    /* private mode: a refresh mid-turn then just asks again */
  }
}

/**
 * The conversation, as one loop: listen -> (silence) -> submit -> stream the reply -> speak it sentence by
 * sentence -> listen. Half-duplex: recognition is off whenever the interviewer is thinking or speaking, so the
 * microphone never hears the speakers. All visible state lives in the zustand store; this hook owns the timers,
 * the speech engines and the request, and nothing else needs to know how they fit together.
 */
export function useVoiceLoop(opts: {
  sessionId: string;
  stream: MediaStream | null;
  /** False when the microphone is unavailable: the interview is typed from the start. */
  micAllowed: boolean;
  /** DSA: the editor as it is right now, sent with every answer so the interviewer reads what the candidate sees. */
  getCode?: () => string | undefined;
  /** DSA: the interviewer presented the problem, opened the editor or pointed at a line. */
  onDsa?: (action: DsaAction) => void;
}) {
  const { sessionId, stream, micAllowed } = opts;
  const getCode = useRef(opts.getCode);
  getCode.current = opts.getCode;
  const onDsa = useRef(opts.onDsa);
  onDsa.current = opts.onDsa;
  const dispatch = useInterviewRoom((s) => s.dispatch);
  const uiState = useInterviewRoom((s) => s.uiState);
  const inputMode = useInterviewRoom((s) => s.inputMode);
  const [micOn, setMicOnState] = useState(true);
  const [speechNote, setSpeechNote] = useState<string | null>(null);
  const [busyNote, setBusyNote] = useState(false);
  const [remaining, setRemaining] = useState<{ sec: number; at: number } | null>(null);

  const splitter = useRef(new SentenceSplitter());
  const reply = useRef({ text: '', cursor: 0 });
  const answer = useRef({ final: '', interim: '', listenedAt: 0 });
  const timers = useRef<{
    silence?: ReturnType<typeof setTimeout>;
    count?: ReturnType<typeof setTimeout>;
    retry?: ReturnType<typeof setTimeout>;
  }>({});
  const lastReq = useRef<TurnRequest | null>(null);
  const autoRetries = useRef(0);
  const began = useRef(false);

  const clearTimers = useCallback(() => {
    clearTimeout(timers.current.silence);
    clearTimeout(timers.current.count);
  }, []);

  // ---- speaking ----
  const onDrain = useCallback(() => dispatch({ type: 'speechDrained' }), [dispatch]);
  const tts = useSpeechSynthesis(onDrain);
  // The hook's functions are stable; the object around them is not, so callbacks depend on the functions.
  const { enqueue, cancel: cancelSpeech, reset: resetSpeech, idle: speechIdle } = tts;

  const speak = useCallback(
    (sentence: string) => {
      const at = reply.current.text.indexOf(sentence, reply.current.cursor);
      const offset = at === -1 ? reply.current.cursor : at;
      reply.current.cursor = offset + sentence.length;
      enqueue(sentence, offset);
    },
    [enqueue],
  );

  // ---- the request ----
  const onEvent = useCallback(
    (e: RoomStreamEvent) => {
      switch (e.event) {
        case 'turn':
          setBusyNote(false);
          dispatch({ type: 'beginTurn', position: e.data.position, phase: e.data.phase });
          break;
        case 'phase':
          dispatch({ type: 'phase', phase: e.data.phase });
          setRemaining({ sec: e.data.remainingSec, at: Date.now() });
          break;
        case 'delta': {
          reply.current.text += e.data.text;
          dispatch({ type: 'delta', text: e.data.text });
          for (const s of splitter.current.push(e.data.text)) speak(s);
          break;
        }
        case 'action':
          dispatch({ type: 'action', action: e.data });
          break;
        case 'dsa':
          onDsa.current?.(e.data);
          break;
        case 'done': {
          for (const s of splitter.current.flush()) speak(s);
          // A replayed turn arrives as `done` alone: nothing streamed, so nothing was spoken yet.
          if (reply.current.text === '' && e.data.text) {
            reply.current.text = e.data.text;
            for (const s of new SentenceSplitter().push(`${e.data.text} `)) speak(s);
          }
          lastReq.current = null;
          autoRetries.current = 0;
          writePending(sessionId, null);
          dispatch({
            type: 'finishTurn',
            position: e.data.position,
            text: e.data.text,
            actions: e.data.actions,
            ended: e.data.ended,
          });
          if (speechIdle()) dispatch({ type: 'speechDrained' });
          break;
        }
        case 'error': {
          const { code, message, retryAt } = e.data;
          if (code === 'SESSION_OVER') {
            cancelSpeech();
            dispatch({ type: 'end' });
            break;
          }
          if (code === 'AI_BUSY' && lastReq.current && autoRetries.current < MAX_AUTO_RETRIES) {
            autoRetries.current++;
            setBusyNote(true);
            const wait = Math.min(
              MAX_BUSY_WAIT_MS,
              Math.max(1000, retryAt ? new Date(retryAt).getTime() - Date.now() : 3000),
            );
            timers.current.retry = setTimeout(() => {
              if (lastReq.current) void run(lastReq.current);
            }, wait);
            break;
          }
          setBusyNote(false);
          cancelSpeech();
          dispatch({ type: 'streamError', error: { code, message, retryAt } });
          break;
        }
      }
    },
    // `run` below depends on `send`, which depends on this handler through a ref: the cycle is intentional.
    [dispatch, sessionId, speak, cancelSpeech, speechIdle],
  );
  const { send, abort } = useInterviewStream(sessionId, onEvent);

  const run = useCallback(
    async (req: TurnRequest) => {
      lastReq.current = req;
      writePending(sessionId, req);
      splitter.current = new SentenceSplitter();
      reply.current = { text: '', cursor: 0 };
      cancelSpeech();
      resetSpeech();
      await send(req);
    },
    [send, sessionId, cancelSpeech, resetSpeech],
  );

  const currentAnswer = () => `${answer.current.final} ${answer.current.interim}`.trim();

  const submit = useCallback(
    (text: string, mode: 'speech' | 'text') => {
      const t = text.trim().slice(0, MAX_ANSWER_CHARS);
      const st = useInterviewRoom.getState();
      if (!t || (st.uiState !== 'listening' && st.uiState !== 'awaitingSubmit')) return;
      clearTimers();
      const answerMs = answer.current.listenedAt
        ? Date.now() - answer.current.listenedAt
        : undefined;
      answer.current = { final: '', interim: '', listenedAt: 0 };
      dispatch({ type: 'candidateSubmitted', text: t, at: new Date().toISOString() });
      autoRetries.current = 0;
      void run({
        clientTurnId: uuid(),
        kind: 'answer',
        text: t,
        inputMode: mode,
        viewing: st.viewing,
        interrupted: st.pendingInterrupt ?? undefined,
        answerMs: answerMs === undefined ? undefined : Math.min(answerMs, 600_000),
        code: getCode.current?.(),
      });
    },
    [clearTimers, dispatch, run],
  );

  // ---- listening ----
  const showAnswer = useCallback(() => {
    dispatch({ type: 'interim', text: currentAnswer() });
  }, [dispatch]);

  const armSilence = useCallback(() => {
    clearTimers();
    timers.current.silence = setTimeout(() => {
      const text = currentAnswer();
      if (!answer.current.final || wordCount(text) < MIN_AUTO_WORDS) return;
      dispatch({ type: 'awaitSubmit' });
      timers.current.count = setTimeout(() => submit(currentAnswer(), 'speech'), COUNTDOWN_MS);
    }, SILENCE_MS);
  }, [clearTimers, dispatch, submit]);

  const rec = useSpeechRecognition({
    onInterim: (text) => {
      answer.current.interim = text;
      showAnswer();
      if (text) dispatch({ type: 'resumeListening' });
      armSilence();
    },
    onFinal: (text) => {
      answer.current.final = `${answer.current.final} ${text}`.trim();
      answer.current.interim = '';
      showAnswer();
      dispatch({ type: 'resumeListening' });
      armSilence();
    },
    onFatal: (why: SpeechFailure) => {
      setSpeechNote(`${SPEECH_FAILURE_TEXT[why]} You can type your answers instead.`);
      dispatch({ type: 'setInputMode', mode: 'text' });
    },
  });

  const listening = uiState === 'listening' || uiState === 'awaitingSubmit';
  const wantRecognition =
    listening && inputMode === 'speech' && micOn && micAllowed && rec.supported;
  const { start: recStart, abort: recAbort } = rec;
  useEffect(() => {
    if (wantRecognition) {
      if (!answer.current.listenedAt) answer.current.listenedAt = Date.now();
      recStart();
    } else {
      recAbort();
      clearTimers();
    }
  }, [wantRecognition, recStart, recAbort, clearTimers]);

  // Whatever was half-heard belongs to the answer being built, not to the next listening spell.
  useEffect(() => {
    if (uiState === 'thinking' || uiState === 'speaking')
      answer.current = { final: '', interim: '', listenedAt: 0 };
  }, [uiState]);

  // No recognition at all (or no microphone): the interview is typed.
  useEffect(() => {
    if (!micAllowed || !rec.supported) dispatch({ type: 'setInputMode', mode: 'text' });
  }, [micAllowed, rec.supported, dispatch]);

  // ---- controls ----
  const begin = useCallback(() => {
    if (began.current) return;
    began.current = true;
    const st = useInterviewRoom.getState();
    const pending = readPending(sessionId);
    const last = st.turns[st.turns.length - 1];
    if (st.turns.length === 0)
      // Same id as an earlier, interrupted attempt (a remount, a refresh): the server replays instead of doubling.
      void run(
        pending?.kind === 'start'
          ? pending
          : { clientTurnId: uuid(), kind: 'start', inputMode: st.inputMode },
      );
    // A refresh mid-turn: the same request, the same id, so the server replays or finishes it.
    else if (pending && last?.role === 'CANDIDATE') {
      void run(pending);
    } else dispatch({ type: 'speechDrained' });
  }, [dispatch, run, sessionId]);

  const done = useCallback(() => submit(currentAnswer(), inputMode), [inputMode, submit]);

  /** Cut the interviewer off (Space). */
  const interrupt = useCallback(() => {
    if (useInterviewRoom.getState().uiState !== 'speaking') return;
    const chars = cancelSpeech();
    abort();
    lastReq.current = null;
    writePending(sessionId, null);
    dispatch({ type: 'interrupt', spokenChars: chars });
  }, [abort, dispatch, sessionId, cancelSpeech]);

  const repeat = useCallback(() => {
    if (useInterviewRoom.getState().uiState !== 'listening') return;
    const last = [...useInterviewRoom.getState().turns]
      .reverse()
      .find((t) => t.role === 'INTERVIEWER');
    if (!last) return;
    recAbort();
    cancelSpeech();
    resetSpeech();
    splitter.current = new SentenceSplitter();
    reply.current = { text: last.text, cursor: 0 };
    dispatch({ type: 'replay' });
    for (const s of new SentenceSplitter().push(`${last.text} `)) speak(s);
    if (speechIdle()) dispatch({ type: 'speechDrained' });
  }, [dispatch, recAbort, speak, cancelSpeech, resetSpeech, speechIdle]);

  const retry = useCallback(() => {
    const req = lastReq.current ?? readPending(sessionId);
    if (!req) return;
    autoRetries.current = 0;
    dispatch({ type: 'clearError' });
    void run(req);
  }, [dispatch, run, sessionId]);

  /** Stop everything: used by End and on leaving the page. */
  const shutdown = useCallback(() => {
    abort();
    cancelSpeech();
    recAbort();
    clearTimers();
    clearTimeout(timers.current.retry);
    lastReq.current = null;
    writePending(sessionId, null);
  }, [abort, clearTimers, recAbort, sessionId, cancelSpeech]);

  const setMic = useCallback(
    (on: boolean) => {
      setMicOnState(on);
      stream?.getAudioTracks().forEach((t) => (t.enabled = on));
    },
    [stream],
  );

  const setTextMode = useCallback(
    (on: boolean) => {
      dispatch({
        type: 'setInputMode',
        mode: on || !micAllowed || !rec.supported ? 'text' : 'speech',
      });
    },
    [dispatch, micAllowed, rec.supported],
  );

  useEffect(
    () => () => {
      began.current = false;
      abort();
      clearTimeout(timers.current.silence);
      clearTimeout(timers.current.count);
      clearTimeout(timers.current.retry);
    },
    [abort],
  );

  return {
    begin,
    done,
    submit,
    interrupt,
    repeat,
    retry,
    shutdown,
    micOn,
    setMic,
    setTextMode,
    speechSupported: rec.supported,
    speechNote,
    busyNote,
    remaining,
    setRemaining,
    tts,
    envelopeRef: tts.envelopeRef,
  };
}
