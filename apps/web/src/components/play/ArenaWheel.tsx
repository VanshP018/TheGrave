import { ROOM_CODE_LENGTH, type MatchMode } from '@thegrave/shared';
import {
  animate,
  AnimatePresence,
  motion,
  useMotionValue,
  useMotionValueEvent,
  useReducedMotion,
} from 'framer-motion';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useRankedQueue } from '../Lobby';
import { Dot } from './ModeCard';
import type { RoomActions } from './RoomPanel';
import { pixel as tk } from './skin';

/** Faint line art engraved into a tile, like the Find match and Create room cards had. */
type Etch = 'arena' | 'code' | 'rooms' | 'bolt' | 'flag' | 'clock' | 'bigo' | 'skull' | 'dice';

const ETCH: Record<Etch, ReactNode> = {
  arena: (
    <>
      <circle cx="50" cy="50" r="40" />
      <circle cx="50" cy="50" r="24" />
      <circle cx="50" cy="50" r="6" />
      <path d="M50 2v20M50 78v20M2 50h20M78 50h20" />
    </>
  ),
  code: <path d="M34 22 8 50l26 28M66 22l26 28-26 28M58 12 42 88" />,
  rooms: (
    <>
      <rect x="6" y="18" width="52" height="52" rx="12" />
      <rect x="42" y="34" width="52" height="52" rx="12" />
    </>
  ),
  bolt: <path d="M56 4 14 58h32l-6 38 46-58H54l2-34Z" />,
  flag: <path d="M22 96V6m0 4c20-10 36 10 60 0v40c-24 10-40-10-60 0" />,
  clock: (
    <>
      <circle cx="50" cy="56" r="38" />
      <path d="M50 56V32M50 56l18 12M40 6h20M50 6v12" />
    </>
  ),
  bigo: (
    <>
      <circle cx="30" cy="50" r="22" />
      <path d="M62 24c-10 8-10 44 0 52M84 24c10 8 10 44 0 52M70 40v20m0 0c0-14 12-14 12 0v6" />
    </>
  ),
  skull: (
    <>
      <path d="M50 8C28 8 14 24 14 44c0 14 8 22 16 26v16h40V70c8-4 16-12 16-26C86 24 72 8 50 8Z" />
      <circle cx="36" cy="44" r="8" />
      <circle cx="64" cy="44" r="8" />
      <path d="M42 86v-8M58 86v-8" />
    </>
  ),
  dice: (
    <>
      <rect x="12" y="12" width="76" height="76" rx="16" />
      <circle cx="32" cy="32" r="5" />
      <circle cx="68" cy="32" r="5" />
      <circle cx="50" cy="50" r="5" />
      <circle cx="32" cy="68" r="5" />
      <circle cx="68" cy="68" r="5" />
    </>
  ),
};

interface Tile {
  id: string;
  name: string;
  /** Three or four words under the name. */
  blurb: string;
  /** The tile's colour: `c` for edges and glow, `deep` for the slab. */
  c: string;
  deep: string;
  etch: Etch;
  /** Tiles that work today; the rest are coming soon. */
  live?: 'ranked' | 'room';
}

const tilesFor = (mode: MatchMode): Tile[] => [
  mode === 'DSA'
    ? {
        id: 'ranked',
        name: 'Ranked 1v1',
        blurb: 'Rated duel, live now',
        c: '#ff7a59',
        deep: '#7a2a16',
        etch: 'arena',
        live: 'ranked',
      }
    : {
        id: 'ranked',
        name: 'Ranked debugging',
        blurb: 'Fix it first, win',
        c: '#34d399',
        deep: '#1f6b4c',
        etch: 'code',
        live: 'ranked',
      },
  {
    id: 'room',
    name: 'Private Room',
    blurb: 'Challenge a friend',
    c: '#fcd34d',
    deep: '#7a5806',
    etch: 'rooms',
    live: 'room',
  },
  {
    id: 'blitz',
    name: 'Blitz',
    blurb: 'Five-minute sprint',
    c: '#fb923c',
    deep: '#7c3a0a',
    etch: 'bolt',
  },
  {
    id: 'golf',
    name: 'Code Golf',
    blurb: 'Shortest code wins',
    c: '#4ade80',
    deep: '#166534',
    etch: 'flag',
  },
  {
    id: 'speed',
    name: 'Speed Run',
    blurb: 'Solve as many',
    c: '#2dd4bf',
    deep: '#115e59',
    etch: 'clock',
  },
  {
    id: 'complexity',
    name: 'Guess Complexity',
    blurb: 'Predict the Big-O',
    c: '#a78bfa',
    deep: '#4c1d95',
    etch: 'bigo',
  },
  {
    id: 'sudden',
    name: 'Sudden Death',
    blurb: 'One miss, you’re out',
    c: '#f43f5e',
    deep: '#7f1d2d',
    etch: 'skull',
  },
  {
    id: 'mayhem',
    name: 'Random Mayhem',
    blurb: 'Every mode, shuffled',
    c: '#f472b6',
    deep: '#831843',
    etch: 'dice',
  },
];

