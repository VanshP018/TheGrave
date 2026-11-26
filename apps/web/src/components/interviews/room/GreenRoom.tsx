import type { InterviewDetail, SessionView } from '@thegrave/shared';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useSpeechRecognition } from '../../../hooks/useSpeechRecognition';
import { useSpeechSynthesis } from '../../../hooks/useSpeechSynthesis';
import { useVad } from '../../../hooks/useVad';
import type { MediaPermissions, MediaStatus } from '../../../hooks/useMediaPermissions';
import { SPEECH_FAILURE_TEXT } from '../../../lib/speech';
import { btnPrimary, btnSecondary, card, focusRing } from '../../ui';
import { ProgressSteps } from '../ProgressSteps';
import { LevelMeter } from './LevelMeter';

const MEDIA_PROBLEM: Partial<Record<MediaStatus, string>> = {
  denied:
    'The browser blocked the microphone. Click the lock or camera icon in the address bar, allow the microphone, then try again. Or type your answers instead.',
  nodevice: 'No microphone was found. Plug one in and try again, or type your answers instead.',
  busy: 'The microphone is being used by another app. Close it and try again, or type your answers instead.',
  insecure:
    'Microphone access needs a secure (https) connection, so this page cannot use it. You can type your answers instead.',
  blocked:
    'This page is not allowed to use the microphone (a browser or site policy blocks it). You can type your answers instead.',
};

function Check({
  title,
  state,
  children,
}: {
  title: string;
  state: 'ok' | 'todo' | 'problem';
  children: ReactNode;
}) {
  return (
    <section className={`${card} p-4 sm:p-5`}>
      <h3 className="flex items-center gap-2 text-[15px] font-medium text-ink">
        <span
          aria-hidden
          className={`flex size-5 items-center justify-center rounded-full text-[11px] ${
            state === 'ok'
              ? 'bg-emerald-400/20 text-emerald-400'
              : state === 'problem'
                ? 'bg-amber-400/20 text-amber-300'
                : 'border border-ash-600 text-transparent'
          }`}
        >
          {state === 'ok' ? '✓' : state === 'problem' ? '!' : '·'}
        </span>
        {title}
        <span className="sr-only">
          {state === 'ok'
            ? ' (ready)'
            : state === 'problem'
              ? ' (needs attention)'
              : ' (not checked yet)'}
        </span>
      </h3>
      <div className="mt-3 space-y-3 text-sm text-ash-300">{children}</div>
    </section>
  );
}

const selectClass =
  'w-full rounded-sm border border-ash-600 bg-ash-900 px-2.5 py-2 text-sm text-ink outline-none focus:border-azure';

/**
 * Before the interview: ask for the microphone and camera with a plain explanation, show that they work,
 * let the candidate hear the interviewer's voice and try speech recognition. The analysis of the repo runs
 * meanwhile (the right-hand card), so the wait is spent here. Nothing is recorded or uploaded.
 */
