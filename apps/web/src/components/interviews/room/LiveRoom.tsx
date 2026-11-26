import {
  INTERVIEW_PHASES,
  type DsaAction,
  type InterviewPhase,
  type SessionView,
} from '@thegrave/shared';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { useVad } from '../../../hooks/useVad';
import { useVoiceLoop } from '../../../hooks/useVoiceLoop';
import type { MediaPermissions } from '../../../hooks/useMediaPermissions';
import { useEndSession } from '../../../lib/interviewRoom';
import { useInterviewRoom } from '../../../stores/interviewRoom';
import { btnPrimary, btnSecondary, focusRing, Wordmark } from '../../ui';
import { Captions } from './Captions';
import { CodeSidebar } from './CodeSidebar';
import { RoomOrb } from './RoomOrb';
import { Timer } from './Timer';
import { TypeAnswer } from './TypeAnswer';

const PHASE_LABEL: Record<InterviewPhase, string> = {
  INTRO: 'Intro',
  WALKTHROUGH: 'Walkthrough',
  DEEP_DIVE: 'Deep dive',
  TRADEOFFS: 'Trade-offs',
  QUALITY: 'Quality',
  CANDIDATE_QUESTIONS: 'Your questions',
  WRAP_UP: 'Wrap-up',
  PROBLEM: 'Problem',
  APPROACH: 'Approach',
  CODING: 'Coding',
  TESTING: 'Testing',
  COMPLEXITY: 'Complexity',
};

const SHORTCUTS: [string, string][] = [
  ['Enter', 'Send your answer'],
  ['Space', 'Interrupt the interviewer'],
  ['T', 'Type instead of speaking'],
  ['C', 'Captions on or off'],
  ['R', 'Repeat the last question'],
  [']', 'Show or hide the code panel'],
  ['?', 'This list'],
];

const dock = `inline-flex min-h-10 cursor-pointer items-center justify-center gap-2 rounded-sm border border-ash-600 px-3 text-[13px] text-ink transition-colors hover:border-azure/50 hover:bg-ash-800 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:border-ash-600 disabled:hover:bg-transparent ${focusRing}`;

function Kbd({ children }: { children: string }) {
  return (
    <kbd aria-hidden className="rounded border border-ash-600 px-1.5 text-[10px] text-ash-400">
      {children}
    </kbd>
  );
}

const isTyping = (t: EventTarget | null) => {
  const el = t as HTMLElement | null;
  return !!el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName));
};
const isActivatable = (t: EventTarget | null) => {
  const el = t as HTMLElement | null;
  return !!el && ['BUTTON', 'A', 'SUMMARY'].includes(el.tagName);
};

/**
 * The live interview: the orb in the middle (listening, thinking, speaking), captions under it, a dock of
 * controls, and the code beside it. All the conversation logic lives in useVoiceLoop; this is layout and keys.
 */