const N = 8;
const STEP = 360 / N;

/** A point on a circle around the wheel's centre (200, 200), `deg` clockwise from the top. */
const at = (r: number, deg: number) => {
  const a = (deg * Math.PI) / 180;
  return [200 + r * Math.sin(a), 200 - r * Math.cos(a)] as const;
};
const pt = (r: number, deg: number) =>
  at(r, deg)
    .map((n) => n.toFixed(2))
    .join(' ');

/** One tile of the ring: an annular sector with a small gap either side. */
const sector = (i: number, outer = 192, inner = 104, gap = 1) => {
  const a0 = i * STEP - STEP / 2 + gap;
  const a1 = i * STEP + STEP / 2 - gap;
  return `M${pt(outer, a0)}A${outer} ${outer} 0 0 1 ${pt(outer, a1)}L${pt(inner, a1)}A${inner} ${inner} 0 0 0 ${pt(inner, a0)}Z`;
};

/** Which tile sits under the pointer for a given wheel rotation. */
const under = (rotation: number) => ((Math.round(-rotation / STEP) % N) + N) % N;

const FADE_X = 'linear-gradient(90deg, transparent 0, #000 16%, #000 84%, transparent 100%)';
const FADE_Y = 'linear-gradient(180deg, #000 0, #000 58%, transparent 97%)';

/**
 * The arena wheel (decision.md D-064, D-065): ranked matchmaking, private rooms and the coming game modes
 * as flat pixel tiles on the top half of a wheel. The tile under the pointer is the one the card below
 * acts on: Find match (then the search and the ready check) for ranked, Create room or a code for rooms,
 * and "coming soon" for the rest. Spin coasts to a random tile and the pointer flicks as tiles pass. The
 * wheel is drawn straight onto the page (no panel behind it) and fades out at the sides and bottom so it
 * blends into the backdrop. While searching or in a ready check it is held on the ranked tile.
 */
