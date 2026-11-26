import {
  INTERVIEW_ERROR_MESSAGES,
  parseGithubRepoUrl,
  type InterviewLevel,
  type InterviewListResponse,
} from '@thegrave/shared';
import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { ApiRequestError } from '../../lib/api';
import { isActive, useCreateInterview } from '../../lib/interviews';
import { useCreateSession } from '../../lib/interviewRoom';
import { useNow } from '../../lib/useNow';
import { btnPrimary, btnSecondary, card, focusRing, input } from '../ui';
import { LEVEL_LABEL, LEVELS, untilText } from './labels';

/** The server's reason a submit was refused, in the user's words. */
function submitError(err: unknown): string {
  if (err instanceof ApiRequestError) {
    if (err.status === 429) return 'Daily limit reached. Try again later.';
    if (err.status === 400) return 'Enter a public GitHub repository URL.';
    return err.body.message || INTERVIEW_ERROR_MESSAGES.INTERNAL;
  }
  return 'Could not reach the server. Try again.';
}

type Mode = 'live' | 'written';
const DURATIONS = [15, 25, 35] as const;

export function RepoForm({
  data,
  initial,
}: {
  data: InterviewListResponse | undefined;
  initial?: { url: string; level: InterviewLevel };
}) {
  const navigate = useNavigate();
  const create = useCreateInterview();
  const createSession = useCreateSession();
  const [minutes, setMinutes] = useState<(typeof DURATIONS)[number]>(25);
  const pending = create.isPending || createSession.isPending;
  const [url, setUrl] = useState(initial?.url ?? '');
  const [level, setLevel] = useState<InterviewLevel>(initial?.level ?? 'AUTO');
  const [error, setError] = useState<string | null>(null);
  const now = useNow(30_000);

  const active = data?.items.find((i) => isActive(i.status));
  const quota = data?.quota;
  const left = quota ? Math.max(0, quota.limit - quota.used) : null;
  const noCapacity = data?.capacity.available === false;
  const disabled = data !== undefined && !data.enabled;
  const blockedNote = disabled
    ? 'AI interviews are not set up on this server.'
    : left === 0
      ? `Daily limit reached${quota?.resetsAt ? ` · resets in ${untilText(quota.resetsAt, now, true)}` : ''}`
      : noCapacity
        ? `The AI has reached its limit for today${data?.capacity.retryAt ? ` · try again in ${untilText(data.capacity.retryAt, now, true)}` : ''}`
        : null;

  const validate = (value: string) => {
    const msg = parseGithubRepoUrl(value) ? null : 'Enter a public GitHub repository URL.';
    setError(msg);
    return msg === null;
  };

  /** The 409 body also names what is already running (not part of the shared ApiError type). */
  const conflict = (err: unknown) => {
    if (!(err instanceof ApiRequestError)) return null;
    const body = err.body as { activeId?: unknown; activeKind?: unknown };
    return typeof body.activeId === 'string'
      ? { id: body.activeId, session: body.activeKind === 'session' }
      : null;
  };

  const submit = (mode: Mode) => {
    if (!validate(url)) return;
    if (mode === 'written')
      create.mutate(
        { repoUrl: url.trim(), level },
        {
          onSuccess: ({ id }) => void navigate(`/interviews/${id}`),
          onError: (err) => {
            const c = conflict(err);
            if (c) void navigate(`/interviews/${c.id}`);
            else setError(submitError(err));
          },
        },
      );
    else
      createSession.mutate(
        { repoUrl: url.trim(), level, durationMin: minutes },
        {
          onSuccess: ({ id }) => void navigate(`/interviews/github/live/${id}`),
          onError: (err) => {
            const c = conflict(err);
            if (c)
              void navigate(c.session ? `/interviews/github/live/${c.id}` : `/interviews/${c.id}`);
            else setError(submitError(err));
          },
        },
      );
  };

  return (
    <form
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        submit('live');
      }}
      className={`${card} p-4 sm:p-5`}
      noValidate
    >
      <div className="flex flex-col gap-3 sm:flex-row">
        <div className="min-w-0 flex-1">
          <label htmlFor="repo-url" className="sr-only">
            GitHub repository URL
          </label>
          <input
            id="repo-url"
            type="text"
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            placeholder="https://github.com/you/project"
            value={url}
            disabled={disabled}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? 'repo-url-error' : undefined}
            onChange={(e) => {
              setUrl(e.target.value);
              if (error) setError(null);
            }}
            onBlur={() => url.trim() && validate(url)}
            className={`${input} disabled:opacity-50`}
          />
        </div>
      </div>
      {error && (
        <p id="repo-url-error" role="alert" className="mt-2 text-sm text-red-400">
          {error}
        </p>
      )}

      <fieldset className="mt-4 flex flex-wrap items-center gap-2" disabled={disabled}>
        <legend className="sr-only">Level</legend>
        <span aria-hidden className="mr-1 text-sm text-ash-300">
          Level
        </span>
        {LEVELS.map((l) => (
          <button
            key={l}
            type="button"
            aria-pressed={level === l}
            onClick={() => setLevel(l)}
            className={`h-9 cursor-pointer rounded-full px-4 text-sm transition-colors ${focusRing} ${
              level === l
                ? 'bg-azure/15 text-azure-light ring-1 ring-azure/40'
                : 'bg-white/[0.05] text-ash-300 hover:bg-white/[0.08] hover:text-ink'
            }`}
          >
            {LEVEL_LABEL[l]}
          </button>
        ))}
      </fieldset>

      {active ? (
        <div className="mt-5">
          <Link to={`/interviews/${active.id}`} className={`${btnPrimary} sm:min-w-44`}>
            Analysis in progress
          </Link>
        </div>
      ) : (
        <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
          <button
            type="submit"
            disabled={disabled || blockedNote !== null || pending}
            data-testid="start-live"
            className={`${btnPrimary} sm:min-w-44`}
          >
            {createSession.isPending ? 'Starting…' : 'Start live interview'}
          </button>
          <div className="flex items-center gap-2 text-sm text-ash-300">
            <label htmlFor="live-minutes">Length</label>
            <select
              id="live-minutes"
              value={minutes}
              disabled={disabled}
              onChange={(e) => setMinutes(Number(e.target.value) as (typeof DURATIONS)[number])}
              className="rounded-sm border border-ash-600 bg-ash-900 px-2 py-2 text-sm text-ink outline-none focus:border-azure"
            >
              {DURATIONS.map((m) => (
                <option key={m} value={m}>
                  {m} min
                </option>
              ))}
            </select>
          </div>
          <span aria-hidden className="hidden h-5 w-px bg-ash-700 sm:block" />
          <button
            type="button"
            onClick={() => submit('written')}
            disabled={disabled || blockedNote !== null || pending}
            className={btnSecondary}
          >
            {create.isPending ? 'Starting…' : 'Analyze · written questions'}
          </button>
        </div>
      )}

      <p className="mt-4 text-xs text-ash-400">
        {blockedNote ?? (
          <>
            Public repos only · we never run your code · live interviews use your microphone, typing
            works too
            {left !== null && quota && ` · ${left} of ${quota.limit} left today`}
          </>
        )}
      </p>
    </form>
  );
}
