import { type Ack, type MatchMode } from '@thegrave/shared';
import { serverNow } from '../lib/clock';
import { getSocket } from '../lib/socket';
import { useNow } from '../lib/useNow';
import { useOnlineCount } from '../lib/useOnlineCount';
import { useAuth } from '../stores/auth';
import { useLobby } from '../stores/lobby';
import { useRoom } from '../stores/room';

const emitAck = <T extends object>(fn: (ack: (r: Ack<T>) => void) => void) =>
  new Promise<Ack<T>>((resolve) => fn(resolve));

/** Queue notices (e.g. why a search could not start). The ready check itself lives in {@link FindMatchCard}. */
export function Lobby() {
  const notice = useLobby((s) => s.notice);
  if (!notice) return null;
  return (
    <p className="mb-4 rounded-xl bg-white/[0.04] px-5 py-3 text-sm text-ash-300" role="status">
      {notice}
    </p>
  );
}

/**
 * Everything about one mode's ranked queue (decision.md D-064, D-067): connection, the display count of
 * players online, searching and its timer, the ready check, and the actions. The arena wheel's centre
 * card is drawn from this.
 */
export function useRankedQueue(mode: MatchMode) {
  const { connected, status, mode: queueMode, joinedAt, match, set } = useLobby();
  const me = useAuth((s) => s.user?.id);
  const inRoom = useRoom((s) => !!s.room);
  const online = useOnlineCount(mode);
  useNow();
  const mine = queueMode === mode;
  const searching = status === 'queued' && mine;
  const taken = status !== 'idle' && status !== 'confirmed';
  const waited = joinedAt ? Math.max(0, Math.floor((serverNow() - joinedAt) / 1000)) : 0;
  const found =
    (mine && status !== 'idle' && status !== 'confirmed' && status !== 'queued' && match) || null;
  const remaining = match ? Math.max(0, Math.ceil((match.expiresAt - serverNow()) / 1000)) : 0;
  const iAccepted = !!(me && match?.accepted.includes(me));

  const join = async () => {
    const res = await emitAck<{ joinedAt: number }>((ack) =>
      getSocket().emit('queue:join', { mode }, ack),
    );
    if (!res.ok) set({ notice: res.message });
  };
  const leave = () => emitAck((ack) => getSocket().emit('queue:leave', ack));
  const respond = (accept: boolean) =>
    match &&
    emitAck((ack) =>
      getSocket().emit(accept ? 'match:accept' : 'match:decline', { matchId: match.id }, ack),
    );

  return {
    connected,
    online,
    searching,
    waited,
    /** Busy in some queue or ready check (this mode's or the other's). */
    taken,
    /** That queue is the other mode's. */
    elsewhere: taken && !mine,
    queueMode,
    inRoom,
    found,
    remaining,
    iAccepted,
    join,
    leave,
    respond,
  };
}
