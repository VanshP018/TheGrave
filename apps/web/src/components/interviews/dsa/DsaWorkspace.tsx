import type { InterviewRunView, Language, SessionView } from '@thegrave/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import { CodeEditor } from '../../battle/CodeEditor';
import { LANGUAGE_LABEL } from '../../battle/ProblemPanel';
import { SectionTitle, Statement } from '../../battle/Statement';
import { ApiRequestError } from '../../../lib/api';
import { dsaApi } from '../../../lib/interviewRoom';
import { btnPrimary, btnSecondary, card, focusRing } from '../../ui';

type RunResult = NonNullable<InterviewRunView['result']>;
type RunState =
  | { phase: 'idle' }
  | { phase: 'running' }
  | { phase: 'done'; result: RunResult }
  | { phase: 'error'; message: string };

const RUN_POLL_MS = 500;
const RUN_GIVE_UP_POLLS = 120;

const STATUS_TEXT: Record<RunResult['status'], string> = {
  OK: 'Ran',
  COMPILE_ERROR: 'Did not compile',
  RUNTIME_ERROR: 'Crashed while running',
  TIME_LIMIT: 'Ran out of time',
  MEMORY_LIMIT: 'Ran out of memory',
};

const draftKey = (id: string) => `grave:dsa:draft:${id}`;
const readDraft = (id: string): { language: Language; code: string } | null => {
  try {
    const raw = sessionStorage.getItem(draftKey(id));
    return raw ? (JSON.parse(raw) as { language: Language; code: string }) : null;
  } catch {
    return null;
  }
};
const writeDraft = (id: string, v: { language: Language; code: string }) => {
  try {
    sessionStorage.setItem(draftKey(id), JSON.stringify(v));
  } catch {
    /* private mode: the server still has the code from the last Run and turn */
  }
};

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function describeError(err: unknown): string {
  if (err instanceof ApiRequestError) {
    const code = (err.body as { code?: string }).code;
    if (code === 'RUN_LIMIT') return 'You have used all your runs for this interview.';
    if (code === 'EDITOR_LOCKED') return 'The interviewer has not opened the editor yet.';
    if (code === 'ALREADY_SUBMITTED') return 'You have already submitted your solution.';
    if (code === 'NOT_LIVE') return 'The interview is over.';
    if (err.status === 429) return 'Slow down a little, then run again.';
    if (err.status === 503) return 'The judge is busy. Try again in a few seconds.';
    return err.message;
  }
  return 'Could not reach the server. Check your connection.';
}

function Tab({
  id,
  active,
  onClick,
  children,
  dot,
}: {
  id: string;
  active: boolean;
  onClick: () => void;
  children: string;
  dot?: boolean;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      data-testid={id}
      onClick={onClick}
      className={`relative min-h-10 cursor-pointer rounded-t-lg px-4 text-sm transition-colors ${focusRing} ${
        active ? 'bg-ash-800 text-ink' : 'text-ash-300 hover:text-ink'
      }`}
    >
      {children}
      {dot && !active && (
        <span aria-hidden className="absolute right-2 top-2 size-1.5 rounded-full bg-azure" />
      )}
    </button>
  );
}

/**
 * The right half of the DSA room: the problem (once the interviewer has presented it) and the editor with Run and
 * a single Submit. Everything the server decides (the problem, whether the editor is open, whether a solution was
 * submitted, the line the interviewer pointed at) comes from the session; the code itself lives here and is read
 * by the voice loop through `codeRef`. Nothing on this panel says whether the code is correct.
 */
