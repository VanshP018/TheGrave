import { useQuery } from '@tanstack/react-query';
import type { LeaderboardPage, PublicUser } from '@thegrave/shared';
import type { ComponentType, ReactNode, SVGProps } from 'react';
import { Link, NavLink } from 'react-router';
import { api } from '../../lib/api';
import { useAuth } from '../../stores/auth';
import { Avatar } from '../Avatar';
import { Icon } from '../landing/icons';
import { focusRing } from '../ui';
import { BackdropProvider, BackdropSwitch, PixelBackdrop } from './PixelBackdrop';
import { pixel as t } from './skin';

type G = ComponentType<SVGProps<SVGSVGElement>>;

/** Lucide glyphs (ISC). */
const GamepadIcon: G = (p) => (
  <Icon {...p}>
    <path d="M6 11h4M8 9v4M15 12h.01M18 10h.01" />
    <path d="M17.32 5H6.68a4 4 0 0 0-3.98 3.59C2.6 9.42 2 14.46 2 16a3 3 0 0 0 3 3c1 0 1.5-.5 2-1l1.41-1.41A2 2 0 0 1 9.83 16h4.34a2 2 0 0 1 1.41.59L17 18c.5.5 1 1 2 1a3 3 0 0 0 3-3c0-1.55-.6-6.58-.68-7.26A4 4 0 0 0 17.32 5Z" />
  </Icon>
);
const BugIcon: G = (p) => (
  <Icon {...p}>
    <path d="m8 2 1.88 1.88M14.12 3.88 16 2M9 7.13v-1a3 3 0 1 1 6 0v1" />
    <path d="M12 20c-3.3 0-6-2.7-6-6v-3a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v3c0 3.3-2.7 6-6 6M12 20v-9" />
    <path d="M6.53 9C4.6 8.8 3 7.1 3 5M6 13H2M3 21c0-2.1 1.7-3.9 3.8-4M20.97 5c0 2.1-1.6 3.8-3.5 4M22 13h-4M17.2 17c2.1.1 3.8 1.9 3.8 4" />
  </Icon>
);
const MicIcon: G = (p) => (
  <Icon {...p}>
    <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
    <path d="M19 10v2a7 7 0 0 1-14 0v-2M12 19v3" />
  </Icon>
);
const TrophyIcon: G = (p) => (
  <Icon {...p}>
    <path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6M18 9h1.5a2.5 2.5 0 0 0 0-5H18M4 22h16" />
    <path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22M18 2H6v7a6 6 0 0 0 12 0V2Z" />
  </Icon>
);
const UserIcon: G = (p) => (
  <Icon {...p}>
    <path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2" />
    <circle cx="12" cy="7" r="4" />
  </Icon>
);

const LINKS: { to: string; label: string; icon: G; end?: boolean }[] = [
  { to: '/play', label: 'Play', icon: GamepadIcon },
  { to: '/projects', label: 'Debug', icon: BugIcon },
  { to: '/interviews', label: 'Interviews', icon: MicIcon },
  { to: '/leaderboard', label: 'Leaderboard', icon: TrophyIcon },
];

function Sidebar() {
  const user = useAuth((s) => s.user);
  return (
    <aside className="hidden xl:block">
      <nav aria-label="Lobby" className={`${t.panel} sticky top-24 flex flex-col gap-1.5 p-3`}>
        {LINKS.map(({ to, label, icon: Glyph }) => (
          <NavLink key={to} to={to} className={({ isActive }) => t.nav(isActive)}>
            <Glyph className="h-[18px] w-[18px] shrink-0" />
            {label}
          </NavLink>
        ))}
        {user && (
          <NavLink to={`/u/${user.username}`} className={({ isActive }) => t.nav(isActive)}>
            <UserIcon className="h-[18px] w-[18px] shrink-0" />
            Profile
          </NavLink>
        )}
        <BackdropSwitch />
      </nav>
    </aside>
  );
}

/** Below xl the sidebar becomes a scrolling glass tab row. */
function TabRow() {
  const user = useAuth((s) => s.user);
  const links = user
    ? [...LINKS, { to: `/u/${user.username}`, label: 'Profile', icon: UserIcon }]
    : LINKS;
  return (
    <nav aria-label="Lobby" className={`${t.panel} mb-6 flex gap-1 overflow-x-auto p-1 xl:hidden`}>
      {links.map(({ to, label, icon: Glyph }) => (
        <NavLink key={to} to={to} className={({ isActive }) => t.tab(isActive)}>
          <Glyph className="h-4 w-4" />
          {label}
        </NavLink>
      ))}
    </nav>
  );
}