export function ArenaWheel({ mode, rooms }: { mode: MatchMode; rooms: RoomActions }) {
  const tiles = tilesFor(mode);
  const reduce = !!useReducedMotion();
  const q = useRankedQueue(mode);
  const locked = q.searching || !!q.found;

  const rotate = useMotionValue(0);
  const flick = useMotionValue(0);
  const [live, setLive] = useState(0);
  const [spinning, setSpinning] = useState(false);
  const last = useRef(0);

  useMotionValueEvent(rotate, 'change', (v) => {
    const i = under(v);
    if (i === last.current) return;
    last.current = i;
    setLive(i);
    if (!reduce) void animate(flick, [-14, 0], { duration: 0.22, ease: 'easeOut' });
  });

  const turnTo = (target: number, laps: number) => {
    const from = rotate.get();
    let delta = (((-target * STEP - from) % 360) + 360) % 360;
    if (laps === 0 && delta > 180) delta -= 360;
    if (reduce) {
      rotate.set(from + delta);
      return;
    }
    setSpinning(true);
    void animate(rotate, from + delta + laps * 360, {
      duration: laps ? 4.2 : 0.6,
      ease: laps ? [0.08, 0.7, 0.1, 1] : [0.3, 0.8, 0.3, 1],
      onComplete: () => setSpinning(false),
    });
  };

  // A search or ready check started (here or elsewhere): bring the ranked tile under the pointer.
  useEffect(() => {
    if (locked && live !== 0 && !spinning) turnTo(0, 0);
  }, [locked]);

  const spin = () => {
    let target = Math.floor(Math.random() * (N - 1));
    if (target >= live) target += 1;
    turnTo(target, 4);
  };

  const tile = tiles[live]!;
  const busy = spinning || locked;

  return (
    <div>
      <div className="relative mx-auto aspect-[2/1.02] w-full max-w-[800px]">
        <div className="absolute inset-0" style={{ maskImage: FADE_X, WebkitMaskImage: FADE_X }}>
          <div className="absolute inset-0" style={{ maskImage: FADE_Y, WebkitMaskImage: FADE_Y }}>
            <div className="absolute inset-x-0 top-[4%] aspect-square">
              {/* The turning ring of tiles, drawn straight onto the page. */}
              <motion.div aria-hidden className="absolute inset-0" style={{ rotate }}>
                <svg viewBox="0 0 400 400" className="absolute inset-0 h-full w-full">
                  {tiles.map((t, i) => {
                    const on = i === live;
                    return (
                      <path
                        key={t.id}
                        d={sector(i)}
                        fill={on ? t.deep : '#0d0a1f'}
                        stroke={on ? t.c : '#3a2f85'}
                        strokeWidth={on ? 4 : 3}
                        shapeRendering="crispEdges"
                      />
                    );
                  })}
                </svg>
                {tiles.map((t, i) => {
                  const on = i === live;
                  return (
                    <div
                      key={t.id}
                      className="absolute inset-0"
                      style={{ rotate: `${i * STEP}deg` }}
                    >
                      <div className="absolute left-1/2 top-[6%] flex w-[22%] -translate-x-1/2 flex-col items-center text-center">
                        <svg
                          viewBox="0 0 100 100"
                          fill="none"
                          stroke={t.c}
                          strokeWidth="6"
                          strokeLinecap="square"
                          strokeLinejoin="miter"
                          shapeRendering="crispEdges"
                          className="aspect-square w-[34%]"
                          style={{ opacity: on ? 1 : 0.6 }}
                        >
                          {ETCH[t.etch]}
                        </svg>
                        <span
                          className={`font-pixel mt-[6%] text-[clamp(8.5px,1.3vw,12.5px)] font-semibold uppercase leading-tight ${
                            on ? 'text-white' : 'text-white/60'
                          }`}
                        >
                          {t.name}
                        </span>
                        <span className="font-pixel mt-0.5 inline-flex items-center gap-1 text-[clamp(6px,0.85vw,8.5px)] uppercase tracking-wider text-white/45">
                          <span
                            className="h-1 w-1"
                            style={{ background: t.live ? t.c : 'rgb(255 255 255 / 0.25)' }}
                          />
                          {t.live ? 'Live' : 'Soon'}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </motion.div>

              {/* The hub: just an outline, so the backdrop shows through. */}
              <div
                aria-hidden
                className="absolute inset-[25%] rounded-full border-[4px] border-[#7c6cf0]"
              />
            </div>
          </div>
        </div>

        {/* Pointer: a pixel notch that flicks as tiles pass. */}
        <motion.svg
          aria-hidden
          viewBox="0 0 24 30"
          className="absolute left-1/2 top-0 z-10 h-[7%] w-auto -translate-x-1/2"
          style={{ rotate: flick, transformOrigin: '50% 15%' }}
          shapeRendering="crispEdges"
        >
          <path
            d="M12 29 2 7a10 10 0 0 1 20 0Z"
            fill={tk.pointer}
            stroke="#06031a"
            strokeWidth="2"
          />
        </motion.svg>

        {/* Spin, in the hub. */}
        <div className="absolute inset-x-0 bottom-[3%] z-10 flex justify-center">
          <button
            type="button"
            onClick={spin}
            disabled={busy}
            className={`${tk.cta} h-11 gap-2 px-7`}
          >
            <svg
              viewBox="0 0 24 24"
              className={`h-4 w-4 ${spinning ? 'motion-safe:animate-spin' : ''}`}
              fill="none"
              stroke="currentColor"
              strokeWidth="3"
              strokeLinecap="square"
              aria-hidden
            >
              <path d="M21 12a9 9 0 1 1-3-6.7L21 8M21 3v5h-5" />
            </svg>
            {spinning ? 'Spinning…' : 'Spin'}
          </button>
        </div>
      </div>

      {/* What the selected tile does. */}
      <div className={`${tk.panel} relative mx-auto mt-2 w-[min(100%,440px)] p-5 text-center`}>
        <p className={`${tk.label} mb-2 text-[10px] uppercase tracking-[0.3em]`}>
          On top of the wheel
        </p>
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.div
            key={tile.id + (q.found ? '-found' : q.searching ? '-search' : '')}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: spinning ? 0.08 : 0.22 }}
          >
            <CardBody tile={tile} mode={mode} q={q} rooms={rooms} />
          </motion.div>
        </AnimatePresence>
      </div>

      {/* Every tile as a chip: pick one to turn the wheel to it. */}
      <div
        role="radiogroup"
        aria-label="Arena mode"
        className="mt-5 flex flex-wrap justify-center gap-2"
      >
        {tiles.map((t, i) => {
          const on = i === live;
          return (
            <button
              key={t.id}
              type="button"
              role="radio"
              aria-checked={on}
              disabled={busy}
              onClick={() => turnTo(i, 0)}
              className={tk.chip(on)}
            >
              <span
                className="h-1.5 w-1.5"
                style={{ background: t.live ? t.c : 'rgb(255 255 255 / 0.25)' }}
              />
              {t.name}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** The centre card's contents for the selected tile. */
function CardBody({
  tile,
  mode,
  q,
  rooms,
}: {
  tile: Tile;
  mode: MatchMode;
  q: ReturnType<typeof useRankedQueue>;
  rooms: RoomActions;
}) {
  const cta = tk.cta;
  const ghost = tk.ghost;
  const head = (sub: ReactNode) => (
    <>
      <p className="text-lg font-semibold tracking-tight text-white">{tile.name}</p>
      <p className="mt-1 text-xs leading-snug text-ash-400">{sub}</p>
    </>
  );

  if (tile.live === 'ranked') {
    if (q.found)
      return (
        <div role="dialog" aria-label="Match found">
          <p className="inline-flex items-center gap-2 text-xs font-medium text-[#9ca3b5]">
            <Dot ping /> Match found
          </p>
          <p className="mt-2 text-xl font-bold tracking-tight text-white">
            {q.found.opponent.username}{' '}
            <span className="font-mono text-sm font-medium text-ash-300">
              {q.found.opponent.rating}
            </span>
          </p>
          <p className="mt-1 text-xs text-ash-400">
            {q.iAccepted ? 'Waiting for your opponent…' : 'Accept to start.'}{' '}
            <span className="font-mono tabular-nums">{q.remaining}s</span>
          </p>
          <div className="mx-auto mt-3 h-1 max-w-[80%] overflow-hidden rounded-full bg-white/10">
            <div
              className="h-full bg-amber-300 transition-[width] duration-1000 ease-linear"
              style={{ width: `${Math.min(100, (q.remaining / 10) * 100)}%` }}
            />
          </div>
          {!q.iAccepted && (
            <div className="mt-4 flex justify-center gap-2">
              <button onClick={() => void q.respond(true)} className={cta}>
                Accept
              </button>
              <button onClick={() => void q.respond(false)} className={ghost}>
                Decline
              </button>
            </div>
          )}
        </div>
      );
    if (q.searching)
      return (
        <>
          {head(
            <span className="inline-flex items-center gap-2">
              <Dot ping /> Searching for an opponent…{' '}
              <span className="font-mono tabular-nums">{q.waited}s</span>
            </span>,
          )}
          <button onClick={() => void q.leave()} className={`${ghost} mt-4`}>
            Cancel search
          </button>
        </>
      );
    return (
      <>
        <p className="mb-2 inline-flex items-center gap-2 text-xs text-ash-300">
          <Dot on={q.connected} ping={q.connected} />
          {q.connected ? (
            <span className="tabular-nums">{q.online.toLocaleString()} online</span>
          ) : (
            'Connecting…'
          )}
        </p>
        {head(
          q.elsewhere
            ? `You’re in the ${q.queueMode === 'DSA' ? 'DSA' : 'Debug'} queue`
            : q.inRoom
              ? 'Leave your private room to queue'
              : mode === 'DSA'
                ? 'Rated duel · first accepted solution wins'
                : 'Same codebase · first to fix it wins',
        )}
        <button
          onClick={() => void q.join()}
          disabled={!q.connected || q.inRoom || q.taken}
          className={`${cta} mt-4`}
        >
          Find match
        </button>
      </>
    );
  }

  if (tile.live === 'room')
    return (
      <>
        {head(`Friendly · unrated · ${mode === 'DSA' ? 'a DSA problem' : 'a debugging race'}`)}
        <button onClick={rooms.create} disabled={rooms.disabled} className={`${cta} mt-4`}>
          Create room
        </button>
        <form onSubmit={rooms.submit} className="mx-auto mt-3 flex max-w-[260px] gap-2">
          <label className="sr-only" htmlFor="room-code">
            Room code
          </label>
          <input
            id="room-code"
            value={rooms.code}
            onChange={(e) => rooms.setCode(e.target.value)}
            placeholder="HAVE A CODE?"
            autoComplete="off"
            spellCheck={false}
            className={tk.input}
          />
          <button
            type="submit"
            disabled={rooms.disabled || rooms.code.length !== ROOM_CODE_LENGTH}
            className={`${ghost} min-h-9`}
          >
            Join
          </button>
        </form>
        {rooms.message && (
          <p className="mt-2 text-xs text-ash-300" role="status">
            {rooms.message}
          </p>
        )}
      </>
    );

  return (
    <>
      {head(tile.blurb)}
      <button disabled className={`${ghost} mt-4`}>
        Coming soon
      </button>
    </>
  );
}
