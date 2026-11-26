import { useCallback, useEffect, useRef, useState } from 'react';
import { rankVoices, readStoredVoice, storeVoice } from '../lib/speech';

interface QueueItem {
  text: string;
  /** Where this sentence starts in the whole reply, so spoken progress maps back onto the caption. */
  offset: number;
}

const supportsSynthesis = () =>
  typeof window !== 'undefined' &&
  'speechSynthesis' in window &&
  'SpeechSynthesisUtterance' in window;

/** Without word events a sentence is assumed to take this long per character (watchdog for stuck utterances). */
const MS_PER_CHAR = 90;
const WATCHDOG_SLACK_MS = 2500;
/** No voice after this long: speak nothing, and let captions carry the interview. */
const VOICES_WAIT_MS = 1500;

/**
 * Speaks one sentence at a time (long utterances get cut off by Chrome). `onDrain` fires when the queue empties.
 * `envelopeRef` (0..1) swells on every word boundary and decays, to drive the orb; `spokenChars` is how much of
 * the reply has been said, for barge-in trimming. With no speech engine or no voices the sentences are "spoken"
 * silently at reading pace, so the loop keeps its rhythm and the captions carry the content.
 */
export function useSpeechSynthesis(onDrain: () => void) {
  const supported = supportsSynthesis();
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [voiceName, setVoiceName] = useState<string | null>(readStoredVoice);
  const [speaking, setSpeaking] = useState(false);
  const [captionsOnly, setCaptionsOnly] = useState(!supported);
  const queue = useRef<QueueItem[]>([]);
  const busy = useRef(false);
  const generation = useRef(0);
  const spoken = useRef(0);
  const envelopeRef = useRef(0);
  const onDrainRef = useRef(onDrain);
  onDrainRef.current = onDrain;
  const voiceRef = useRef<SpeechSynthesisVoice | null>(null);
  const timers = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());

  // Voices load asynchronously (and some browsers never fire the event): read now, on change, and after a wait.
  useEffect(() => {
    if (!supported) return undefined;
    const synth = window.speechSynthesis;
    const read = () => setVoices(rankVoices(synth.getVoices(), 'en'));
    read();
    synth.addEventListener?.('voiceschanged', read);
    const t = setTimeout(() => {
      read();
      if (synth.getVoices().length === 0) setCaptionsOnly(true);
    }, VOICES_WAIT_MS);
    return () => {
      clearTimeout(t);
      synth.removeEventListener?.('voiceschanged', read);
    };
  }, [supported]);

  const voice = voices.find((v) => v.name === voiceName) ?? voices[0] ?? null;
  voiceRef.current = voice;
  useEffect(() => {
    if (voices.length > 0) setCaptionsOnly(false);
  }, [voices.length]);

  const later = useCallback((fn: () => void, ms: number) => {
    const t = setTimeout(() => {
      timers.current.delete(t);
      fn();
    }, ms);
    timers.current.add(t);
    return t;
  }, []);

  const pump = useCallback(() => {
    if (busy.current) return;
    const item = queue.current.shift();
    if (!item) {
      setSpeaking(false);
      onDrainRef.current();
      return;
    }
    busy.current = true;
    setSpeaking(true);
    const gen = generation.current;
    let finished = false;
    const finish = () => {
      if (finished || gen !== generation.current) return;
      finished = true;
      busy.current = false;
      spoken.current = Math.max(spoken.current, item.offset + item.text.length);
      pump();
    };
    const watchdog = later(finish, item.text.length * MS_PER_CHAR + WATCHDOG_SLACK_MS);

    const v = voiceRef.current;
    if (!supported || !v) {
      // Captions only: read-time pause, with a gentle pulse so the orb still moves.
      envelopeRef.current = 0.5;
      clearTimeout(watchdog);
      later(finish, Math.min(4000, item.text.length * 45 + 250));
      return;
    }
    const u = new SpeechSynthesisUtterance(item.text);
    u.voice = v;
    u.lang = v.lang;
    u.rate = 1;
    u.onstart = () => {
      envelopeRef.current = 0.6;
    };
    u.onboundary = (e) => {
      envelopeRef.current = 0.9;
      if (gen === generation.current)
        spoken.current = Math.max(
          spoken.current,
          item.offset + (e.charIndex ?? 0) + (e.charLength ?? 0),
        );
    };
    u.onend = () => {
      clearTimeout(watchdog);
      finish();
    };
    u.onerror = () => {
      // `interrupted` and `canceled` are our own cancel(); anything else just skips the sentence.
      clearTimeout(watchdog);
      finish();
    };
    try {
      window.speechSynthesis.speak(u);
    } catch {
      clearTimeout(watchdog);
      finish();
    }
  }, [later, supported]);

  const enqueue = useCallback(
    (text: string, offset: number) => {
      if (!text.trim()) return;
      queue.current.push({ text, offset });
      pump();
    },
    [pump],
  );

  /** Stop at once and forget what was queued. Returns how many characters of the reply had been spoken. */
  const cancel = useCallback((): number => {
    generation.current++;
    queue.current = [];
    busy.current = false;
    timers.current.forEach(clearTimeout);
    timers.current.clear();
    envelopeRef.current = 0;
    if (supported) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        /* nothing playing */
      }
    }
    setSpeaking(false);
    return spoken.current;
  }, [supported]);

  /** Forget progress for a new reply. */
  const reset = useCallback(() => {
    spoken.current = 0;
  }, []);

  /** Safari and mobile browsers only speak after a user gesture: the green room's test button calls this. */
  const unlock = useCallback(() => {
    if (!supported) return;
    try {
      const u = new SpeechSynthesisUtterance(' ');
      u.volume = 0;
      window.speechSynthesis.speak(u);
    } catch {
      /* ignore */
    }
  }, [supported]);

  const setVoice = useCallback((name: string) => {
    setVoiceName(name);
    storeVoice(name);
  }, []);

  /** Say a line now (the green room's speaker test). */
  const test = useCallback(
    (text: string) => {
      cancel();
      reset();
      enqueue(text, 0);
    },
    [cancel, enqueue, reset],
  );

  // The orb's envelope eases back down between words.
  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      envelopeRef.current *= Math.exp(-dt / 0.18);
      if (busy.current && envelopeRef.current < 0.2) envelopeRef.current = 0.2;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  useEffect(
    () => () => {
      generation.current++;
      timers.current.forEach(clearTimeout);
      if (supportsSynthesis()) window.speechSynthesis.cancel();
    },
    [],
  );

  const spokenChars = useCallback(() => spoken.current, []);
  /** Nothing playing and nothing queued. */
  const idle = useCallback(() => !busy.current && queue.current.length === 0, []);

  return {
    supported,
    voices,
    voice,
    setVoice,
    speaking,
    captionsOnly,
    enqueue,
    cancel,
    reset,
    unlock,
    test,
    spokenChars,
    idle,
    envelopeRef,
  };
}
