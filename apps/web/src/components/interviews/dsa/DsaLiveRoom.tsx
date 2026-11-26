import { DSA_PHASES, type SessionView } from '@thegrave/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useRef } from 'react';
import type { MediaPermissions } from '../../../hooks/useMediaPermissions';
import { LiveRoom } from '../room/LiveRoom';
import { DsaWorkspace } from './DsaWorkspace';

/** How long after a room change the server's session is read again: the turn's own write lands a moment later. */
const RECHECK_MS = 1200;

/**
 * The DSA interview: the same voice room as the GitHub interview, with the problem and the editor in place of the
 * repository browser. The editor's text is kept in a ref the voice loop reads when an answer is sent, so the
 * interviewer always sees the code the candidate is looking at.
 */
export function DsaLiveRoom({
  session,
  media,
  micAllowed,
  onLeave,
}: {
  session: SessionView;
  media: MediaPermissions;
  micAllowed: boolean;
  onLeave: () => void;
}) {
  const qc = useQueryClient();
  const codeRef = useRef('');
  const sessionId = session.id;

  const onDsa = useCallback(() => {
    const reload = () => void qc.invalidateQueries({ queryKey: ['interview-session', sessionId] });
    reload();
    setTimeout(reload, RECHECK_MS);
  }, [qc, sessionId]);

  return (
    <LiveRoom
      session={session}
      media={media}
      micAllowed={micAllowed}
      onLeave={onLeave}
      title="DSA interview"
      phases={DSA_PHASES}
      side={<DsaWorkspace session={session} codeRef={codeRef} />}
      getCode={() => codeRef.current || undefined}
      onDsa={onDsa}
      endedBody={
        <p className="mt-2 text-sm text-ash-300">
          Thanks for your time. Your interview is complete and your transcript is saved. You will
          not see a result here: how your code did is part of your report.
        </p>
      }
      endedLinks={<></>}
    />
  );
}
