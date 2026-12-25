/** How often a level is read: often enough to follow speech, seldom enough to cost nothing. */
export const VOICE_LEVEL_INTERVAL_MS = 64;

/** The quietest and the loudest a level tells apart, in decibels under full scale. */
const QUIET_DB = -60;
const LOUD_DB = -15;

/** How loud one stretch of sound is, 0 (nothing) to 1 (loud speech). */
export function loudnessOf(samples: Float32Array): number {
  let sum = 0;
  for (const sample of samples) sum += sample * sample;
  if (sum === 0) return 0;
  const decibels = 10 * Math.log10(sum / samples.length);
  return Math.min(1, Math.max(0, (decibels - QUIET_DB) / (LOUD_DB - QUIET_DB)));
}

/**
 * Reads how loud a recorder's own stream is until the returned function is
 * called. The sound is measured and dropped: nothing is played back, kept or
 * sent. `undefined` where this browser cannot measure it. A reader the browser
 * holds back says nothing, so silence is only ever reported when it was heard.
 */
export function readVoiceLevel(
  stream: MediaStream,
  heard: (level: number) => void,
): (() => void) | undefined {
  if (typeof AudioContext === "undefined") return undefined;
  let context: AudioContext | undefined;
  try {
    context = new AudioContext();
    const analyser = context.createAnalyser();
    context.createMediaStreamSource(stream).connect(analyser);
    return measure(context, analyser, heard);
  } catch {
    void context?.close();
    return undefined;
  }
}

function measure(
  context: AudioContext,
  analyser: AnalyserNode,
  heard: (level: number) => void,
): () => void {
  if (context.state === "suspended") void context.resume().catch(() => undefined);
  const samples = new Float32Array(analyser.fftSize);
  const timer = setInterval(() => {
    if (context.state !== "running") return;
    analyser.getFloatTimeDomainData(samples);
    heard(loudnessOf(samples));
  }, VOICE_LEVEL_INTERVAL_MS);
  let stopped = false;
  return () => {
    if (stopped) return;
    stopped = true;
    clearInterval(timer);
    void context.close();
  };
}
