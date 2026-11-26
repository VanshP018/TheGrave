import { useEffect, useRef, type RefObject } from 'react';
import { useReducedMotion } from '../../../lib/useReducedMotion';
import type { RoomUiState } from '../../../stores/interviewRoomReducer';
import Orb from '../Orb';

const AZURE = ['#5cb8ff', '#a8dbff', '#2b7fd9'];
const THINKING = ['#a8dbff', '#5cb8ff', '#7c9cff'];
const MUTED = ['#6b7280', '#9ca3af', '#374151'];

interface Look {
  colors: string[];
  speed: number;
  hoverIntensity: number;
  wobble: number;
  opacity: number;
  force: boolean;
  label: string;
}

/** How the orb looks for each moment of the conversation (spec 6). */
function lookFor(state: RoomUiState): Look {
  switch (state) {
    case 'listening':
    case 'awaitingSubmit':
      return {
        colors: AZURE,
        speed: 0.8,
        hoverIntensity: 0.6,
        wobble: 1,
        opacity: 1,
        force: true,
        label: 'Listening',
      };
    case 'submitting':
    case 'thinking':
      return {
        colors: THINKING,
        speed: 1.7,
        hoverIntensity: 0.3,
        wobble: 1.5,
        opacity: 1,
        force: false,
        label: 'Thinking',
      };
    case 'speaking':
    case 'interrupted':
      return {
        colors: AZURE,
        speed: 1.1,
        hoverIntensity: 0.6,
        wobble: 1,
        opacity: 1,
        force: true,
        label: 'Speaking',
      };
    case 'error':
      return {
        colors: MUTED,
        speed: 0.4,
        hoverIntensity: 0.12,
        wobble: 0.6,
        opacity: 0.75,
        force: false,
        label: 'Something went wrong',
      };
    default:
      return {
        colors: AZURE,
        speed: 0.4,
        hoverIntensity: 0.12,
        wobble: 1,
        opacity: 0.75,
        force: false,
        label: state === 'ended' ? 'Interview over' : 'Ready',
      };
  }
}

/**
 * The orb at the centre of the room. Listening follows the microphone, speaking follows the voice's word
 * boundaries; both arrive as refs so nothing re-renders at 60 fps. During the submit countdown a ring closes
 * around it (a number instead when the user prefers reduced motion).
 */
export function RoomOrb({
  state,
  micLevelRef,
  voiceLevelRef,
  countdown,
}: {
  state: RoomUiState;
  micLevelRef: RefObject<number>;
  voiceLevelRef: RefObject<number>;
  countdown: boolean;
}) {
  const reduced = useReducedMotion();
  const look = lookFor(state);
  const level = useRef(0);
  const stateRef = useRef(state);
  stateRef.current = state;

  // One level for the orb: the mic while listening, the voice while speaking, silence otherwise.
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const s = stateRef.current;
      level.current =
        s === 'listening' || s === 'awaitingSubmit'
          ? micLevelRef.current
          : s === 'speaking'
            ? voiceLevelRef.current
            : 0;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [micLevelRef, voiceLevelRef]);

  return (
    <div className="flex flex-col items-center">
      <div
        className="relative aspect-square w-[min(60vh,460px,100%)]"
        aria-hidden="true"
        data-testid="room-orb"
        data-state={state}
      >
        <Orb
          colors={look.colors}
          colorFade={0.6}
          speed={look.speed}
          hoverIntensity={look.hoverIntensity}
          wobble={look.wobble}
          opacity={look.opacity}
          forceHoverState={look.force}
          followCursor={false}
          clickPulse={false}
          paused={reduced}
          levelRef={level}
        />
        {countdown && !reduced && (
          <svg
            className="pointer-events-none absolute inset-0 size-full -rotate-90"
            viewBox="0 0 100 100"
          >
            <circle
              cx="50"
              cy="50"
              r="48"
              fill="none"
              stroke="rgb(92 184 255 / 0.15)"
              strokeWidth="0.8"
            />
            <circle
              cx="50"
              cy="50"
              r="48"
              fill="none"
              stroke="#5cb8ff"
              strokeWidth="1.2"
              strokeLinecap="round"
              pathLength={100}
              strokeDasharray="100"
              className="room-countdown-ring"
            />
          </svg>
        )}
      </div>
      <p
        aria-live="polite"
        data-testid="orb-state"
        className="mt-3 text-sm font-medium tracking-wide text-ash-300"
      >
        {look.label}
        {countdown && <span className="text-azure-light"> · sending your answer…</span>}
      </p>
    </div>
  );
}
