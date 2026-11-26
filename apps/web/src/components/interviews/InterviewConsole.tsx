import { motion } from 'framer-motion';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { focusRing } from '../ui';
import Orb from './Orb';
import StarBorder from './StarBorder';

export interface ConsoleMode {
  id: string;
  title: string;
  /** One short line under the modes. */
  intro: string;
  /** The orb's three colours (main, highlight, deep) while this mode is selected. */
  colors: [string, string, string];
  /** Where Start goes; modes without one are not available yet. */
  to?: string;
}

/** "GitHub Project Interview" → "GitHub Project": the tabs have no room for the shared word. */
const short = (title: string) => title.replace(/ Interview$/, '');

/**
 * The interviewer: the voice orb (React Bits Orb), a tab row of modes with a sliding highlight
 * (framer-motion shared layout), one short line about the selected mode and Start (React Bits StarBorder:
 * a light that travels the button's edge). The orb eases to the mode's colours (inside its own frame loop, so
 * the page does no work during the fade) and wakes while Start is hovered.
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
          className="absolute inset-[-25%] rounded-full bg-[radial-gradient(circle,currentColor,transparent_65%)] opacity-20 transition-colors duration-1000 ease-out"
          style={{ color: mode.colors[0] }}
        />
        <Orb
          colors={mode.colors}
          colorFade={1}
          backgroundColor="#0a0a0a"
          forceHoverState={armed}
          hoverIntensity={0.6}
          clickPulse={false}
        />
      </div>

      <div
        role="radiogroup"
        aria-label="Interview mode"
        className="mt-10 flex max-w-full flex-wrap justify-center gap-1 rounded-3xl bg-white/[0.03] p-1 ring-1 ring-inset ring-white/[0.06] sm:rounded-full"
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
              className={`relative h-8 cursor-pointer rounded-full px-3.5 text-[13px] transition-colors ${focusRing} ${
                on ? 'text-ink' : 'text-ash-400 hover:text-ink'
              }`}
            >
              {on && (
                <motion.span
                  layoutId="interview-mode"
                  className="absolute inset-0 rounded-full bg-white/[0.09] ring-1 ring-inset ring-white/10"
                  transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                />
              )}
              <span className="relative">{short(m.title)}</span>
            </button>
          );
        })}
      </div>

      <p className="mt-5 text-sm text-ash-400" aria-live="polite">
        {mode.intro}
        {!live && <span className="text-ash-600"> · Coming soon</span>}
      </p>

      <div className="mt-8">
        {live ? (
          <StarBorder
            onClick={() => mode.to && void navigate(mode.to)}
            onPointerEnter={() => setArmed(true)}
            onPointerLeave={() => setArmed(false)}
            onFocus={() => setArmed(true)}
            onBlur={() => setArmed(false)}
            radius={999}
            color={mode.colors[1]}
            backgroundColor="#0f0f10"
            textColor="#f5f5f4"
            className={`px-8 py-3 text-sm font-medium tracking-wide ${focusRing}`}
          >
            Start interview
          </StarBorder>
        ) : (
          <button
            type="button"
            disabled
            className="cursor-not-allowed rounded-full px-8 py-3 text-sm font-medium tracking-wide text-ash-600 ring-1 ring-inset ring-white/[0.06]"
          >
            Start interview
          </button>
        )}
      </div>
    </section>
  );
}
