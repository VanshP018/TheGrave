import { useCallback, useEffect, useRef, useState } from 'react';
import {
  classifyRecognitionError,
  recognitionCtor,
  type SpeechFailure,
  type SpeechRecognitionLike,
} from '../lib/speech';

export interface RecognitionHandlers {
  /** The not-yet-final tail of what is being said. */
  onInterim: (text: string) => void;
  /** A finished phrase. */
  onFinal: (text: string) => void;
  /** Recognition cannot continue; the room should fall back to typing. */
  onFatal: (why: SpeechFailure) => void;
}

/** A session that ends sooner than this, again and again, is broken, not just chunked. */
const SHORT_RUN_MS = 600;
const MAX_SHORT_RUNS = 6;
const RESTART_DELAY_MS = 250;

/**
 * Browser speech-to-text (Web Speech API, Chromium; on-device when the browser offers it). Chrome ends sessions
 * by itself, so while `start()` is in effect it restarts on `end`; `no-speech` and `aborted` are not errors.
 * Two `network` errors in a row, a denied service, or no microphone are fatal and reported once. Half-duplex is
 * the caller's job: it calls `abort()` while the interviewer speaks.
 */
export function useSpeechRecognition(handlers: RecognitionHandlers) {
  const Ctor = recognitionCtor();
  const supported = Ctor !== null;
  const [onDevice, setOnDevice] = useState(false);
  const [running, setRunning] = useState(false);
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;
  const recRef = useRef<SpeechRecognitionLike | null>(null);
  const wantRef = useRef(false);
  const restartTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const strikes = useRef({ network: 0, short: 0, startedAt: 0 });
  const onDeviceRef = useRef(false);
  // The interviewer speaks English, so a non-English browser locale still listens for English.
  const nav = typeof navigator !== 'undefined' ? navigator.language : '';
  const lang = nav && nav.toLowerCase().startsWith('en') ? nav : 'en-US';

  // Chrome 139+ can recognise on this device; ask once so the green room can say so.
  useEffect(() => {
    let alive = true;
    const probe = Ctor?.available;
    if (typeof probe === 'function')
      probe
        .call(Ctor, { langs: [lang], processLocally: true })
        .then((r) => {
          if (alive && r === 'available') {
            onDeviceRef.current = true;
            setOnDevice(true);
          }
        })
        .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [Ctor, lang]);

  const teardown = useCallback(() => {
    if (restartTimer.current) clearTimeout(restartTimer.current);
    restartTimer.current = null;
    const rec = recRef.current;
    recRef.current = null;
    if (!rec) return;
    rec.onresult = rec.onerror = rec.onend = null;
    try {
      rec.abort();
    } catch {
      /* already stopped */
    }
  }, []);

  const begin = useCallback(() => {
    if (!Ctor || !wantRef.current) return;
    const rec = new Ctor();
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    rec.lang = lang;
    if (onDeviceRef.current) rec.processLocally = true;
    rec.onresult = (e) => {
      let interim = '';
      let final = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i]!;
        const t = r[0]?.transcript ?? '';
        if (r.isFinal) final += t;
        else interim += t;
      }
      strikes.current.network = 0;
      if (final.trim()) handlersRef.current.onFinal(final.trim());
      handlersRef.current.onInterim(interim.trim());
    };
    rec.onerror = (e) => {
      const verdict = classifyRecognitionError(e.error, strikes.current.network);
      if ('fatal' in verdict) {
        wantRef.current = false;
        setRunning(false);
        teardown();
        handlersRef.current.onFatal(verdict.fatal);
        return;
      }
      strikes.current.network = verdict.networkStrikes;
    };
    rec.onend = () => {
      if (recRef.current !== rec) return;
      recRef.current = null;
      if (!wantRef.current) {
        setRunning(false);
        return;
      }
      const ran = Date.now() - strikes.current.startedAt;
      strikes.current.short = ran < SHORT_RUN_MS ? strikes.current.short + 1 : 0;
      if (strikes.current.short >= MAX_SHORT_RUNS) {
        wantRef.current = false;
        setRunning(false);
        handlersRef.current.onFatal('unstable');
        return;
      }
      restartTimer.current = setTimeout(begin, RESTART_DELAY_MS);
    };
    recRef.current = rec;
    strikes.current.startedAt = Date.now();
    try {
      rec.start();
      setRunning(true);
    } catch {
      // InvalidStateError: a session is still winding down. The restart path will try again.
      recRef.current = null;
      restartTimer.current = setTimeout(begin, RESTART_DELAY_MS * 2);
    }
  }, [Ctor, lang, teardown]);

  const start = useCallback(() => {
    if (wantRef.current && recRef.current) return;
    wantRef.current = true;
    strikes.current = { network: 0, short: 0, startedAt: Date.now() };
    begin();
  }, [begin]);

  /** Stop listening and drop any half-heard words (used when the interviewer starts to speak). */
  const abort = useCallback(() => {
    wantRef.current = false;
    setRunning(false);
    teardown();
  }, [teardown]);

  /** Stop, letting the browser deliver what it has already heard. */
  const stop = useCallback(() => {
    wantRef.current = false;
    if (restartTimer.current) clearTimeout(restartTimer.current);
    try {
      recRef.current?.stop();
    } catch {
      /* already stopped */
    }
  }, []);

  useEffect(() => abort, [abort]);

  return { supported, onDevice, running, start, stop, abort };
}
