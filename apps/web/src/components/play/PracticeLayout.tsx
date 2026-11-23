import type { ComponentType, ReactNode, SVGProps } from 'react';
import { NavLink } from 'react-router';
import { Icon } from '../landing/icons';
import { focusRing } from '../ui';
import { BoltIcon, LayersIcon } from './icons';

/** Lucide's "bug" glyph (ISC). */
const BugIcon = (p: SVGProps<SVGSVGElement>) => (
  <Icon {...p}>
    <path d="m8 2 1.88 1.88M14.12 3.88 16 2M9 7.13v-1a3 3 0 1 1 6 0v1" />
    <path d="M12 20c-3.3 0-6-2.7-6-6v-3a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v3c0 3.3-2.7 6-6 6M12 20v-9" />
    <path d="M6.53 9C4.6 8.8 3 7.1 3 5M6 13H2M3 21c0-2.1 1.7-3.9 3.8-4M20.97 5c0 2.1-1.6 3.8-3.5 4M22 13h-4M17.2 17c2.1.1 3.8 1.9 3.8 4" />
  </Icon>
);

/** Lucide's "database" glyph (ISC). */
const DatabaseIcon = (p: SVGProps<SVGSVGElement>) => (
  <Icon {...p}>
    <ellipse cx="12" cy="5" rx="9" ry="3" />
    <path d="M3 5v14a9 3 0 0 0 18 0V5M3 12a9 3 0 0 0 18 0" />
  </Icon>
);

const SECTIONS: {
  /** No route yet: shown greyed out with a "Soon" tag. */
  to?: string;
  label: string;
  hint: string;
  icon: ComponentType<SVGProps<SVGSVGElement>>;
  /** Active marker and icon colour, matching the section's cards (DSA azure, Debug emerald). */
  accent?: { bar: string; icon: string };
}[] = [
  {
    to: '/play',
    label: 'DSA',
    hint: 'Algorithms, head to head',
    icon: BoltIcon,
    accent: { bar: 'bg-azure', icon: 'text-azure' },
  },
  {
    to: '/projects',
    label: 'Debug',
    hint: 'Fix a broken codebase',
    icon: BugIcon,
    accent: { bar: 'bg-emerald-400', icon: 'text-emerald-400' },
  },
  { label: 'System Design', hint: 'Architect at scale', icon: LayersIcon },
  { label: 'Database', hint: 'Queries and schemas', icon: DatabaseIcon },
];

/**
 * The Practice area (the navbar's "Practice" link): a left sidebar to switch between DSA and Debug, the
 * page in a centred column, and an empty right column kept for a future sidebar. Sections without a route
 * yet are listed greyed out as "Soon". Below xl the sidebar becomes a tab row of the live sections.
 */
export function PracticeLayout({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto max-w-[90rem] px-4 sm:px-6 xl:grid xl:grid-cols-[13rem_minmax(0,56rem)_13rem] xl:justify-center xl:gap-10">
      <aside className="hidden xl:block">
        <nav aria-label="Practice" className="sticky top-24 pt-12">
          <ul className="space-y-1">
            {SECTIONS.map(({ to, label, hint, icon: Glyph, accent }) => (
              <li key={label}>
                {!to ? (
                  <div
                    aria-disabled
                    title="Coming soon"
                    className="flex cursor-default items-center gap-3 rounded-xl px-3 py-2.5 text-ash-400"
                  >
                    <Glyph className="h-4 w-4 shrink-0 text-ash-600" />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2 text-sm font-medium">
                        {label}
                        <span className="rounded-full bg-white/[0.05] px-1.5 py-px text-[9px] font-semibold uppercase tracking-wider text-ash-400 ring-1 ring-inset ring-white/10">
                          Soon
                        </span>
                      </span>
                      <span className="block truncate text-xs text-ash-600">{hint}</span>
                    </span>
                  </div>
                ) : (
                  <NavLink
                    to={to}
                    className={({ isActive }) =>
                      `group relative flex items-center gap-3 rounded-xl px-3 py-2.5 transition-colors ${focusRing} ${
                        isActive
                          ? 'bg-white/[0.05] text-ink'
                          : 'text-ash-300 hover:bg-white/[0.03] hover:text-ink'
                      }`
                    }
                  >
                    {({ isActive }) => (
                      <>
                        {isActive && (
                          <span
                            aria-hidden
                            className={`absolute inset-y-2 left-0 w-0.5 rounded-full ${accent?.bar}`}
                          />
                        )}
                        <Glyph
                          className={`h-4 w-4 shrink-0 ${isActive ? accent?.icon : 'text-ash-400 group-hover:text-ash-300'}`}
                        />
                        <span className="min-w-0">
                          <span className="block text-sm font-medium">{label}</span>
                          <span className="block truncate text-xs text-ash-400">{hint}</span>
                        </span>
                      </>
                    )}
                  </NavLink>
                )}
              </li>
            ))}
          </ul>
        </nav>
      </aside>

      <section className="min-w-0 py-10 sm:py-12">
        <nav
          aria-label="Practice"
          className="mb-6 flex gap-1 rounded-full bg-white/[0.03] p-1 ring-1 ring-inset ring-white/[0.06] xl:hidden"
        >
          {SECTIONS.filter((x) => x.to).map(({ to, label, icon: Glyph }) => (
            <NavLink
              key={label}
              to={to!}
              className={({ isActive }) =>
                `flex h-9 flex-1 items-center justify-center gap-2 rounded-full text-sm transition-colors ${focusRing} ${
                  isActive ? 'bg-white/[0.09] text-ink' : 'text-ash-400 hover:text-ink'
                }`
              }
            >
              <Glyph className="h-4 w-4" />
              {label}
            </NavLink>
          ))}
        </nav>
        {children}
      </section>

      <div aria-hidden className="hidden xl:block" />
    </div>
  );
}