export function LiveRoom({
  session,
  media,
  micAllowed,
  onLeave,
  title,
  phases = INTERVIEW_PHASES,
  side,
  getCode,
  onDsa,
  endedBody,
  endedLinks,
}: {
  session: SessionView;
  media: MediaPermissions;
  micAllowed: boolean;
  onLeave: () => void;
  /** Header text; the GitHub room shows the repository. */
  title?: string;
  /** The phases the progress dots show. */
  phases?: readonly InterviewPhase[];
  /** Replaces the repository browser (the DSA round puts its problem and editor here). */
  side?: ReactNode;
  getCode?: () => string | undefined;
  onDsa?: (action: DsaAction) => void;
  /** Replaces the closing text and links of the GitHub room. */
  endedBody?: ReactNode;
  endedLinks?: ReactNode;
}) {
  const s = useInterviewRoom();
  const { levelRef } = useVad(micAllowed ? media.stream : null);
  const loop = useVoiceLoop({
    sessionId: session.id,
    stream: media.stream,
    micAllowed,
    getCode,
    onDsa,
  });
  const sideOpen = side !== undefined || s.sidebar.open;
  const end = useEndSession(session.id);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [showKeys, setShowKeys] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const { begin, setRemaining } = loop;

  // The clock the server last told us (or can work out from the session), counting down locally.
  useEffect(() => {
    if (session.startedAt) {
      const left =
        session.durationSec -
        (new Date(session.serverNow).getTime() - new Date(session.startedAt).getTime()) / 1000;
      setRemaining({ sec: Math.max(0, left), at: Date.now() });
    }
    // only the first snapshot: after that the server's `phase` events keep it right
  }, []);

  useEffect(() => {
    begin();
  }, [begin]);

  useEffect(() => {
    const el = video.current;
    if (el) el.srcObject = media.cameraOn ? media.stream : null;
  }, [media.stream, media.cameraOn]);

  const typing = s.inputMode === 'text';
  const canAnswer = s.uiState === 'listening' || s.uiState === 'awaitingSubmit';
  const hasAnswer = s.interim.trim().length > 0;

  const finish = () => {
    loop.shutdown();
    s.dispatch({ type: 'end' });
    end.mutate('user');
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target)) return;
      const st = useInterviewRoom.getState();
      if (e.key === ' ' && !isActivatable(e.target)) {
        e.preventDefault();
        loop.interrupt();
      } else if (e.key === 'Enter' && !isActivatable(e.target) && !st.ended) {
        e.preventDefault();
        loop.done();
      } else if (e.key === 't' || e.key === 'T') loop.setTextMode(st.inputMode !== 'text');
      else if (e.key === 'c' || e.key === 'C') st.dispatch({ type: 'toggleCaptions' });
      else if (e.key === 'r' || e.key === 'R') loop.repeat();
      else if (e.key === ']') st.dispatch({ type: 'sidebar', patch: { open: !st.sidebar.open } });
      else if (e.key === '?') setShowKeys((v) => !v);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [loop]);

  const phaseIndex = phases.indexOf(s.phase);

  return (
    <div className="flex h-dvh min-h-0 flex-col bg-hero-bg" data-testid="live-room">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-ash-700 px-4 py-2.5 sm:px-6">
        <Wordmark />
        <span className="min-w-0 truncate text-sm text-ash-300">
          {title ?? `${session.owner}/${session.repo}`}
        </span>
        <ol aria-label="Interview phases" className="ml-auto hidden items-center gap-1.5 md:flex">
          {phases.map((p, i) => (
            <li
              key={p}
              aria-current={p === s.phase ? 'step' : undefined}
              className="flex items-center gap-1.5"
            >
              <span
                aria-hidden
                className={`size-1.5 rounded-full ${i < phaseIndex ? 'bg-azure/60' : i === phaseIndex ? 'bg-azure shadow-[0_0_8px_#5cb8ff]' : 'bg-ash-600'}`}
              />
              <span className={`text-[11px] ${i === phaseIndex ? 'text-ink' : 'sr-only'}`}>
                {PHASE_LABEL[p]}
              </span>
            </li>
          ))}
        </ol>
        <span className="ml-auto flex items-center gap-3 md:ml-0">
          <span className="text-xs text-ash-400 md:hidden">{PHASE_LABEL[s.phase]}</span>
          <Timer remaining={loop.remaining} fallbackSec={session.durationSec} />
          {confirmEnd ? (
            <span className="flex items-center gap-2 text-sm">
              <span className="text-ash-300">End the interview?</span>
              <button
                type="button"
                onClick={finish}
                className={`${btnSecondary} border-red-400/40 text-red-400`}
              >
                End
              </button>
              <button type="button" onClick={() => setConfirmEnd(false)} className={btnSecondary}>
                Keep going
              </button>
            </span>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmEnd(true)}
              disabled={s.ended}
              className={btnSecondary}
            >
              End
            </button>
          )}
        </span>
      </header>

      <main
        className={`grid min-h-0 flex-1 gap-4 overflow-y-auto p-3 sm:p-4 lg:overflow-hidden ${sideOpen ? (side ? 'lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]' : 'lg:grid-cols-[minmax(0,1fr)_minmax(0,42%)]') : ''}`}
      >
        <section
          aria-label="Interview"
          className="relative flex min-h-0 flex-col items-center justify-between gap-3 overflow-y-auto"
        >
          {s.ended ? (
            <div className="my-auto max-w-md text-center" data-testid="room-ended">
              <h2 className="text-xl font-semibold tracking-tight text-ink">
                That’s the interview
              </h2>
              {endedBody ?? (
                <p className="mt-2 text-sm text-ash-300">
                  Thanks for your time. Your transcript is saved: you can read it in the Transcript
                  tab. A written debrief is coming in a later update.
                </p>
              )}
              <div className="mt-5 flex flex-wrap justify-center gap-3">
                {endedLinks ?? (
                  <Link to={`/interviews/${session.analysisId}`} className={btnPrimary}>
                    See the written questions
                  </Link>
                )}
                <button type="button" onClick={onLeave} className={btnSecondary}>
                  Back to interviews
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="flex min-h-0 w-full flex-1 items-center justify-center">
                <RoomOrb
                  state={s.uiState}
                  micLevelRef={levelRef}
                  voiceLevelRef={loop.envelopeRef}
                  countdown={s.uiState === 'awaitingSubmit'}
                />
              </div>
              <Captions turns={s.turns} live={s.live} interim={s.interim} on={s.captionsOn} />

              <div className="w-full space-y-2" aria-live="polite">
                {loop.busyNote && (
                  <p className="text-center text-sm text-azure-light">
                    The interviewer is gathering their thoughts…
                  </p>
                )}
                {loop.speechNote && (
                  <p role="status" className="text-center text-sm text-amber-300">
                    {loop.speechNote}
                  </p>
                )}
                {s.uiState === 'listening' && !typing && !loop.micOn && (
                  <p className="text-center text-sm text-amber-300">
                    Your microphone is off. Turn it on, or press T to type.
                  </p>
                )}
                {s.uiState === 'listening' && !typing && loop.tts.captionsOnly && (
                  <p className="text-center text-xs text-ash-400">
                    No voice is available in this browser, so the interviewer’s words show as
                    captions.
                  </p>
                )}
                {s.error && (
                  <div
                    role="alert"
                    data-testid="room-error"
                    className="mx-auto flex max-w-xl flex-wrap items-center justify-center gap-3 rounded-lg border border-red-400/30 px-4 py-2 text-sm text-red-300"
                  >
                    <span>{s.error.message}</span>
                    {s.uiState === 'error' && s.error.code !== 'TURN_LIMIT' && (
                      <button type="button" onClick={loop.retry} className={btnPrimary}>
                        Try again
                      </button>
                    )}
                    {s.uiState !== 'error' && (
                      <button
                        type="button"
                        onClick={() => s.dispatch({ type: 'clearError' })}
                        className={`${btnSecondary} !min-h-8`}
                      >
                        Dismiss
                      </button>
                    )}
                  </div>
                )}
              </div>

              {typing && (
                <TypeAnswer enabled={canAnswer} onSubmit={(t) => loop.submit(t, 'text')} />
              )}

              <div
                className="flex flex-wrap items-center justify-center gap-2 pb-1"
                role="toolbar"
                aria-label="Interview controls"
              >
                {!typing && micAllowed && (
                  <button
                    type="button"
                    aria-pressed={!loop.micOn}
                    onClick={() => loop.setMic(!loop.micOn)}
                    className={dock}
                  >
                    {loop.micOn ? 'Mute mic' : 'Unmute mic'}
                  </button>
                )}
                {media.stream && (
                  <button
                    type="button"
                    aria-pressed={media.cameraOn}
                    onClick={() => void media.setCamera(!media.cameraOn)}
                    className={dock}
                  >
                    {media.cameraOn ? 'Camera off' : 'Camera on'}
                  </button>
                )}
                {!typing && (
                  <button
                    type="button"
                    data-testid="done-button"
                    disabled={!canAnswer || !hasAnswer}
                    onClick={loop.done}
                    className={`${btnPrimary} !min-h-10`}
                  >
                    Done <Kbd>Enter</Kbd>
                  </button>
                )}
                <button
                  type="button"
                  data-testid="interrupt-button"
                  disabled={s.uiState !== 'speaking'}
                  onClick={loop.interrupt}
                  className={dock}
                >
                  Interrupt <Kbd>Space</Kbd>
                </button>
                <button
                  type="button"
                  data-testid="type-toggle"
                  aria-pressed={typing}
                  disabled={!micAllowed || !loop.speechSupported}
                  onClick={() => loop.setTextMode(!typing)}
                  className={dock}
                >
                  {typing ? 'Speak instead' : 'Type instead'} <Kbd>T</Kbd>
                </button>
                <button
                  type="button"
                  aria-pressed={s.captionsOn}
                  onClick={() => s.dispatch({ type: 'toggleCaptions' })}
                  className={dock}
                >
                  Captions <Kbd>C</Kbd>
                </button>
                <button
                  type="button"
                  disabled={
                    s.uiState !== 'listening' || !s.turns.some((t) => t.role === 'INTERVIEWER')
                  }
                  onClick={loop.repeat}
                  className={dock}
                >
                  Repeat <Kbd>R</Kbd>
                </button>
                {side === undefined && (
                  <button
                    type="button"
                    aria-pressed={s.sidebar.open}
                    onClick={() =>
                      s.dispatch({ type: 'sidebar', patch: { open: !s.sidebar.open } })
                    }
                    className={`${dock} lg:hidden`}
                  >
                    Code <Kbd>]</Kbd>
                  </button>
                )}
                <button
                  type="button"
                  aria-expanded={showKeys}
                  onClick={() => setShowKeys((v) => !v)}
                  className={dock}
                >
                  Shortcuts <Kbd>?</Kbd>
                </button>
              </div>
              {showKeys && (
                <dl className="grid w-full max-w-md grid-cols-[auto_1fr] gap-x-4 gap-y-1 rounded-lg border border-ash-700 p-3 text-xs">
                  {SHORTCUTS.map(([k, d]) => (
                    <div key={k} className="contents">
                      <dt className="font-mono text-ink">{k}</dt>
                      <dd className="text-ash-300">{d}</dd>
                    </div>
                  ))}
                </dl>
              )}
            </>
          )}

          {media.cameraOn && (
            <video
              ref={video}
              muted
              playsInline
              autoPlay
              aria-label="Your camera. Only you can see it."
              data-testid="self-view"
              className="absolute left-1 top-1 hidden h-[112px] w-[200px] -scale-x-100 rounded-lg border border-ash-700 bg-black object-cover shadow-lg sm:block"
            />
          )}
        </section>

        <div className={sideOpen ? 'min-h-[70vh] lg:min-h-0' : 'hidden'}>
          {side ?? <CodeSidebar sessionId={session.id} sidebar={s.sidebar} turns={s.turns} />}
        </div>
      </main>
    </div>
  );
}
