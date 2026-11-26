import { AppShell } from '../components/AppShell';
import ShinyText from '../components/interviews/ShinyText';
import { InterviewConsole, type ConsoleMode } from '../components/interviews/InterviewConsole';

/** Each mode gives the orb its own colour: azure, emerald, orange, violet, cyan, rose. */
const MODES: ConsoleMode[] = [
  {
    id: 'github',
    colors: ['#5cb8ff', '#a8dbff', '#2b7fd9'],
    title: 'GitHub Project Interview',
    intro: 'Questions drawn from your own repository.',
    to: '/interviews/github',
  },
  {
    id: 'dsa',
    colors: ['#34d399', '#a7f3d0', '#047857'],
    title: 'DSA Interview',
    intro: 'A timed coding round, reasoned out loud.',
    to: '/interviews/dsa',
  },
  {
    id: 'system-design',
    colors: ['#fb923c', '#fed7aa', '#c2410c'],
    title: 'System Design Interview',
    intro: 'Design a system, defend every trade-off.',
  },
  {
    id: 'behavioral',
    colors: ['#a78bfa', '#ddd6fe', '#5b21b6'],
    title: 'Behavioral Interview',
    intro: 'Real stories, sharp follow-ups.',
  },
  {
    id: 'mock',
    colors: ['#22d3ee', '#a5f3fc', '#0e7490'],
    title: 'AI Mock Interview',
    intro: 'A full interview, start to scorecard.',
  },
  {
    id: 'resume',
    colors: ['#fb7185', '#fecdd3', '#be123c'],
    title: 'Resume Interview',
    intro: 'Every line of your resume, questioned.',
  },
];

/** The Interviews page: a one-line title (React Bits ShinyText), then the interviewer, the modes and Start. */
export function InterviewsHubPage() {
  return (
    <AppShell>
      <section className="mx-auto max-w-6xl px-4 pb-16 pt-12 sm:px-6 sm:pt-16">
        <header className="flex flex-col items-center text-center">
          {/* Eyebrow between two hairlines, like a masthead. */}
          <p className="flex items-center gap-3 text-[11px] font-medium uppercase tracking-[0.35em] text-azure/90">
            <span aria-hidden className="h-px w-8 bg-gradient-to-r from-transparent to-azure/60" />
            GRAVE Interviews
            <span aria-hidden className="h-px w-8 bg-gradient-to-l from-transparent to-azure/60" />
          </p>
          <h1 className="mt-4 text-[clamp(2rem,4.4vw,3.25rem)] font-semibold leading-none tracking-[-0.045em]">
            <ShinyText
              text="The Interview Room"
              color="#9a9a9a"
              shineColor="#ffffff"
              speed={3.5}
              delay={1.5}
            />
          </h1>
          {/* Like a receptionist's line: calm, a little wry, with the "someone is coming" dots. */}
          <p className="mt-4 flex items-center gap-2 text-[15px] font-light text-ash-300">
            Take a seat. Your interviewer will be with you shortly
            <span aria-hidden className="flex items-end gap-[3px] pb-[3px]">
              {[0, 160, 320].map((d) => (
                <span
                  key={d}
                  className="h-1 w-1 rounded-full bg-azure/80 motion-safe:animate-pulse"
                  style={{ animationDelay: `${d}ms` }}
                />
              ))}
            </span>
          </p>
        </header>
        <div className="mt-10">
          <InterviewConsole modes={MODES} />
        </div>
      </section>
    </AppShell>
  );
}
