import { useState } from 'react';
import { useNavigate } from 'react-router';
import { focusRing } from '../ui';
import Orb from './Orb';

export interface ConsoleMode {
  id: string;
  title: string;
  intro: string;
  /** The orb's three colours (main, highlight, deep) while this mode is selected. */
  colors: [string, string, string];
  /** Where Start goes; modes without one are not available yet. */
  to?: string;
}

/** "GitHub Project Interview" → "GitHub Project": the chips have no room for the shared word. */
const short = (title: string) => title.replace(/ Interview$/, '');

/**
 * The interviewer up top: the voice orb (React Bits Orb, a WebGL shader) over a soft glow (both in the selected mode's colours), a row of
 * interview modes to pick from and a Start button. The orb wakes up while Start is hovered or focused.
 */
export function InterviewConsole({ modes }: { modes: ConsoleMode[] }) {
  const navigate = useNavigate();
  const [selected, setSelected] = useState(modes[0]!.id);
  const [armed, setArmed] = useState(false);
  const mode = modes.find((m) => m.id === selected)!;
  const live = !!mode.to;

  return (
    <section
      aria-label="Start an interview"
      className="mx-auto flex max-w-3xl flex-col items-center"
    >
      <div className="relative aspect-square w-[min(72vw,300px)]">
        <div
          aria-hidden
          className="absolute inset-[-25%] rounded-full opacity-20 transition-[background] duration-700"
          style={{ background: `radial-gradient(circle, ${mode.colors[0]}, transparent 65%)` }}
        />
        <Orb
          colors={mode.colors}
          backgroundColor="#0a0a0a"
          forceHoverState={armed}
          hoverIntensity={0.6}
          clickPulse={false}
        />
      </div>

      <p className="mt-6 text-sm font-medium text-ink" aria-live="polite">
        {mode.title}
      </p>
      <p className="mt-1.5 max-w-md text-center text-sm leading-relaxed text-ash-300">
        {mode.intro}
      </p>

      <div
        role="radiogroup"
        aria-label="Interview mode"
        className="mt-8 flex max-w-full flex-wrap justify-center gap-2"
      >
        {modes.map((m) => {
          const on = m.id === selected;
          return (
            <button
              key={m.id}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => setSelected(m.id)}
              className={`inline-flex h-9 cursor-pointer items-center gap-2 rounded-full px-4 text-sm transition-colors ${focusRing} ${
                on
                  ? 'bg-white text-[#0a0a0a]'
                  : 'bg-white/[0.05] text-ash-300 ring-1 ring-inset ring-white/10 hover:bg-white/[0.09] hover:text-ink'
              }`}
            >
              {short(m.title)}
              {!m.to && (
                <span
                  className={`text-[10px] uppercase tracking-wider ${on ? 'text-[#0a0a0a]/50' : 'text-ash-400'}`}
                >
                  Soon
                </span>
              )}
            </button>
          );
        })}
      </div>

      <button
        type="button"
        disabled={!live}
        onClick={() => mode.to && void navigate(mode.to)}
        onPointerEnter={() => setArmed(true)}
        onPointerLeave={() => setArmed(false)}
        onFocus={() => setArmed(true)}
        onBlur={() => setArmed(false)}
        className={`mt-8 inline-flex min-h-12 items-center gap-2 rounded-full px-8 text-sm font-semibold transition ${focusRing} ${
          live
            ? 'cursor-pointer bg-azure text-hero-bg shadow-[0_0_40px_-8px_rgb(92_184_255/0.7)] hover:brightness-110 active:scale-[0.97]'
            : 'cursor-not-allowed bg-white/[0.06] text-ash-400'
        }`}
      >
        {live ? 'Start interview' : 'Coming soon'}
      </button>
    </section>
  );
}
