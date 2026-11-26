import { DSA_DURATIONS, type DsaSessionCreateInput, type Language } from '@thegrave/shared';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { AppShell } from '../components/AppShell';
import { btnPrimary, card, focusRing, PageHeader } from '../components/ui';
import { ApiRequestError } from '../lib/api';
import { useCreateSession } from '../lib/interviewRoom';

type Level = DsaSessionCreateInput['level'];

const LEVELS: { id: Level; label: string; hint: string }[] = [
  { id: 'INTERN', label: 'Intern', hint: 'Easier problems' },
  { id: 'JUNIOR', label: 'New grad', hint: 'Easy to medium' },
  { id: 'MID', label: 'Mid-level', hint: 'Medium, some hard' },
  { id: 'SENIOR', label: 'Senior', hint: 'Medium to hard' },
];
const LANGUAGES: { id: Language; label: string }[] = [
  { id: 'python', label: 'Python 3' },
  { id: 'cpp', label: 'C++17' },
];

const STEPS = [
  'Allow your microphone (and camera if you like) so you can talk it through',
  'Your interviewer greets you, then puts a problem on screen',
  'Discuss your approach out loud, then code it in the editor',
  'Run as often as you like. Submit once, without seeing the result',
  'Your report arrives by email when the interview ends',
];

function Choice<T extends string | number>({
  label,
  value,
  options,
  onChange,
  testId,
}: {
  label: string;
  value: T;
  options: { id: T; label: string; hint?: string }[];
  onChange: (v: T) => void;
  testId: string;
}) {
  return (
    <fieldset>
      <legend className="text-sm font-medium text-ink">{label}</legend>
      <div
        role="radiogroup"
        aria-label={label}
        className="mt-2 flex flex-wrap gap-2"
        data-testid={testId}
      >
        {options.map((o) => (
          <button
            key={String(o.id)}
            type="button"
            role="radio"
            aria-checked={o.id === value}
            onClick={() => onChange(o.id)}
            className={`min-h-11 cursor-pointer rounded-lg border px-4 text-left text-sm transition-colors ${focusRing} ${
              o.id === value
                ? 'border-emerald-400/60 bg-emerald-400/10 text-ink'
                : 'border-ash-600 text-ash-300 hover:border-ash-400 hover:text-ink'
            }`}
          >
            <span className="block">{o.label}</span>
            {o.hint && <span className="block text-[11px] text-ash-400">{o.hint}</span>}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

function startError(err: unknown): string {
  if (err instanceof ApiRequestError) {
    if (err.status === 429)
      return 'You have reached today’s limit for interviews. Try again tomorrow.';
    if (err.status === 503)
      return err.message.includes('problems')
        ? 'No interview problems are available yet.'
        : 'The interviewer is unavailable right now. Try again later.';
    return err.message;
  }
  return 'Could not reach the server. Check your connection.';
}

/** DSA Interview setup: pick a level, a language and a length, then Start opens the green room. */
export function DsaInterviewPage() {
  const navigate = useNavigate();
  const create = useCreateSession();
  const [level, setLevel] = useState<Level>('MID');
  const [language, setLanguage] = useState<Language>('python');
  const [minutes, setMinutes] = useState<(typeof DSA_DURATIONS)[number]>(45);
  const [error, setError] = useState<string | null>(null);

  const start = () => {
    setError(null);
    create.mutate(
      { kind: 'DSA', level, language, durationMin: minutes },
      {
        onSuccess: ({ id }) => void navigate(`/interviews/dsa/live/${id}`),
        onError: (err) => {
          // An interview is already open: carry on with it instead of leaving the candidate stuck.
          const active =
            err instanceof ApiRequestError ? (err.body as { activeId?: unknown }).activeId : null;
          if (typeof active === 'string') void navigate(`/interviews/dsa/live/${active}`);
          else setError(startError(err));
        },
      },
    );
  };

  return (
    <AppShell>
      <section className="mx-auto max-w-6xl px-4 py-10 sm:px-6 sm:py-12">
        <Link to="/interviews" className={`text-sm text-ash-300 hover:text-ink ${focusRing}`}>
          ← GRAVE Interviews
        </Link>
        <div className="mt-4 max-w-2xl">
          <PageHeader eyebrow="DSA Interview" title="A timed coding round, reasoned out loud">
            One problem from our library. Your interviewer asks what a real one would: the brute
            force, the better idea, the edge cases, the complexity.
          </PageHeader>
        </div>

        <div className="mt-8 grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <form
            className={`${card} space-y-6 p-4 sm:p-6`}
            onSubmit={(e) => {
              e.preventDefault();
              start();
            }}
          >
            <Choice
              label="Level"
              value={level}
              options={LEVELS}
              onChange={setLevel}
              testId="dsa-level"
            />
            <Choice
              label="Language"
              value={language}
              options={LANGUAGES}
              onChange={setLanguage}
              testId="dsa-language"
            />
            <Choice
              label="Length"
              value={minutes}
              options={DSA_DURATIONS.map((m) => ({ id: m, label: `${m} min` }))}
              onChange={setMinutes}
              testId="dsa-length"
            />
            {error && (
              <p role="alert" data-testid="dsa-start-error" className="text-sm text-red-300">
                {error}
              </p>
            )}
            <button
              type="submit"
              data-testid="dsa-start"
              disabled={create.isPending}
              className={btnPrimary}
            >
              {create.isPending ? 'Setting up…' : 'Start interview'}
            </button>
          </form>

          <ol className={`${card} space-y-3 p-5 text-sm text-ash-300`}>
            {STEPS.map((t, i) => (
              <li key={t} className="flex items-start gap-3">
                <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-emerald-400/15 text-xs text-emerald-300">
                  {i + 1}
                </span>
                {t}
              </li>
            ))}
          </ol>
        </div>
      </section>
    </AppShell>
  );
}
