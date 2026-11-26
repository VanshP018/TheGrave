import { useEffect, useRef, useState, type RefObject } from 'react';

/** Threshold (0..1 of the scaled level) above which we call it "hearing you". */
const HEARD_AT = 0.08;

/**
 * A live microphone level bar. The width is written straight to the DOM from the level ref every frame, so it
 * costs no React renders; only the text ("We can hear you") re-renders, and only when it flips.
 */
export function LevelMeter({
  levelRef,
  active,
  label = 'Microphone level',
}: {
  levelRef: RefObject<number>;
  active: boolean;
  label?: string;
}) {
  const bar = useRef<HTMLDivElement>(null);
  const [heard, setHeard] = useState(false);

  useEffect(() => {
    if (!active) {
      if (bar.current) bar.current.style.transform = 'scaleX(0)';
      return undefined;
    }
    let raf = 0;
    let loudUntil = 0;
    let shown = false;
    const tick = (now: number) => {
      const level = Math.min(1, Math.max(0, levelRef.current));
      if (bar.current) bar.current.style.transform = `scaleX(${level.toFixed(3)})`;
      if (level > HEARD_AT) loudUntil = now + 600;
      const loud = now < loudUntil;
      if (loud !== shown) {
        shown = loud;
        setHeard(loud);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [active, levelRef]);

  return (
    <div>
      <div
        role="img"
        aria-label={label}
        data-testid="level-meter"
        className="h-2 w-full overflow-hidden rounded-full bg-white/[0.08]"
      >
        <div
          ref={bar}
          className="h-full origin-left rounded-full bg-gradient-to-r from-azure-deep via-azure to-azure-light"
          style={{ transform: 'scaleX(0)' }}
        />
      </div>
      <p aria-live="polite" className="mt-1.5 text-xs text-ash-400">
        {!active
          ? 'Waiting for the microphone'
          : heard
            ? 'We can hear you'
            : 'Say something to test it'}
      </p>
    </div>
  );
}
