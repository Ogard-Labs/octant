import type {
  LiveVoiceClientEvent,
  LiveVoiceSessionHandle,
  SpeechClient,
  SpeechTranscriptionStreamHandle,
} from "@octant/client-runtime/speech-client";
import type {
  ProviderInstanceId,
  ProviderModelId,
  VoiceCallBackendKind,
  VoiceCallTarget,
} from "@octant/contracts";
import { SPEECH_LOCAL_SAMPLE_RATE, VOICE_CALL_DEFAULT_END_OF_SPEECH_MS } from "@octant/contracts";
import { readMicrophonePreference } from "./microphonePreference";
import { startPcmFrameCapture } from "./pcmStreamCapture";

function encodePcm16kWav(pcm: Uint8Array): Uint8Array {
  const wav = new Uint8Array(44 + pcm.byteLength);
  const view = new DataView(wav.buffer);
  const writeAscii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i += 1) wav[offset + i] = text.charCodeAt(i);
  };
  writeAscii(0, "RIFF");
  view.setUint32(4, 36 + pcm.byteLength, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, SPEECH_LOCAL_SAMPLE_RATE, true);
  view.setUint32(28, SPEECH_LOCAL_SAMPLE_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(36, "data");
  view.setUint32(40, pcm.byteLength, true);
  wav.set(pcm, 44);
  return wav;
}

export interface VoiceCallAudioDriverOptions {
  readonly client: SpeechClient;
  readonly target: VoiceCallTarget;
  readonly backend: VoiceCallBackendKind;
  readonly liveProviderInstanceId?: ProviderInstanceId | undefined;
  readonly liveModelId?: ProviderModelId | undefined;
  readonly language?: string | undefined;
  readonly streamingSupported: boolean;
  readonly holdToTalk: boolean;
  readonly endOfSpeechPauseMs?: number | undefined;
  readonly onTranscript: (utteranceId: string, text: string) => void;
  readonly onLiveCaption?: (speaker: "person" | "agent", text: string, final: boolean) => void;
  readonly onDelegatedRequest?: (request: {
    readonly utteranceId: string;
    readonly spokenText: string;
    readonly reformulatedText?: string | undefined;
    readonly scopeChanged: boolean;
  }) => void;
  readonly onStatusNote: (note: string) => void;
  readonly onError: (message: string) => void;
}

export interface VoiceCallAudioDriver {
  readonly setMuted: (muted: boolean) => void;
  readonly setPaused: (paused: boolean) => void;
  readonly setHoldToTalk: (enabled: boolean) => void;
  readonly beginHoldToTalk: () => Promise<void>;
  readonly finishTurnNow: () => Promise<void>;
  readonly bargeIn: () => void;
  readonly reportToolResult: (callUtteranceId: string, summary: string) => Promise<void>;
  readonly dispose: () => Promise<void>;
}

const SPEECH_RMS_THRESHOLD = 0.015;
const MAX_EARLY_BUFFER_BYTES = 256 * 1024;
const MAX_CLIP_PCM_BYTES = SPEECH_LOCAL_SAMPLE_RATE * 2 * 60;

function makeUtteranceId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `call-utt-${crypto.randomUUID()}`;
  }
  return `call-utt-${String(Date.now())}-${String(Math.random()).slice(2)}`;
}

function pcmRms(pcm: Uint8Array): number {
  const samples = Math.floor(pcm.byteLength / 2);
  if (samples === 0) return 0;
  const view = new DataView(pcm.buffer, pcm.byteOffset, samples * 2);
  let sumSq = 0;
  for (let i = 0; i < samples; i += 1) {
    const normalized = view.getInt16(i * 2, true) / 32768;
    sumSq += normalized * normalized;
  }
  return Math.sqrt(sumSq / samples);
}

