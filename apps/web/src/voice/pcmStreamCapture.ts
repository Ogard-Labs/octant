import { SPEECH_LOCAL_SAMPLE_RATE, SPEECH_STREAM_MAX_FRAME_BYTES } from "@octant/contracts";
export {
  applyStreamingTranscriptEvent,
  createStreamingTranscriptState,
  finalizeStreamingTranscript,
  recoverableConfirmedTranscript,
  streamingConfirmedText,
  streamingProvisionalText,
  type StreamingTranscriptState,
} from "@octant/domain/streaming-dictation-policy";

/**
 * Taps an active microphone `MediaStream` and emits bounded 16 kHz mono Int16
 * PCM frames in memory (never written to disk). Loaded lazily only when live
 * streaming dictation starts so the initial renderer bundle stays untouched.
 */
export function startPcmFrameCapture(
  stream: MediaStream,
  onFrame: (pcm: Uint8Array) => void,
): (() => void) | undefined {
  const AudioCtx =
    typeof window !== "undefined" && typeof window.AudioContext === "function"
      ? window.AudioContext
      : undefined;
  if (typeof AudioCtx !== "function") return undefined;

  let context: AudioContext | undefined;
  let source: MediaStreamAudioSourceNode;
  let processor: ScriptProcessorNode;
  let closed = false;
  try {
    context = new AudioCtx();
    source = context.createMediaStreamSource(stream);
    processor = context.createScriptProcessor(4096, 1, 1);
    const inputRate = context.sampleRate || SPEECH_LOCAL_SAMPLE_RATE;

    processor.onaudioprocess = (event: AudioProcessingEvent) => {
      if (closed) return;
      const channel = event.inputBuffer.getChannelData(0);
      if (channel.length === 0) return;
      const pcm = downsampleToInt16Pcm(channel, inputRate, SPEECH_LOCAL_SAMPLE_RATE);
      if (pcm.byteLength === 0) return;
      for (let offset = 0; offset < pcm.byteLength; offset += SPEECH_STREAM_MAX_FRAME_BYTES) {
        const end = Math.min(pcm.byteLength, offset + SPEECH_STREAM_MAX_FRAME_BYTES);
        const slice = pcm.subarray(offset, end);
        if (slice.byteLength >= 2 && slice.byteLength % 2 === 0) {
          onFrame(slice);
        }
      }
    };

    source.connect(processor);
    processor.connect(context.destination);
  } catch {
    closed = true;
    try {
      void context?.close();
    } catch {
      // Ignore cleanup failures in torn-down audio contexts.
    }
    return undefined;
  }

  return () => {
    if (closed) return;
    closed = true;
    try {
      processor.onaudioprocess = null;
      source.disconnect();
      processor.disconnect();
      void context?.close();
    } catch {
      // Ignore cleanup failures in torn-down audio contexts.
    }
  };
}

/** Resamples mono float samples [-1, 1] to 16-bit little-endian PCM at `targetRate`. */
export function downsampleToInt16Pcm(
  samples: Float32Array,
  sourceRate: number,
  targetRate: number,
): Uint8Array {
  if (samples.length === 0 || sourceRate <= 0 || targetRate <= 0) return new Uint8Array(0);
  const ratio = sourceRate / targetRate;
  const targetLength = Math.max(1, Math.floor(samples.length / ratio));
  const buffer = new ArrayBuffer(targetLength * 2);
  const view = new DataView(buffer);
  for (let i = 0; i < targetLength; i += 1) {
    const start = Math.floor(i * ratio);
    const end = Math.min(samples.length, Math.max(start + 1, Math.floor((i + 1) * ratio)));
    let sum = 0;
    for (let j = start; j < end; j += 1) sum += samples[j] ?? 0;
    const averaged = sum / Math.max(1, end - start);
    const clamped = Math.max(-1, Math.min(1, averaged));
    const int16 = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
    view.setInt16(i * 2, int16, true);
  }
  return new Uint8Array(buffer);
}
