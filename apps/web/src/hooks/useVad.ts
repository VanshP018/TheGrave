import { useEffect, useRef, type RefObject } from 'react';

/**
 * Microphone loudness from an AnalyserNode, written to `levelRef` (0..1, smoothed) every animation frame, so the
 * orb and the level meter can follow the voice without re-rendering React. `noiseFloorRef` tracks the quiet level
 * of the room (adapting during the first 1.5 s and whenever it is quiet) for the barge-in detection of Phase 2.
 * With no stream the level is 0.
 */
export function useVad(stream: MediaStream | null): {
  levelRef: RefObject<number>;
  noiseFloorRef: RefObject<number>;
} {
  const levelRef = useRef(0);
  const noiseFloorRef = useRef(0.01);

  useEffect(() => {
    levelRef.current = 0;
    const track = stream?.getAudioTracks()[0];
    if (!stream || !track) return undefined;
    const AudioCtx =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return undefined;

    let ctx: AudioContext;
    try {
      ctx = new AudioCtx();
    } catch {
      return undefined;
    }
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    const source = ctx.createMediaStreamSource(new MediaStream([track]));
    source.connect(analyser);
    void ctx.resume().catch(() => undefined);
    const data = new Float32Array(analyser.fftSize);
    const startedAt = performance.now();
    let raf = 0;

    const tick = () => {
      analyser.getFloatTimeDomainData(data);
      let sum = 0;
      for (let i = 0; i < data.length; i++) sum += data[i]! * data[i]!;
      const rms = Math.sqrt(sum / data.length);
      // Speech sits around 0.02..0.2 RMS: scale so normal talking reaches most of the range.
      const target = track.enabled ? Math.min(1, rms * 5) : 0;
      const k = target > levelRef.current ? 0.5 : 0.12;
      levelRef.current += (target - levelRef.current) * k;
      const warmup = performance.now() - startedAt < 1500;
      if (warmup || rms < noiseFloorRef.current * 1.5)
        noiseFloorRef.current += (Math.max(rms, 0.002) - noiseFloorRef.current) * 0.05;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      source.disconnect();
      levelRef.current = 0;
      void ctx.close().catch(() => undefined);
    };
  }, [stream]);

  return { levelRef, noiseFloorRef };
}