export function DsaWorkspace({
  session,
  codeRef,
}: {
  session: SessionView;
  codeRef: MutableRefObject<string>;
}) {
  const d = session.dsa!;
  const qc = useQueryClient();
  const refresh = useCallback(
    () => qc.invalidateQueries({ queryKey: ['interview-session', session.id] }),
    [qc, session.id],
  );

  const [tab, setTab] = useState<'problem' | 'code'>('problem');
  const [language, setLanguage] = useState<Language>(d.language);
  const [code, setCode] = useState<string | null>(null);
  const [stdin, setStdin] = useState<string | null>(null);
  const [run, setRun] = useState<RunState>({ phase: 'idle' });
  const [confirming, setConfirming] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState(d.highlights.length);
  const alive = useRef(true);
  useEffect(() => () => void (alive.current = false), []);

  const starter = d.problem?.starterCode[language] ?? '';
  const sample = d.problem?.samples[0]?.input ?? '';

  // The code starts as what the server has (a rejoin), then this tab's draft, then the starter code.
  useEffect(() => {
    if (code !== null || !d.problem) return;
    const draft = readDraft(session.id);
    if (draft && !d.code) setLanguage(draft.language);
    const initial = d.code ?? draft?.code ?? d.problem.starterCode[draft?.language ?? language];
    setCode(initial);
    codeRef.current = initial;
  }, [code, d.problem, d.code, language, session.id, codeRef]);

  useEffect(() => {
    if (stdin === null && d.problem) setStdin(sample);
  }, [stdin, d.problem, sample]);

  // Something new to look at: take the candidate there.
  const hadProblem = useRef(false);
  useEffect(() => {
    if (d.problem && !hadProblem.current) setTab('problem');
    hadProblem.current = !!d.problem;
  }, [d.problem]);
  const hadEditor = useRef(false);
  useEffect(() => {
    if (d.editorUnlocked && !hadEditor.current) setTab('code');
    hadEditor.current = d.editorUnlocked;
  }, [d.editorUnlocked]);

  const edit = (next: string) => {
    setCode(next);
    codeRef.current = next;
    setDismissed(d.highlights.length);
    writeDraft(session.id, { language, code: next });
  };

  const changeLanguage = (next: Language) => {
    if (next === language || !d.problem) return;
    const untouched = (code ?? '') === starter || (code ?? '').trim() === '';
    if (!untouched && !window.confirm('Switching language replaces your code. Continue?')) return;
    const fresh = d.problem.starterCode[next];
    setLanguage(next);
    setCode(fresh);
    codeRef.current = fresh;
    writeDraft(session.id, { language: next, code: fresh });
  };

  const locked = !d.editorUnlocked;
  const readOnly = locked || d.submitted;
  const mark = d.highlights.length > dismissed ? (d.highlights.at(-1)?.line ?? null) : null;

  const doRun = async () => {
    if (locked || run.phase === 'running' || code === null) return;
    setRun({ phase: 'running' });
    try {
      const { id } = await dsaApi.run(session.id, { language, code, stdin: stdin ?? '' });
      for (let i = 0; i < RUN_GIVE_UP_POLLS && alive.current; i++) {
        await sleep(RUN_POLL_MS);
        const v = await dsaApi.runResult(session.id, id);
        if (v.status === 'DONE' || v.status === 'FAILED') {
          if (alive.current)
            setRun(
              v.result
                ? { phase: 'done', result: v.result }
                : { phase: 'error', message: 'The run failed. Try again.' },
            );
          void refresh();
          return;
        }
      }
      if (alive.current) setRun({ phase: 'error', message: 'The run took too long. Try again.' });
    } catch (err) {
      if (alive.current) setRun({ phase: 'error', message: describeError(err) });
      void refresh();
    }
  };

  const doSubmit = async () => {
    if (code === null || submitting || d.submitted) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      await dsaApi.submit(session.id, { language, code });
      setConfirming(false);
    } catch (err) {
      setSubmitError(describeError(err));
    } finally {
      setSubmitting(false);
      void refresh();
    }
  };

  // Ctrl/⌘+Enter runs; there is deliberately no shortcut for the one-time Submit.
  const runRef = useRef(doRun);
  runRef.current = doRun;

  return (
    <section
      aria-label="Problem and code"
      data-testid="dsa-workspace"
      className="flex h-full min-h-0 flex-col rounded-xl border border-ash-700 bg-ash-900"
    >
      <div
        role="tablist"
        aria-label="Workspace"
        className="flex gap-1 border-b border-ash-700 px-2 pt-2"
      >
        <Tab
          id="dsa-tab-problem"
          active={tab === 'problem'}
          onClick={() => setTab('problem')}
          dot={!!d.problem}
        >
          Problem
        </Tab>
        <Tab
          id="dsa-tab-code"
          active={tab === 'code'}
          onClick={() => setTab('code')}
          dot={d.editorUnlocked}
        >
          Code
        </Tab>
        {d.submitted && (
          <span
            data-testid="dsa-submitted"
            className="ml-auto self-center pr-2 text-xs text-emerald-400"
          >
            Submitted ✓
          </span>
        )}
      </div>

      {tab === 'problem' && (
        <div
          role="tabpanel"
          className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-5"
          data-testid="dsa-problem"
        >
          {!d.problem ? (
            <p className="text-sm text-ash-300">
              Your interviewer will put the problem here when it is time. For now, just talk.
            </p>
          ) : (
            <>
              <h2 className="text-lg font-semibold tracking-tight text-ink">{d.problem.title}</h2>
              <p className="mt-1 text-xs uppercase tracking-widest text-ash-400">
                {d.problem.difficulty.toLowerCase()}
              </p>
              <div className="mt-3">
                <Statement markdown={d.problem.statement} />
              </div>
              {d.problem.samples.length > 0 && (
                <>
                  <SectionTitle>Examples</SectionTitle>
                  <div className="mt-3 space-y-3">
                    {d.problem.samples.map((s, i) => (
                      <div key={i} className="grid gap-2 sm:grid-cols-2">
                        <div>
                          <p className="text-[11px] uppercase tracking-widest text-ash-400">
                            Input
                          </p>
                          <pre className="mt-1 overflow-x-auto rounded-sm border border-ash-700 bg-ash-800 p-2 font-mono text-xs text-ink">
                            {s.input}
                          </pre>
                        </div>
                        <div>
                          <p className="text-[11px] uppercase tracking-widest text-ash-400">
                            Output
                          </p>
                          <pre className="mt-1 overflow-x-auto rounded-sm border border-ash-700 bg-ash-800 p-2 font-mono text-xs text-ink">
                            {s.expected}
                          </pre>
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </>
          )}
        </div>
      )}

      {tab === 'code' && (
        <div role="tabpanel" className="flex min-h-0 flex-1 flex-col" data-testid="dsa-code">
          <div className="flex flex-wrap items-center gap-2 border-b border-ash-700 px-3 py-2">
            <label className="flex items-center gap-2 text-xs text-ash-300">
              <span className="sr-only sm:not-sr-only">Language</span>
              <select
                value={language}
                disabled={!d.problem || readOnly}
                onChange={(e) => changeLanguage(e.target.value as Language)}
                className={`min-h-9 rounded-sm border border-ash-600 bg-ash-800 px-2 text-sm text-ink ${focusRing}`}
              >
                {(Object.keys(LANGUAGE_LABEL) as Language[]).map((l) => (
                  <option key={l} value={l}>
                    {LANGUAGE_LABEL[l]}
                  </option>
                ))}
              </select>
            </label>
            <span className="text-xs text-ash-400" data-testid="dsa-runs-left">
              {d.runsLeft} runs left
            </span>
            <div className="ml-auto flex items-center gap-2">
              <button
                type="button"
                data-testid="dsa-run"
                disabled={locked || run.phase === 'running' || code === null || d.runsLeft === 0}
                onClick={() => void runRef.current()}
                className={`${btnSecondary} !min-h-9`}
              >
                {run.phase === 'running' ? 'Running…' : 'Run'}
              </button>
              <button
                type="button"
                data-testid="dsa-submit"
                disabled={locked || d.submitted || code === null}
                onClick={() => setConfirming(true)}
                className={`${btnPrimary} !min-h-9`}
              >
                {d.submitted ? 'Submitted' : 'Submit'}
              </button>
            </div>
          </div>

          {locked && (
            <p
              data-testid="dsa-editor-locked"
              className="border-b border-ash-700 bg-ash-800 px-4 py-2 text-xs text-ash-300"
            >
              The editor opens when your interviewer asks you to start coding. Talk through your
              approach first.
            </p>
          )}

          {confirming && !d.submitted && (
            <div
              role="alertdialog"
              aria-label="Submit your solution"
              data-testid="dsa-submit-confirm"
              className={`${card} m-3 space-y-3 border-amber-400/40 p-4`}
            >
              <p className="text-sm font-medium text-ink">Submit your solution?</p>
              <p className="text-sm text-ash-300">
                You can submit only once, and you will not be told whether it passed. Your
                interviewer will not know either. The result is in your report after the interview.
              </p>
              {submitError && (
                <p role="alert" className="text-sm text-red-300">
                  {submitError}
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  data-testid="dsa-submit-final"
                  disabled={submitting}
                  onClick={() => void doSubmit()}
                  className={btnPrimary}
                >
                  {submitting ? 'Submitting…' : 'Submit final solution'}
                </button>
                <button type="button" onClick={() => setConfirming(false)} className={btnSecondary}>
                  Keep working
                </button>
              </div>
            </div>
          )}

          <div className="min-h-[260px] flex-1">
            {code === null ? (
              <p className="p-4 text-sm text-ash-400">
                Your starter code appears here once the problem is presented.
              </p>
            ) : (
              <CodeEditor
                language={language}
                value={code}
                onChange={edit}
                onRun={() => void runRef.current()}
                readOnly={readOnly}
                highlightLine={mark}
              />
            )}
          </div>

          <div className="space-y-2 border-t border-ash-700 p-3">
            <label
              className="block text-[11px] uppercase tracking-widest text-ash-400"
              htmlFor="dsa-stdin"
            >
              Input for Run
            </label>
            <textarea
              id="dsa-stdin"
              data-testid="dsa-stdin"
              value={stdin ?? ''}
              onChange={(e) => setStdin(e.target.value)}
              rows={3}
              spellCheck={false}
              disabled={locked}
              className={`w-full resize-y rounded-sm border border-ash-600 bg-ash-800 p-2 font-mono text-xs text-ink ${focusRing}`}
            />
            <div
              aria-live="polite"
              data-testid="dsa-output"
              className="max-h-52 overflow-y-auto text-sm"
            >
              {run.phase === 'idle' && (
                <p className="text-xs text-ash-400">
                  Run shows what your program prints for the input above. It does not check your
                  answer.
                </p>
              )}
              {run.phase === 'running' && <p className="text-ash-300">Running…</p>}
              {run.phase === 'error' && (
                <p role="alert" className="text-red-300">
                  {run.message}
                </p>
              )}
              {run.phase === 'done' && (
                <div className="space-y-2">
                  <p
                    className={run.result.status === 'OK' ? 'text-ash-300' : 'text-amber-300'}
                    data-testid="dsa-run-status"
                  >
                    {STATUS_TEXT[run.result.status]} · {run.result.timeMs} ms
                  </p>
                  {run.result.compileOutput && (
                    <pre className="whitespace-pre-wrap rounded-sm border border-ash-700 bg-ash-800 p-2 font-mono text-xs text-amber-200">
                      {run.result.compileOutput}
                    </pre>
                  )}
                  {run.result.stdout !== '' && (
                    <pre
                      data-testid="dsa-stdout"
                      className="whitespace-pre-wrap rounded-sm border border-ash-700 bg-ash-800 p-2 font-mono text-xs text-ink"
                    >
                      {run.result.stdout}
                    </pre>
                  )}
                  {run.result.stderr !== '' && (
                    <pre className="whitespace-pre-wrap rounded-sm border border-ash-700 bg-ash-800 p-2 font-mono text-xs text-red-300">
                      {run.result.stderr}
                    </pre>
                  )}
                  {run.result.stdout === '' &&
                    run.result.stderr === '' &&
                    !run.result.compileOutput && (
                      <p className="text-xs text-ash-400">Your program printed nothing.</p>
                    )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
