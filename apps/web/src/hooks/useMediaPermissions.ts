import { useCallback, useEffect, useRef, useState } from 'react';

export type MediaStatus =
  'idle' | 'prompting' | 'granted' | 'denied' | 'nodevice' | 'busy' | 'insecure' | 'blocked';

export interface MediaPermissions {
  status: MediaStatus;
  /** The live stream: always audio when granted, plus video while the camera is on. */
  stream: MediaStream | null;
  audioDevices: MediaDeviceInfo[];
  audioId: string | null;
  cameraOn: boolean;
  /** The camera could not be started even though the microphone works (denied, missing, in use). */
  cameraProblem: string | null;
  error: string | null;
  request: () => Promise<void>;
  selectAudio: (deviceId: string) => Promise<void>;
  setCamera: (on: boolean) => Promise<void>;
  stop: () => void;
}

const AUDIO = { echoCancellation: true, noiseSuppression: true, autoGainControl: true } as const;
const VIDEO = { width: { ideal: 640 }, height: { ideal: 360 }, facingMode: 'user' } as const;

const supported = () =>
  typeof window !== 'undefined' && window.isSecureContext && !!navigator.mediaDevices?.getUserMedia;

const errName = (e: unknown) => (e as { name?: string } | null)?.name ?? 'Error';

/** What a failed getUserMedia means for the user. */
export function statusForError(name: string): MediaStatus {
  switch (name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
      return 'denied';
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      return 'nodevice';
    case 'NotReadableError':
    case 'TrackStartError':
    case 'AbortError':
      return 'busy';
    case 'SecurityError':
      return 'blocked';
    default:
      return 'nodevice';
  }
}

/**
 * The green room's microphone and camera. Nothing is requested until `request()` is called from a click. The mic
 * is the one that matters; the camera is a bonus (self-view only: it never leaves the browser). Tracks are
 * stopped when the page using this hook goes away, so the camera light never stays on.
 */
export function useMediaPermissions(): MediaPermissions {
  const [status, setStatus] = useState<MediaStatus>(() => (supported() ? 'idle' : 'insecure'));
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [audioDevices, setAudioDevices] = useState<MediaDeviceInfo[]>([]);
  const [audioId, setAudioId] = useState<string | null>(null);
  const [cameraOn, setCameraOn] = useState(false);
  const [cameraProblem, setCameraProblem] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const wantCamera = useRef(true);

  const adopt = useCallback((next: MediaStream | null) => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = next;
    setStream(next);
    setCameraOn(!!next && next.getVideoTracks().length > 0);
  }, []);

  const refreshDevices = useCallback(async () => {
    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      setAudioDevices(all.filter((d) => d.kind === 'audioinput'));
    } catch {
      /* the list is a convenience */
    }
  }, []);

  /** Open the mic (and camera if wanted), retrying without what the device cannot give. */
  const open = useCallback(
    async (deviceId: string | null, video: boolean): Promise<MediaStream> => {
      const audio = deviceId ? { ...AUDIO, deviceId: { exact: deviceId } } : AUDIO;
      try {
        return await navigator.mediaDevices.getUserMedia({ audio, video: video ? VIDEO : false });
      } catch (e) {
        const name = errName(e);
        if (name === 'OverconstrainedError' && deviceId) return open(null, video);
        // The camera is optional: if it is what failed, keep the microphone.
        if (
          video &&
          (name === 'NotAllowedError' ||
            name === 'NotFoundError' ||
            name === 'NotReadableError' ||
            name === 'OverconstrainedError')
        ) {
          const audioOnly = await navigator.mediaDevices.getUserMedia({ audio, video: false });
          setCameraProblem(
            name === 'NotAllowedError'
              ? 'Camera access was blocked. You can continue without it.'
              : name === 'NotReadableError'
                ? 'The camera is in use by another app.'
                : 'No camera was found.',
          );
          return audioOnly;
        }
        throw e;
      }
    },
    [],
  );

  const request = useCallback(async () => {
    if (!supported()) {
      setStatus('insecure');
      return;
    }
    setStatus('prompting');
    setError(null);
    setCameraProblem(null);
    try {
      const next = await open(null, wantCamera.current);
      adopt(next);
      setAudioId(next.getAudioTracks()[0]?.getSettings().deviceId ?? null);
      setStatus('granted');
      await refreshDevices();
    } catch (e) {
      const name = errName(e);
      setStatus(statusForError(name));
      setError(name);
    }
  }, [adopt, open, refreshDevices]);

  const selectAudio = useCallback(
    async (deviceId: string) => {
      try {
        const next = await open(deviceId, cameraOn);
        adopt(next);
        setAudioId(next.getAudioTracks()[0]?.getSettings().deviceId ?? deviceId);
      } catch (e) {
        setError(errName(e));
      }
    },
    [adopt, cameraOn, open],
  );

  const setCamera = useCallback(async (on: boolean) => {
    wantCamera.current = on;
    const current = streamRef.current;
    if (!current) return;
    if (!on) {
      current.getVideoTracks().forEach((t) => {
        t.stop();
        current.removeTrack(t);
      });
      setStream(new MediaStream(current.getTracks()));
      setCameraOn(false);
      return;
    }
    try {
      const cam = await navigator.mediaDevices.getUserMedia({ video: VIDEO });
      const merged = new MediaStream([...current.getAudioTracks(), ...cam.getVideoTracks()]);
      streamRef.current = merged;
      setStream(merged);
      setCameraOn(true);
      setCameraProblem(null);
    } catch (e) {
      setCameraProblem(
        errName(e) === 'NotAllowedError'
          ? 'Camera access was blocked. You can continue without it.'
          : errName(e) === 'NotReadableError'
            ? 'The camera is in use by another app.'
            : 'No camera was found.',
      );
    }
  }, []);

  const stop = useCallback(() => {
    adopt(null);
    setStatus((s) => (s === 'granted' ? 'idle' : s));
  }, [adopt]);

  // Plugging a headset in or out, and permission changes made in the browser's own UI.
  useEffect(() => {
    if (status !== 'granted') return undefined;
    const onChange = () => void refreshDevices();
    navigator.mediaDevices.addEventListener?.('devicechange', onChange);
    let perm: PermissionStatus | null = null;
    const onPerm = () => {
      if (perm?.state === 'denied') {
        adopt(null);
        setStatus('denied');
      }
    };
    navigator.permissions
      ?.query({ name: 'microphone' as PermissionName })
      .then((p) => {
        perm = p;
        p.addEventListener('change', onPerm);
      })
      .catch(() => undefined);
    return () => {
      navigator.mediaDevices.removeEventListener?.('devicechange', onChange);
      perm?.removeEventListener('change', onPerm);
    };
  }, [status, adopt, refreshDevices]);

  // Always release the devices when the page goes away.
  useEffect(
    () => () => {
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    },
    [],
  );

  return {
    status,
    stream,
    audioDevices,
    audioId,
    cameraOn,
    cameraProblem,
    error,
    request,
    selectAudio,
    setCamera,
    stop,
  };
}
