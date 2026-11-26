import { AppShell } from '../components/AppShell';
import { LobbyHeading, PracticeLayout } from '../components/play/PracticeLayout';
import { Lobby } from '../components/Lobby';
import { ArenaWheel } from '../components/play/ArenaWheel';
import { RoomPanel } from '../components/play/RoomPanel';
import { ProjectPracticeList } from '../components/project/ProjectPracticeList';
import { useRoom } from '../stores/room';

/**
 * Debug, formerly Programming (decision.md D-066, D-067, D-069): ranked matchmaking and private rooms on top, the practice
 * set below, laid out like the DSA page.
 */
export function ProjectsPage() {
  const inRoom = useRoom((st) => !!st.room);

  return (
    <AppShell wide>
      <PracticeLayout>
        <LobbyHeading
          eyebrow="Debug"
          title="Debug real"
          accent="codebases"
          sub="Each challenge is a small project with bugs planted in it. Read the reports, explore the files, and submit when the hidden tests should pass."
        />

        {/* Same matchmaking and rooms as DSA, against their own queue (decision.md D-067). */}
        <div className="mt-8">
          <Lobby />
          <div className="mt-4">
            <RoomPanel defaultMode="PROGRAMMING">
              {(rooms) => <ArenaWheel mode="PROGRAMMING" rooms={rooms} />}
            </RoomPanel>
          </div>
          <p className="mt-4 text-center text-xs text-white/40">
            {inRoom
              ? 'You’re in a private room: leave or close it to queue for ranked.'
              : 'Both players get the same buggy codebase · first to pass every hidden test wins · When few players are online you may be matched with a practice bot'}
          </p>
        </div>

        <ProjectPracticeList />
      </PracticeLayout>
    </AppShell>
  );
}
