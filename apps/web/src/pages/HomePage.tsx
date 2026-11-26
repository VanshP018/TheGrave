import { useQuery } from '@tanstack/react-query';
import type { PublicUser } from '@thegrave/shared';
import { AppShell } from '../components/AppShell';
import { LobbyHeading, PracticeLayout } from '../components/play/PracticeLayout';
import { Lobby } from '../components/Lobby';
import { ArenaWheel } from '../components/play/ArenaWheel';
import { PracticeList } from '../components/play/PracticeList';
import { RoomPanel } from '../components/play/RoomPanel';
import { api } from '../lib/api';
import { useRoom } from '../stores/room';

/** The play page (decision.md D-064, D-065): ranked matchmaking and private rooms on top, practice below. */
export function HomePage() {
  // Fetched through the API (not just read from the store) so the 401 → refresh → retry path is exercised,
  // and refetched after every battle so the rating shown is current.
  const { data: me } = useQuery({ queryKey: ['me'], queryFn: () => api<PublicUser>('/me') });
  const inRoom = useRoom((s) => !!s.room);

  return (
    <AppShell wide>
      <PracticeLayout>
        <LobbyHeading
          eyebrow={`Welcome, ${me?.username ?? '…'}`}
          title="Choose your"
          accent="mode"
          sub="Spin the wheel, or pick a tile and dive in."
        />

        <Lobby />

        <div className="mt-4">
          <RoomPanel>{(rooms) => <ArenaWheel mode="DSA" rooms={rooms} />}</RoomPanel>
        </div>
        <p className="mt-4 text-center text-xs text-white/45">
          {inRoom
            ? 'You’re in a private room: leave or close it to queue for ranked.'
            : 'First fully accepted solution wins · ratings update the moment the match ends · When few players are online you may be matched with a practice bot'}
        </p>

        <PracticeList />
      </PracticeLayout>
    </AppShell>
  );
}
