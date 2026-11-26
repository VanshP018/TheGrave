import { INTERVIEW_ERROR_MESSAGES, type InterviewErrorCode } from '@thegrave/shared';
import { useState } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router';
import { AppShell } from '../components/AppShell';
import { GreenRoom } from '../components/interviews/room/GreenRoom';
import { LiveRoom } from '../components/interviews/room/LiveRoom';
import { btnPrimary, btnSecondary, card, focusRing, PageHeader } from '../components/ui';
import { useMediaPermissions } from '../hooks/useMediaPermissions';
import { ApiRequestError } from '../lib/api';
import { useInterview } from '../lib/interviews';
import { useEndSession, useSession } from '../lib/interviewRoom';
import { useInterviewRoom } from '../stores/interviewRoom';

function Message({
  children,
  to = '/interviews/github',
}: {
  children: React.ReactNode;
  to?: string;
}) {
  return (
    <AppShell>
      <section className="mx-auto max-w-2xl px-4 py-16 text-center sm:px-6">
        <div className={`${card} p-6 text-ash-300`}>{children}</div>
        <Link to={to} className={`${btnSecondary} mt-6`}>
          Back to interviews
        </Link>
      </section>
    </AppShell>
  );
}

/**
 * The live interview of one session: green room while the repo is read and the devices are checked, then the
 * room itself. Status from the server decides what is shown; a finished interview shows its transcript.
 */
export default function GithubLiveInterviewPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const { data: session, error, isPending } = useSession(id);
  const media = useMediaPermissions();
  const dispatch = useInterviewRoom((s) => s.dispatch);
  const [entered, setEntered] = useState<{ textOnly: boolean } | null>(null);
  const end = useEndSession(id);
  const preparing = session?.status === 'PREPARING';
  const analysis = useInterview(session?.analysisId ?? '', !!session && preparing);

  const leave = () => void navigate('/interviews/github');

  if (isPending)
    return (
      <AppShell>
        <div className="min-h-[40vh]" aria-label="Loading interview" />
      </AppShell>
    );
  if (!session) {
    const missing = error instanceof ApiRequestError && error.status === 404;
    return (
      <Message>
        {missing ? 'That interview was not found.' : 'Couldn’t load this interview.'}
      </Message>
    );
  }

  // A DSA interview that was opened through a GitHub link.
  if (session.kind === 'DSA') return <Navigate to={`/interviews/dsa/live/${session.id}`} replace />;

  if (session.status === 'FAILED')
    return (
      <Message>
        <p role="alert" className="text-ink">
          {INTERVIEW_ERROR_MESSAGES[
            (session.errorCode as InterviewErrorCode | null) ?? 'INTERNAL'
          ] ?? INTERVIEW_ERROR_MESSAGES.INTERNAL}
        </p>
      </Message>
    );

  // In the room: the page keeps it even when the server flips to ENDED, so the closing words can finish.
  if (entered)
    return (
      <LiveRoom
        session={session}
        media={media}
        micAllowed={!entered.textOnly && media.status === 'granted'}
        onLeave={leave}
      />
    );

  if (session.status === 'ENDED' || session.status === 'DEBRIEFING' || session.status === 'DONE')
    return (
      <AppShell>
        <section className="mx-auto max-w-3xl px-4 py-10 sm:px-6 sm:py-12">
          <PageHeader eyebrow="Live interview" title={`${session.owner}/${session.repo}`}>
            This interview has ended.
          </PageHeader>
          <div className={`${card} mt-6 space-y-3 p-5`} data-testid="ended-transcript">
            {session.turns.length === 0 && (
              <p className="text-sm text-ash-400">Nothing was said.</p>
            )}
            {session.turns.map((t) => (
              <div key={`${t.role}-${t.position}`}>
                <p className="text-[11px] font-medium uppercase tracking-widest text-ash-400">
                  {t.role === 'INTERVIEWER' ? 'Grave' : 'You'}
                </p>
                <p className="text-sm leading-relaxed text-ink">{t.text}</p>
              </div>
            ))}
          </div>
          <div className="mt-6 flex flex-wrap gap-3">
            <Link to={`/interviews/${session.analysisId}`} className={btnPrimary}>
              See the written questions
            </Link>
            <Link to="/interviews/github" className={btnSecondary}>
              Back to interviews
            </Link>
          </div>
        </section>
      </AppShell>
    );

  const start = (textOnly: boolean) => {
    // Typing only: nothing needs the microphone or the camera, so let go of them.
    if (textOnly) media.stop();
    dispatch({
      type: 'hydrate',
      sessionId: session.id,
      turns: session.turns,
      phase: session.phase,
      ended: false,
    });
    if (textOnly) dispatch({ type: 'setInputMode', mode: 'text' });
    setEntered({ textOnly });
  };

  return (
    <AppShell>
      <section className="mx-auto max-w-6xl px-4 py-10 sm:px-6 sm:py-12">
        <Link
          to="/interviews/github"
          className={`text-sm text-ash-300 hover:text-ink ${focusRing}`}
        >
          ← GitHub Project Interview
        </Link>
        <div className="mt-4 max-w-2xl">
          <PageHeader eyebrow="Green room" title="Get ready for your interview">
            Check your microphone and speakers while Grave reads{' '}
            <span className="break-all">
              {session.owner}/{session.repo}
            </span>
            .
          </PageHeader>
        </div>
        <div className="mt-8">
          <GreenRoom
            session={session}
            analysis={analysis.data}
            media={media}
            onStart={start}
            starting={false}
            onLeave={() =>
              end.mutate('user', {
                onSettled: () => {
                  media.stop();
                  leave();
                },
              })
            }
          />
        </div>
      </section>
    </AppShell>
  );
}
