import { INTERVIEW_ERROR_MESSAGES, type InterviewErrorCode } from '@thegrave/shared';
import { useState } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router';
import { AppShell } from '../components/AppShell';
import { DsaLiveRoom } from '../components/interviews/dsa/DsaLiveRoom';
import { GreenRoom } from '../components/interviews/room/GreenRoom';
import { btnSecondary, card, focusRing, PageHeader } from '../components/ui';
import { useMediaPermissions } from '../hooks/useMediaPermissions';
import { ApiRequestError } from '../lib/api';
import { useEndSession, useSession } from '../lib/interviewRoom';
import { useInterviewRoom } from '../stores/interviewRoom';

const BACK = '/interviews/dsa';

function Message({ children }: { children: React.ReactNode }) {
  return (
    <AppShell>
      <section className="mx-auto max-w-2xl px-4 py-16 text-center sm:px-6">
        <div className={`${card} p-6 text-ash-300`}>{children}</div>
        <Link to={BACK} className={`${btnSecondary} mt-6`}>
          Back to interviews
        </Link>
      </section>
    </AppShell>
  );
}

/**
 * The live DSA interview of one session: the green room (permissions and a sound check) and then the room itself.
 * What is shown follows the server's status; a finished interview shows its transcript.
 */
export default function DsaLiveInterviewPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const { data: session, error, isPending } = useSession(id);
  const media = useMediaPermissions();
  const dispatch = useInterviewRoom((s) => s.dispatch);
  const [entered, setEntered] = useState<{ textOnly: boolean } | null>(null);
  const end = useEndSession(id);

  const leave = () => void navigate(BACK);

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
  // A link to a GitHub interview that ended up here (for example from "you already have one open").
  if (session.kind !== 'DSA')
    return <Navigate to={`/interviews/github/live/${session.id}`} replace />;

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

  // In the room: kept even when the server flips to ENDED, so the closing words can finish.
  if (entered)
    return (
      <DsaLiveRoom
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
          <PageHeader eyebrow="DSA interview" title="This interview has ended">
            Your report is part of what comes after the interview. It is not shown here.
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
          <Link to={BACK} className={`${btnSecondary} mt-6`}>
            Back to interviews
          </Link>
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
        <Link to={BACK} className={`text-sm text-ash-300 hover:text-ink ${focusRing}`}>
          ← DSA Interview
        </Link>
        <div className="mt-4 max-w-2xl">
          <PageHeader eyebrow="Green room" title="Get ready for your interview">
            Check your microphone and speakers, and your camera if you want it on. Nothing is
            recorded or uploaded.
          </PageHeader>
        </div>
        <div className="mt-8">
          <GreenRoom
            session={session}
            analysis={undefined}
            media={media}
            onStart={start}
            starting={false}
            readyText="Your interviewer is ready. You will talk through one problem, then code it."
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
