// Browser speech APIs, feature-detected. The Web Speech types are not in lib.dom, so the little we use is
// declared here. Everything degrades: no recognition -> typing, no voices -> captions only.

export interface SpeechRecognitionAlternativeLike {
  transcript: string;
}
export interface SpeechRecognitionResultLike {
  readonly length: number;
  readonly isFinal: boolean;
  [index: number]: SpeechRecognitionAlternativeLike;
}
export interface SpeechRecognitionEventLike {
  readonly resultIndex: number;
  readonly results: { readonly length: number; [index: number]: SpeechRecognitionResultLike };
}
export interface SpeechRecognitionErrorEventLike {
  readonly error: string;
}
export interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  maxAlternatives: number;
  processLocally?: boolean;
  onresult: ((e: SpeechRecognitionEventLike) => void) | null;
  onerror: ((e: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  onstart?: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
export interface SpeechRecognitionCtor {
  new (): SpeechRecognitionLike;
  /** Chrome 139+: is on-device recognition ready for these languages? */
  available?: (opts: { langs: string[]; processLocally: boolean }) => Promise<string>;
}

export function recognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/** Why recognition stopped for good; the room falls back to typing for each of these. */
export type SpeechFailure = 'denied' | 'no-mic' | 'network' | 'unsupported-language' | 'unstable';

export const SPEECH_FAILURE_TEXT: Record<SpeechFailure, string> = {
  denied: 'The browser blocked speech recognition.',
  'no-mic': 'The browser could not hear a microphone.',
  network: 'The browser’s speech service is unreachable.',
  'unsupported-language': 'Speech recognition does not support your language here.',
  unstable: 'Speech recognition keeps stopping.',
};

/** Maps a SpeechRecognition `error` to what to do: nothing (a restart follows), or give up. */
export function classifyRecognitionError(
  error: string,
  networkStrikes: number,
): { fatal: SpeechFailure } | { retry: true; networkStrikes: number } {
  switch (error) {
    case 'no-speech':
    case 'aborted':
      return { retry: true, networkStrikes: 0 };
    case 'not-allowed':
    case 'service-not-allowed':
      return { fatal: 'denied' };
    case 'audio-capture':
      return { fatal: 'no-mic' };
    case 'language-not-supported':
      return { fatal: 'unsupported-language' };
    case 'network':
      return networkStrikes + 1 >= 2
        ? { fatal: 'network' }
        : { retry: true, networkStrikes: networkStrikes + 1 };
    default:
      return { retry: true, networkStrikes };
  }
}

/** Words in a transcript, for the "answers under 3 words do not auto-submit" rule. */
export const wordCount = (text: string) => text.trim().split(/\s+/).filter(Boolean).length;

export interface VoiceLike {
  name: string;
  lang: string;
  default?: boolean;
  localService?: boolean;
}

const rank = (v: VoiceLike): number => {
  if (/Natural|Online|Neural/i.test(v.name)) return 4;
  if (/Google US English/i.test(v.name)) return 3;
  if (/Samantha|Ava|Alex/i.test(v.name)) return 2;
  return 1;
};

/** Voices in the language, best first: Edge neural > Google US English > Samantha, Ava, Alex > any other. */
export function rankVoices<T extends VoiceLike>(voices: readonly T[], lang = 'en'): T[] {
  const base = lang.toLowerCase().split('-')[0]!;
  const english = voices.filter((v) => v.lang.toLowerCase().startsWith(base));
  const pool = english.length > 0 ? english : [];
  return [...pool].sort(
    (a, b) =>
      rank(b) - rank(a) ||
      Number(b.default ?? false) - Number(a.default ?? false) ||
      a.name.localeCompare(b.name),
  );
}

export const VOICE_STORAGE_KEY = 'grave:room:voice';

export function readStoredVoice(): string | null {
  try {
    return localStorage.getItem(VOICE_STORAGE_KEY);
  } catch {
    return null;
  }
}
export function storeVoice(name: string): void {
  try {
    localStorage.setItem(VOICE_STORAGE_KEY, name);
  } catch {
    /* private mode: the choice just is not remembered */
  }
}
