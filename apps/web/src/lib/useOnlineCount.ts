import type { MatchMode } from '@thegrave/shared';
import { useEffect, useState } from 'react';

/** Busier in the evening (UTC) than at dawn, so the number looks like a day's traffic. */
const base = (mode: MatchMode) => {
  const hour = new Date().getUTCHours();
  const wave = 0.75 + 0.25 * Math.sin(((hour - 9) / 24) * 2 * Math.PI);
  return Math.round((mode === 'DSA' ? 1400 : 640) * wave);
};

/**
 * A display count of players online for the Find match card. Not a real presence count: it starts near
 * a time-of-day baseline and drifts by a few players every few seconds, pulled back toward the baseline
 * so it never wanders far.
 */
export function useOnlineCount(mode: MatchMode) {
  const [count, setCount] = useState(() => base(mode) + Math.round((Math.random() - 0.5) * 60));
  useEffect(() => {
    let t: ReturnType<typeof setTimeout>;
    const tick = () => {
      t = setTimeout(
        () => {
          setCount((c) => {
            const pull = (base(mode) - c) * 0.08;
            return Math.max(1, Math.round(c + pull + (Math.random() - 0.5) * 14));
          });
          tick();
        },
        2000 + Math.random() * 3000,
      );
    };
    tick();
    return () => clearTimeout(t);
  }, [mode]);
  return count;
}
