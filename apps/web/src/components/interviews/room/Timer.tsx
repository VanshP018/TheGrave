import { useNow } from '../../../lib/useNow';

const clock = (sec: number) =>
  `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;

/** Time left, counting down from the server's last reading; turns amber for the last three minutes. */
export function Timer({
  remaining,
  fallbackSec,
}: {
  remaining: { sec: number; at: number } | null;
  /** Shown (not counting) until the server has started the clock. */
  fallbackSec: number;
}) {
  const now = useNow(1000);
  const left = remaining ? Math.max(0, remaining.sec - (now - remaining.at) / 1000) : fallbackSec;
  const low = left <= 180;
  return (
    <span
      role="timer"
      aria-label={`Time left ${clock(left)}`}
      className={`tabular-nums text-sm font-medium ${low ? 'text-amber-300' : 'text-ink'}`}
    >
      {clock(left)}
      {left === 0 && <span className="sr-only"> Time is up</span>}
    </span>
  );
}