/** The top of the global rating ladder, as a glass panel. */
function Standings() {
  const me = useAuth((s) => s.user);
  // The same query the play page refetches after every battle, so the rating is current.
  const { data: profile } = useQuery({ queryKey: ['me'], queryFn: () => api<PublicUser>('/me') });
  const { data } = useQuery({
    queryKey: ['lobby-standings'],
    queryFn: () => api<LeaderboardPage>('/leaderboard?scope=global&offset=0&limit=7'),
    staleTime: 30_000,
  });
  return (
    <section className={`${t.panel} p-5`} aria-label="Leaderboard">
      <div className="flex items-center justify-between">
        <h2 className="flex items-center gap-2 text-[15px] font-semibold text-white">
          <TrophyIcon className="h-4 w-4 text-amber-300" /> Leaderboard
        </h2>
        <Link
          to="/leaderboard"
          className={`rounded text-xs text-white/50 transition-colors hover:text-amber-300 ${focusRing}`}
        >
          View all →
        </Link>
      </div>
      <ol className="mt-4 space-y-1.5">
        {!data && <li className="py-6 text-center text-sm text-white/40">Loading…</li>}
        {data?.entries.length === 0 && (
          <li className="py-6 text-center text-sm text-white/40">No ranked players yet.</li>
        )}
        {data?.entries.map((e) => {
          const you = e.userId === me?.id;
          return (
            <li key={e.userId}>
              <Link to={`/u/${e.username}`} className={t.row(you)}>
                <span
                  className={`w-4 text-center text-xs font-semibold tabular-nums ${e.rank <= 3 ? 'text-amber-300' : 'text-white/40'}`}
                >
                  {e.rank}
                </span>
                <Avatar username={e.username} url={null} size={26} />
                <span className="min-w-0 flex-1 truncate text-sm text-white/90">{e.username}</span>
                <span className="font-mono text-xs tabular-nums text-white/70">
                  {e.rating}
                  {e.provisional ? '?' : ''}
                </span>
              </Link>
            </li>
          );
        })}
      </ol>
      {profile && (
        <div className={`${t.row(true)} mt-3 text-sm`}>
          <span className="flex-1 text-white/55">
            You
            {data?.me ? <span className="tabular-nums text-white/80"> · #{data.me.rank}</span> : ''}
          </span>
          <span className="font-mono tabular-nums text-white">{profile.rating}</span>
        </div>
      )}
    </section>
  );
}

/**
 * The lobby: a sidebar (frosted glass, or pixel) to move between Play, Debug, Interviews, Leaderboard and your profile, the
 * page in the middle, and the standings on the right. Below xl the sidebar is a tab row and the standings
 * drop under the page.
 */
export function PracticeLayout({ children }: { children: ReactNode }) {
  return (
    <BackdropProvider>
      <Shell>{children}</Shell>
    </BackdropProvider>
  );
}

/** The page heading, in the lobby's current look: a small label, the title with one accented word, a line below. */
export function LobbyHeading({
  eyebrow,
  title,
  accent,
  sub,
}: {
  eyebrow: ReactNode;
  title: string;
  accent: string;
  sub: string;
}) {
  return (
    <div className="mb-4 text-center">
      <h2 className={`${t.label} text-[11px] font-medium uppercase tracking-[0.35em]`}>
        {eyebrow}
      </h2>
      <h1
        className={`${t.display} mt-2 text-[clamp(1.75rem,4vw,2.75rem)] leading-tight text-white`}
      >
        {title} <span className={t.accentText}>{accent}</span>
      </h1>
      <p className="mx-auto mt-2 max-w-xl text-sm text-white/55">{sub}</p>
    </div>
  );
}

function Shell({ children }: { children: ReactNode }) {
  return (
    <div className="relative">
      <PixelBackdrop />
      <div className="relative mx-auto max-w-[96rem] px-4 pb-16 sm:px-6 xl:grid xl:grid-cols-[14.5rem_minmax(0,1fr)_19rem] xl:gap-8">
        <Sidebar />
        <section className="min-w-0 py-8 sm:py-10">
          <TabRow />
          {children}
        </section>
        <aside className="pb-10 xl:pb-0 xl:pt-10">
          <div className="xl:sticky xl:top-24">
            <Standings />
          </div>
        </aside>
      </div>
    </div>
  );
}