export function GreenRoom({
  session,
  analysis,
  media,
  onStart,
  starting,
  onLeave,
  readyText = 'Grave has read your repository and is ready.',
}: {
  /** What the ready card says; the GitHub room names the repository, the DSA round says what is coming. */
  readyText?: string;
  session: SessionView;
  analysis: InterviewDetail | undefined;
  media: MediaPermissions;
  onStart: (textOnly: boolean) => void;
  starting: boolean;
  onLeave: () => void;
}) {
  const { levelRef } = useVad(media.stream);
  const tts = useSpeechSynthesis(() => undefined);
  const video = useRef<HTMLVideoElement>(null);
  const [heard, setHeard] = useState('');
  const [probe, setProbe] = useState<'idle' | 'listening' | 'ok' | 'missed' | 'failed'>('idle');
  const [probeNote, setProbeNote] = useState<string | null>(null);
  const probeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const probeRef = useRef(probe);
  probeRef.current = probe;

  const rec = useSpeechRecognition({
    onInterim: (t) => t && setHeard(t),
    onFinal: (t) => {
      setHeard(t);
      if (/\bready\b/i.test(t)) {
        clearTimeout(probeTimer.current);
        setProbe('ok');
        rec.abort();
      }
    },
    onFatal: (why) => {
      clearTimeout(probeTimer.current);
      setProbe('failed');
      setProbeNote(`${SPEECH_FAILURE_TEXT[why]} You can type your answers instead.`);
    },
  });

  useEffect(() => {
    const el = video.current;
    if (el) el.srcObject = media.cameraOn ? media.stream : null;
  }, [media.stream, media.cameraOn]);
  useEffect(() => () => clearTimeout(probeTimer.current), []);

  const startProbe = () => {
    setHeard('');
    setProbeNote(null);
    setProbe('listening');
    rec.start();
    probeTimer.current = setTimeout(() => {
      if (probeRef.current === 'listening') {
        rec.abort();
        setProbe('missed');
      }
    }, 9000);
  };

  const granted = media.status === 'granted';
  const ready = session.status === 'READY' || session.status === 'LIVE';
  const problem = MEDIA_PROBLEM[media.status];
  const micState = granted ? 'ok' : problem ? 'problem' : 'todo';
  const resuming = session.status === 'LIVE';

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
      <div className="space-y-4">
        <Check title="Microphone and camera" state={micState}>
          {!granted && !problem && (
            <p>
              Grave listens through your microphone and shows your camera back to you, so the room
              feels real.{' '}
              <strong className="font-medium text-ink">Nothing is recorded or uploaded.</strong> The
              camera is only shown to you; your microphone is turned into text by your browser.
            </p>
          )}
          {problem && (
            <p role="alert" className="text-amber-300">
              {problem}
            </p>
          )}
          {!granted && (
            <button
              type="button"
              onClick={() => void media.request()}
              disabled={media.status === 'prompting' || media.status === 'insecure'}
              className={btnPrimary}
            >
              {media.status === 'prompting'
                ? 'Waiting for your browser…'
                : problem
                  ? 'Try again'
                  : 'Allow microphone and camera'}
            </button>
          )}
          {granted && (
            <>
              {media.audioDevices.length > 1 && (
                <div>
                  <label htmlFor="mic-device" className="mb-1 block text-xs text-ash-400">
                    Microphone
                  </label>
                  <select
                    id="mic-device"
                    value={media.audioId ?? ''}
                    onChange={(e) => void media.selectAudio(e.target.value)}
                    className={selectClass}
                  >
                    {media.audioDevices.map((d, i) => (
                      <option key={d.deviceId || i} value={d.deviceId}>
                        {d.label || `Microphone ${i + 1}`}
                      </option>
                    ))}
                  </select>
                  <p className="mt-1 text-xs text-ash-400">
                    The meter follows this microphone. Speech recognition uses your system’s default
                    one.
                  </p>
                </div>
              )}
              <LevelMeter levelRef={levelRef} active={granted} />
            </>
          )}
        </Check>

        <Check
          title="Camera (optional)"
          state={granted && media.cameraOn ? 'ok' : media.cameraProblem ? 'problem' : 'todo'}
        >
          {granted ? (
            <>
              <label className="flex cursor-pointer items-center gap-3 text-ink">
                <input
                  type="checkbox"
                  role="switch"
                  checked={media.cameraOn}
                  onChange={(e) => void media.setCamera(e.target.checked)}
                  className={`size-4 accent-[#5cb8ff] ${focusRing}`}
                />
                Show my camera to me
              </label>
              {media.cameraProblem && <p className="text-amber-300">{media.cameraProblem}</p>}
              {media.cameraOn && (
                <video
                  ref={video}
                  muted
                  playsInline
                  autoPlay
                  aria-label="Your camera preview. Only you can see it."
                  data-testid="self-view"
                  className="aspect-video w-full max-w-xs -scale-x-100 rounded-lg border border-ash-700 bg-black object-cover"
                />
              )}
              <p className="text-xs text-ash-400">
                We never record, upload or analyse your video. It is a mirror, so you can see how
                you look, nothing more.
              </p>
            </>
          ) : (
            <p>
              Turn it on after you allow access above. You can run the whole interview without it.
            </p>
          )}
        </Check>

        <Check title="Speaker" state={tts.captionsOnly ? 'problem' : tts.voice ? 'ok' : 'todo'}>
          {tts.captionsOnly ? (
            <p>
              Your browser has no voice for us to use. The interviewer’s words will show as captions
              instead.
            </p>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => {
                    tts.unlock();
                    tts.test('Hi, I am Grave. This is how I will sound. Can you hear me?');
                  }}
                  className={btnSecondary}
                >
                  Play test voice
                </button>
                {tts.speaking && <span className="text-xs text-azure-light">Playing…</span>}
              </div>
              {tts.voices.length > 1 && (
                <div>
                  <label htmlFor="voice" className="mb-1 block text-xs text-ash-400">
                    Voice
                  </label>
                  <select
                    id="voice"
                    value={tts.voice?.name ?? ''}
                    onChange={(e) => tts.setVoice(e.target.value)}
                    className={selectClass}
                  >
                    {tts.voices.map((v) => (
                      <option key={v.name} value={v.name}>
                        {v.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </>
          )}
        </Check>

        <Check
          title="Speech recognition"
          state={probe === 'ok' ? 'ok' : !rec.supported || probe === 'failed' ? 'problem' : 'todo'}
        >
          {!rec.supported ? (
            <p>
              This browser cannot turn speech into text (Chrome and Edge can). You can still do the
              whole interview by typing.
            </p>
          ) : (
            <>
              <p>
                {rec.onDevice
                  ? 'Your speech is turned into text on this device.'
                  : 'Your browser’s speech service (Google, in Chrome) turns your voice into text. We only receive the text.'}
              </p>
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={startProbe}
                  disabled={probe === 'listening'}
                  className={btnSecondary}
                >
                  {probe === 'listening' ? 'Listening…' : 'Test it: say “ready”'}
                </button>
                <span aria-live="polite" data-testid="probe-result" className="text-xs">
                  {probe === 'ok' && <span className="text-emerald-400">Heard you: “{heard}”</span>}
                  {probe === 'listening' && (heard ? `Hearing: “${heard}”` : 'Say “ready”')}
                  {probe === 'missed' && (
                    <span className="text-amber-300">
                      We did not catch that{heard ? ` (heard “${heard}”)` : ''}. Try again, or type
                      your answers.
                    </span>
                  )}
                </span>
              </div>
              {probeNote && <p className="text-amber-300">{probeNote}</p>}
            </>
          )}
        </Check>

        <p className="text-xs leading-relaxed text-ash-400">
          Your camera is only shown to you. Nothing is recorded or uploaded. We keep the text
          transcript of the interview so you can read it back; your audio and video are never
          stored.
        </p>
      </div>

      <div className="space-y-4">
        {session.status === 'PREPARING' && analysis && (
          <>
            <h3 className="text-sm font-medium text-ink">
              Reading {session.owner}/{session.repo}
            </h3>
            <ProgressSteps d={analysis} />
          </>
        )}
        {session.status === 'PREPARING' && !analysis && (
          <div className={`${card} h-40 animate-pulse`} aria-label="Loading progress" />
        )}
        {ready && (
          <div className={`${card} p-5`}>
            <p className="text-sm text-ink">
              {resuming
                ? 'Your interview is still open.'
                : readyText}
            </p>
            <p className="mt-1 text-xs text-ash-400">
              About {Math.round(session.durationSec / 60)} minutes. You can end it any time.
            </p>
          </div>
        )}
        <div className="flex flex-col gap-3">
          <button
            type="button"
            data-testid="start-interview"
            disabled={!ready || !granted || starting}
            onClick={() => onStart(false)}
            className={btnPrimary}
          >
            {starting ? 'Starting…' : resuming ? 'Rejoin interview' : 'Start interview'}
          </button>
          <button
            type="button"
            data-testid="start-typed"
            disabled={!ready || starting}
            onClick={() => onStart(true)}
            className={btnSecondary}
          >
            {resuming ? 'Rejoin by typing' : 'Start by typing instead'}
          </button>
          {!ready && session.status === 'PREPARING' && (
            <p className="text-xs text-ash-400">
              You can start as soon as the repository has been read. This usually takes about a
              minute.
            </p>
          )}
          {ready && !granted && (
            <p className="text-xs text-ash-400">
              Allow the microphone above to talk, or choose “by typing”.
            </p>
          )}
          <button
            type="button"
            onClick={onLeave}
            className={`cursor-pointer self-start rounded-sm text-xs text-ash-400 underline hover:text-ink ${focusRing}`}
          >
            Leave and discard this interview
          </button>
        </div>
      </div>
    </div>
  );
}
