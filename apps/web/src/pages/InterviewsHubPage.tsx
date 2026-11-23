import { AppShell } from '../components/AppShell';
import { InterviewConsole, type ConsoleMode } from '../components/interviews/InterviewConsole';

/** Each mode gives the orb its own colour: azure, emerald, orange, violet, cyan, rose. */
const MODES: ConsoleMode[] = [
  {
    id: 'github',
    colors: ['#5cb8ff', '#a8dbff', '#2b7fd9'],
    title: 'GitHub Project Interview',
    intro:
      'Paste a public repository and get the questions an interviewer would ask after actually reading your code.',
    to: '/interviews/github',
  },
  {
    id: 'dsa',
    colors: ['#34d399', '#a7f3d0', '#047857'],
    title: 'DSA Interview',
    intro:
      'A live, timed coding round with an AI interviewer that asks for your approach before you type a line.',
  },
  {
    id: 'system-design',
    colors: ['#fb923c', '#fed7aa', '#c2410c'],
    title: 'System Design Interview',
    intro:
      'Design a real system while the interviewer pushes on scale, trade-offs and failure modes.',
  },
  {
    id: 'behavioral',
    colors: ['#a78bfa', '#ddd6fe', '#5b21b6'],
    title: 'Behavioral Interview',
    intro:
      'Practise the "tell me about a time…" round with follow-ups that dig into what you personally did.',
  },
  {
    id: 'mock',
    colors: ['#22d3ee', '#a5f3fc', '#0e7490'],
    title: 'AI Mock Interview',
    intro:
      'A full interview with an AI interviewer built for the job: it asks, listens, follows up and scores you.',
  },
  {
    id: 'resume',
    colors: ['#fb7185', '#fecdd3', '#be123c'],
    title: 'Resume Interview',
    intro:
      'Upload your resume and get grilled on it: every claim, project and metric is fair game.',
  },
];

/** The Interviews page: a one-line title, then the interviewer, the modes and Start. */
export function InterviewsHubPage() {
  return (
    <AppShell>
      <section className="mx-auto max-w-6xl px-4 pb-16 pt-12 sm:px-6 sm:pt-16">
        <h1 className="text-center text-[clamp(1.5rem,3.2vw,2.25rem)] font-semibold tracking-[-0.03em] text-ink">
          Practise with your AI interviewer
        </h1>
        <div className="mt-10">
          <InterviewConsole modes={MODES} />
        </div>
      </section>
    </AppShell>
  );
}