function concatPcm(chunks: ReadonlyArray<Uint8Array>): Uint8Array {
  let total = 0;
  for (const chunk of chunks) total += chunk.byteLength;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

class LivePcmPlayer {
  #context: AudioContext | undefined;
  #nextStartTime = 0;
  readonly #sources = new Set<AudioBufferSourceNode>();

  playBase64Pcm(pcmBase64: string, sampleRate: number): void {
    const AudioContextCtor =
      typeof window === "undefined"
        ? undefined
        : (window.AudioContext ??
          (window as { readonly webkitAudioContext?: typeof AudioContext }).webkitAudioContext);
    if (AudioContextCtor === undefined) return;
    try {
      const binary = atob(pcmBase64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
      const samples = Math.floor(bytes.byteLength / 2);
      if (samples === 0) return;
      if (this.#context === undefined) {
        this.#context = new AudioContextCtor({ sampleRate });
        this.#nextStartTime = this.#context.currentTime;
      }
      const ctx = this.#context;
      const audioBuffer = ctx.createBuffer(1, samples, sampleRate);
      const channel = audioBuffer.getChannelData(0);
      const view = new DataView(bytes.buffer, bytes.byteOffset, samples * 2);
      for (let i = 0; i < samples; i += 1) {
        channel[i] = view.getInt16(i * 2, true) / 32768;
      }
      const source = ctx.createBufferSource();
      source.buffer = audioBuffer;
      source.connect(ctx.destination);
      const startAt = Math.max(ctx.currentTime, this.#nextStartTime);
      this.#nextStartTime = startAt + audioBuffer.duration;
      this.#sources.add(source);
      source.onended = () => {
        this.#sources.delete(source);
      };
      source.start(startAt);
    } catch {
      // Ignore malformed audio chunks cleanly.
    }
  }

  stop(): void {
    for (const source of this.#sources) {
      try {
        source.stop();
      } catch {
        // Already ended.
      }
    }
    this.#sources.clear();
    if (this.#context !== undefined) {
      this.#nextStartTime = this.#context.currentTime;
    }
  }

  dispose(): void {
    this.stop();
    const ctx = this.#context;
    this.#context = undefined;
    if (ctx !== undefined) void ctx.close().catch(() => undefined);
  }
}

/**
 * Lazy-loaded desktop call audio driver. Owns the real browser microphone,
 * PCM/clip capture, streaming/clip transcription, optional bidirectional live
 * session transport, and immediate hardware teardown on Mute, Needs-you,
 * Escape, pagehide, or End call.
 */
export async function startVoiceCallAudioDriver(
  options: VoiceCallAudioDriverOptions,
): Promise<VoiceCallAudioDriver> {
  const endOfSpeechMs = options.endOfSpeechPauseMs ?? VOICE_CALL_DEFAULT_END_OF_SPEECH_MS;
  const livePlayer = new LivePcmPlayer();
  let disposed = false;
  let muted = false;
  let paused = false;
  let holdToTalk = options.holdToTalk;
  let captureRevision = 0;

  let mediaStream: MediaStream | undefined;
  let stopPcmTap: (() => void) | undefined;
  let mediaRecorder: MediaRecorder | undefined;
  let recordedBlobs: Array<Blob> = [];
  let recordedPcmChunks: Array<Uint8Array> = [];
  let recordedPcmBytes = 0;
  let streamHandle: SpeechTranscriptionStreamHandle | undefined;
  let streamAbort: AbortController | undefined;
  let liveHandle: LiveVoiceSessionHandle | undefined;
  let finishingTurn = false;
  let heardSpeech = false;
  let silenceTimer: ReturnType<typeof setTimeout> | undefined;
  let captureToken = 0;

  const clearSilenceTimer = () => {
    if (silenceTimer !== undefined) {
      clearTimeout(silenceTimer);
      silenceTimer = undefined;
    }
  };

  const releaseMicrophone = () => {
    clearSilenceTimer();
    heardSpeech = false;
    stopPcmTap?.();
    stopPcmTap = undefined;
    if (mediaRecorder !== undefined) {
      try {
        if (mediaRecorder.state !== "inactive") mediaRecorder.stop();
      } catch {
        // Ignore recorder stop errors during teardown.
      }
      mediaRecorder = undefined;
    }
    if (mediaStream !== undefined) {
      for (const track of mediaStream.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignore track stop errors.
        }
      }
      mediaStream = undefined;
    }
    streamAbort?.abort();
    streamAbort = undefined;
    if (streamHandle !== undefined) {
      const toCancel = streamHandle;
      streamHandle = undefined;
      void toCancel.cancel();
    }
  };

  const acquireMicStream = async (): Promise<MediaStream | undefined> => {
    if (typeof navigator === "undefined" || navigator.mediaDevices?.getUserMedia === undefined) {
      options.onError("Microphone access is not supported in this browser.");
      return undefined;
    }
    const chosenId = readMicrophonePreference();
    const audioConstraint: MediaTrackConstraints | boolean =
      chosenId === undefined ? true : { deviceId: { ideal: chosenId } };
    try {
      return await navigator.mediaDevices.getUserMedia({ audio: audioConstraint });
    } catch {
      options.onError("Microphone permission was denied or no microphone is available.");
      return undefined;
    }
  };

  const startLiveBackendSession = async (): Promise<boolean> => {
    if (
      options.backend === "turn-by-turn" ||
      options.client.startLiveVoiceSession === undefined ||
      options.liveProviderInstanceId === undefined ||
      options.liveModelId === undefined
    ) {
      return false;
    }
    try {
      liveHandle = await options.client.startLiveVoiceSession({
        request: {
          backend: options.backend,
          providerInstanceId: options.liveProviderInstanceId,
          modelId: options.liveModelId,
          target: options.target,
          billingConsentAccepted: true,
          ...(options.language === undefined ? {} : { language: options.language }),
        },
        onEvent: (event: LiveVoiceClientEvent) => {
          if (disposed) return;
          if (event.kind === "caption") {
            options.onLiveCaption?.(event.speaker, event.text, event.final);
          } else if (event.kind === "audio-out") {
            livePlayer.playBase64Pcm(event.pcmBase64, event.sampleRate);
          } else if (event.kind === "delegated-request") {
            options.onDelegatedRequest?.({
              utteranceId: event.request.utteranceId,
              spokenText: event.request.spokenText,
              ...(event.request.reformulatedText === undefined
                ? {}
                : { reformulatedText: event.request.reformulatedText }),
              scopeChanged: event.request.scopeChanged,
            });
          } else if (event.kind === "failed") {
            options.onError(event.failure.message);
          } else if (event.kind === "ended") {
            options.onStatusNote(event.reason);
          }
        },
      });
      return true;
    } catch (error) {
      options.onError(
        error instanceof Error ? error.message : "Could not open live voice session.",
      );
      return false;
    }
  };

  const startCapture = async () => {
    if (disposed || muted || paused || finishingTurn) return;
    if (mediaStream !== undefined) return;
    const token = ++captureToken;
    const acquired = await acquireMicStream();
    if (acquired === undefined) return;
    if (disposed || muted || paused || token !== captureToken) {
      for (const track of acquired.getTracks()) track.stop();
      return;
    }
    mediaStream = acquired;
    recordedBlobs = [];
    recordedPcmChunks = [];
    recordedPcmBytes = 0;
    heardSpeech = false;

    if (typeof MediaRecorder !== "undefined") {
      try {
        const recorder = new MediaRecorder(acquired);
        recorder.ondataavailable = (ev) => {
          if (ev.data.size > 0) recordedBlobs.push(ev.data);
        };
        recorder.start();
        mediaRecorder = recorder;
      } catch {
        mediaRecorder = undefined;
      }
    }

    if (options.backend !== "turn-by-turn" && liveHandle !== undefined) {
      const handle = liveHandle;
      stopPcmTap = startPcmFrameCapture(acquired, (pcm) => {
        if (disposed || muted || paused || token !== captureToken) return;
        void handle.sendAudio(pcm).catch(() => undefined);
      });
      options.onStatusNote("Live voice connected — listening.");
      return;
    }

    const earlyFrames: Array<Uint8Array> = [];
    let earlyBytes = 0;
    let readyStream: SpeechTranscriptionStreamHandle | undefined;

    const handlePcmFrame = (pcm: Uint8Array) => {
      if (disposed || muted || paused || finishingTurn || token !== captureToken) return;
      if (recordedPcmBytes + pcm.byteLength <= MAX_CLIP_PCM_BYTES) {
        recordedPcmChunks.push(Uint8Array.from(pcm));
        recordedPcmBytes += pcm.byteLength;
      }
      if (readyStream !== undefined) {
        void readyStream.sendFrame(pcm).catch(() => undefined);
      } else if (earlyBytes + pcm.byteLength <= MAX_EARLY_BUFFER_BYTES) {
        earlyFrames.push(Uint8Array.from(pcm));
        earlyBytes += pcm.byteLength;
      }

      if (!holdToTalk) {
        const rms = pcmRms(pcm);
        if (rms >= SPEECH_RMS_THRESHOLD) {
          heardSpeech = true;
          clearSilenceTimer();
        } else if (heardSpeech && silenceTimer === undefined) {
          silenceTimer = setTimeout(() => {
            silenceTimer = undefined;
            if (!disposed && !muted && !paused && !holdToTalk && !finishingTurn) {
              void finishTurnNow();
            }
          }, endOfSpeechMs);
        }
      }
    };

    stopPcmTap = startPcmFrameCapture(acquired, handlePcmFrame);

    if (
      stopPcmTap !== undefined &&
      options.streamingSupported &&
      options.client.startTranscriptionStream !== undefined
    ) {
      const rev = ++captureRevision;
      const abortController = new AbortController();
      streamAbort = abortController;
      try {
        const handle = await options.client.startTranscriptionStream({
          captureRevision: rev,
          ...(options.language === undefined ? {} : { language: options.language }),
          onEvent: () => undefined,
          signal: abortController.signal,
        });
        if (disposed || muted || paused || token !== captureToken) {
          void handle.cancel();
          return;
        }
        streamHandle = handle;
        readyStream = handle;
        for (const frame of earlyFrames.splice(0)) {
          void handle.sendFrame(frame).catch(() => undefined);
        }
      } catch {
        // Stay on bounded clip transcription fallback cleanly.
      }
    }
  };

  const stopRecorderClip = async (): Promise<Blob | undefined> => {
    const rec = mediaRecorder;
    mediaRecorder = undefined;
    if (rec !== undefined && rec.state !== "inactive") {
      await new Promise<void>((resolve) => {
        const prevOnStop = rec.onstop;
        rec.onstop = (ev) => {
          prevOnStop?.call(rec, ev);
          resolve();
        };
        try {
          rec.stop();
        } catch {
          resolve();
        }
      });
    }
    if (recordedBlobs.length > 0) {
      return new Blob(recordedBlobs, { type: recordedBlobs[0]?.type || "audio/webm" });
    }
    if (recordedPcmChunks.length > 0) {
      const wav = encodePcm16kWav(concatPcm(recordedPcmChunks));
      return new Blob([Uint8Array.from(wav)], { type: "audio/wav" });
    }
    return undefined;
  };

  const finishTurnNow = async (): Promise<void> => {
    if (disposed || finishingTurn) return;
    if (options.backend !== "turn-by-turn") {
      // Live session handles end-of-turn directly on the provider connection.
      return;
    }
    if (mediaStream === undefined && streamHandle === undefined && mediaRecorder === undefined) {
      return;
    }
    finishingTurn = true;
    clearSilenceTimer();
    stopPcmTap?.();
    stopPcmTap = undefined;

    const activeStream = streamHandle;
    streamHandle = undefined;
    const activeAbort = streamAbort;
    streamAbort = undefined;

    const clip = await stopRecorderClip();
    if (mediaStream !== undefined) {
      for (const track of mediaStream.getTracks()) track.stop();
      mediaStream = undefined;
    }

    try {
      let transcriptText = "";
      if (activeStream !== undefined) {
        try {
          const result = await activeStream.finish();
          transcriptText = result.text.trim();
        } catch {
          transcriptText = "";
        }
      }
      if (transcriptText.length === 0 && clip !== undefined && clip.size > 0) {
        const fallback = await options.client.transcribe({
          audio: clip,
          ...(options.language === undefined ? {} : { language: options.language }),
        });
        transcriptText = fallback.text.trim();
      }
      if (!disposed) {
        if (transcriptText.length > 0) {
          options.onTranscript(makeUtteranceId(), transcriptText);
        } else {
          options.onStatusNote("Nothing was heard — still listening.");
        }
      }
    } catch (error) {
      if (!disposed) {
        options.onError(error instanceof Error ? error.message : "Could not transcribe that turn.");
      }
    } finally {
      activeAbort?.abort();
      finishingTurn = false;
      if (!disposed && !muted && !paused && !holdToTalk) {
        void startCapture();
      }
    }
  };

  if (options.backend !== "turn-by-turn") {
    const ok = await startLiveBackendSession();
    if (!ok) {
      disposed = true;
      livePlayer.dispose();
      return {
        setMuted: () => undefined,
        setPaused: () => undefined,
        setHoldToTalk: () => undefined,
        beginHoldToTalk: async () => undefined,
        finishTurnNow: async () => undefined,
        bargeIn: () => undefined,
        reportToolResult: async () => undefined,
        dispose: async () => undefined,
      };
    }
  }

  if (!holdToTalk) {
    await startCapture();
  }

  return {
    setMuted(nextMuted) {
      muted = nextMuted;
      if (muted) {
        captureToken += 1;
        releaseMicrophone();
      } else if (!paused && !holdToTalk && !disposed) {
        void startCapture();
      }
    },
    setPaused(nextPaused) {
      paused = nextPaused;
      if (paused) {
        captureToken += 1;
        releaseMicrophone();
      } else if (!muted && !holdToTalk && !disposed) {
        void startCapture();
      }
    },
    setHoldToTalk(enabled) {
      holdToTalk = enabled;
      if (enabled) {
        captureToken += 1;
        releaseMicrophone();
      } else if (!muted && !paused && !disposed) {
        void startCapture();
      }
    },
    async beginHoldToTalk() {
      if (disposed || muted || paused) return;
      await startCapture();
    },
    finishTurnNow,
    bargeIn() {
      livePlayer.stop();
      if (liveHandle !== undefined) {
        void liveHandle.interrupt().catch(() => undefined);
      }
    },
    async reportToolResult(callUtteranceId, summary) {
      if (liveHandle !== undefined) {
        await liveHandle.reportToolResult(callUtteranceId, summary).catch(() => undefined);
      }
    },
    async dispose() {
      if (disposed) return;
      disposed = true;
      captureToken += 1;
      releaseMicrophone();
      livePlayer.dispose();
      const live = liveHandle;
      liveHandle = undefined;
      if (live !== undefined) {
        await live.close();
      }
    },
  };
}
