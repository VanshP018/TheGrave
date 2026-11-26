import type { TurnView } from '@thegrave/shared';
import { useEffect, useRef } from 'react';
import type { LiveTurn } from '../../../stores/interviewRoomReducer';

const MAX_CAPTION_CHARS = 240;

/**
 * What is being said: the interviewer's current sentence in white, the candidate's words as they are heard in
 * grey. A polite log region, so a screen reader follows the conversation without the live partial text
 * being re-announced word by word.
 */
export function Captions({
  turns,
  live,
  interim,
  on,
}: {
  turns: TurnView[];
  live: LiveTurn | null;
  interim: string;
  on: boolean;
}) {
  const lastTurn = turns[turns.length - 1];
  const interviewerText = live ? live.text : lastTurn?.role === 'INTERVIEWER' ? lastTurn.text : '';
  // A short reply shows whole; a long one shows its last two sentences (the full text is in the Transcript tab).
  const sentences = interviewerText
    .trim()
    .split(/(?<=[.!?])\s+/)
    .filter(Boolean);
  const shown =
    interviewerText.trim().length <= MAX_CAPTION_CHARS
      ? interviewerText.trim()
      : sentences.slice(-2).join(' ');
  const mine = interim || (lastTurn?.role === 'CANDIDATE' ? lastTurn.text : '');
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.scrollTo({ top: ref.current.scrollHeight });
  }, [shown, mine]);

  if (!on)
    return (
      <p className="min-h-16 text-center text-sm text-ash-400">
        Captions are off. Press C to turn them on.
      </p>
    );
  return (
    <div
      ref={ref}
      role="log"
      aria-live="polite"
      aria-label="Captions"
      data-testid="captions"
      className="mx-auto max-h-40 min-h-16 w-full max-w-2xl space-y-2 overflow-y-auto px-2 text-center"
    >
      {shown && (
        <p data-testid="caption-interviewer" className="text-lg font-light leading-snug text-ink">
          {shown}
        </p>
      )}
      {mine && (
        <p data-testid="caption-you" className="text-base leading-snug text-ash-300">
          <span className="sr-only">You: </span>
          {mine}
        </p>
      )}
    </div>
  );
}
