import { focusRing } from '../ui';

/** Class tokens for the lobby's pixel-game look. */
export interface Tokens {
  panel: string;
  /** Sidebar link, by active state. */
  nav: (active: boolean) => string;
  tab: (active: boolean) => string;
  cta: string;
  ghost: string;
  input: string;
  chip: (on: boolean) => string;
  /** Headline font + accent word styling. */
  display: string;
  accentText: string;
  label: string;
  row: (you: boolean) => string;
  /** Pointer and selection colour on the wheel. */
  pointer: string;
}

/** Hard 3px borders, offset block shadows, no blur or rounding, pixel type. */
export const pixel: Tokens = {
  panel:
    'border-[3px] border-[#7c6cf0] bg-[#1b1545] shadow-[5px_5px_0_0_#06031a] [image-rendering:pixelated]',
  nav: (a) =>
    `font-pixel flex items-center gap-3 border-[3px] px-4 py-2.5 text-[15px] uppercase tracking-wide transition-transform ${focusRing} ${
      a
        ? 'border-[#06031a] bg-[#ffd23f] text-[#1b1545] shadow-[3px_3px_0_0_#06031a]'
        : 'border-transparent text-[#b9adff] hover:bg-[#2a2062] hover:text-white'
    }`,
  tab: (a) =>
    `font-pixel flex h-9 shrink-0 items-center gap-2 border-[3px] px-3 text-sm uppercase ${focusRing} ${
      a ? 'border-[#06031a] bg-[#ffd23f] text-[#1b1545]' : 'border-transparent text-[#b9adff]'
    }`,
  cta: `font-pixel inline-flex h-10 cursor-pointer items-center justify-center border-[3px] border-[#06031a] bg-[#3ddc84] px-6 text-sm font-bold uppercase tracking-wide text-[#06210f] shadow-[0_4px_0_0_#1b8f4f] transition-transform hover:brightness-110 active:translate-y-[3px] active:shadow-none disabled:cursor-not-allowed disabled:opacity-40 ${focusRing}`,
  ghost: `font-pixel inline-flex h-10 cursor-pointer items-center justify-center border-[3px] border-[#06031a] bg-[#3a2f85] px-5 text-sm uppercase tracking-wide text-[#e0d9ff] shadow-[0_4px_0_0_#06031a] transition-transform active:translate-y-[3px] active:shadow-none disabled:cursor-not-allowed disabled:opacity-40 ${focusRing}`,
  input: `font-pixel h-9 min-w-0 flex-1 border-[3px] border-[#06031a] bg-[#0e0a2b] px-3 text-center text-xs uppercase tracking-[0.2em] text-white placeholder:text-[#7b70c9] ${focusRing}`,
  chip: (on) =>
    `font-pixel inline-flex h-8 cursor-pointer items-center gap-2 border-[3px] px-3 text-xs uppercase transition-colors disabled:cursor-default ${focusRing} ${
      on
        ? 'border-[#06031a] bg-[#ffd23f] text-[#1b1545] shadow-[2px_2px_0_0_#06031a]'
        : 'border-[#3a2f85] bg-[#1b1545] text-[#b9adff] hover:text-white'
    }`,
  display: 'font-pixel uppercase tracking-wide',
  accentText: 'text-[#ffd23f]',
  label: 'font-pixel text-[#9d90f0]',
  row: (you) =>
    `font-pixel flex items-center gap-3 border-[3px] px-3 py-1.5 ${focusRing} ${
      you ? 'border-[#ffd23f] bg-[#2a2062]' : 'border-transparent hover:bg-[#2a2062]'
    }`,
  pointer: '#ffd23f',
};
