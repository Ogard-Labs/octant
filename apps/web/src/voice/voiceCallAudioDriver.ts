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
  readonly initiallyMuted?: boolean | undefined;
  readonly initiallyPaused?: boolean | undefined;
  readonly preferWavClip?: boolean | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly endOfSpeechPauseMs?: number | undefined;
  readonly onTranscript: (utteranceId: string, text: string) => void;
  readonly onLiveCaption?: (speaker: "person" | "agent", text: string, final: boolean) => void;
  readonly onDelegatedRequest?: (request: {
    readonly utteranceId: string;
    readonly spokenText: string;
    readonly reformulatedText?: string | undefined;
    readonly scopeChanged: boolean;
    readonly requiresReview?: boolean | undefined;
  }) => void;
  readonly onStatusNote: (note: string) => void;
  readonly onError: (message: string) => void;
  readonly onTerminalEnd?: (reason: string) => void;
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
const MAX_PRE_SPEECH_BYTES = SPEECH_LOCAL_SAMPLE_RATE * 2;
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
 * Lazy-loaded desktop call audio driver. Returns its control handle
 * synchronously so Mute, Hold-to-Talk release, Needs-you, Escape, pagehide,
 * and End call can always tear down capture immediately — even while
 * `getUserMedia` or a live session handshake is still in flight.
 */
export function createVoiceCallAudioDriver(
  options: VoiceCallAudioDriverOptions,
): VoiceCallAudioDriver {
  const endOfSpeechMs = options.endOfSpeechPauseMs ?? VOICE_CALL_DEFAULT_END_OF_SPEECH_MS;
  const livePlayer = new LivePcmPlayer();
  let disposed = options.signal?.aborted === true;
  let muted = options.initiallyMuted === true;
  let paused = options.initiallyPaused === true;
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
  let startingMicToken: number | undefined;
  let earlyReleaseToken: number | undefined;
  let pendingRestartCapture = false;

  const isAborted = () => disposed || options.signal?.aborted === true;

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

  const terminateFromLiveEvent = (reason: string, isFailure: boolean) => {
    if (disposed) return;
    const handleToClose = liveHandle;
    liveHandle = undefined;
    disposed = true;
    pendingRestartCapture = false;
    captureToken += 1;
    releaseMicrophone();
    livePlayer.dispose();
    if (handleToClose !== undefined) {
      void handleToClose.close().catch(() => undefined);
    }
    if (isFailure) {
      options.onError(reason);
    } else {
      options.onStatusNote(reason);
    }
    options.onTerminalEnd?.(reason);
  };

  const acquireMicStream = async (): Promise<MediaStream | undefined> => {
    if (isAborted()) return undefined;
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
      if (!isAborted()) {
        options.onError("Microphone permission was denied or no microphone is available.");
      }
      return undefined;
    }
  };

  const startLiveBackendSession = async (): Promise<boolean> => {
    if (
      isAborted() ||
      options.backend === "turn-by-turn" ||
      options.client.startLiveVoiceSession === undefined ||
      options.liveProviderInstanceId === undefined ||
      options.liveModelId === undefined
    ) {
      return false;
    }
    try {
      const handle = await options.client.startLiveVoiceSession({
        request: {
          backend: options.backend,
          providerInstanceId: options.liveProviderInstanceId,
          modelId: options.liveModelId,
          target: options.target,
          billingConsentAccepted: true,
          holdToTalk,
          ...(options.language === undefined ? {} : { language: options.language }),
        },
        onEvent: (event: LiveVoiceClientEvent) => {
          if (isAborted()) return;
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
              ...(event.request.requiresReview === undefined
                ? {}
                : { requiresReview: event.request.requiresReview }),
            });
          } else if (event.kind === "failed") {
            terminateFromLiveEvent(event.failure.message, true);
          } else if (event.kind === "ended") {
            terminateFromLiveEvent(event.reason, false);
          }
        },
      });
      if (isAborted()) {
        await handle.close().catch(() => undefined);
        return false;
      }
      liveHandle = handle;
      return true;
    } catch (error) {
      terminateFromLiveEvent(
        error instanceof Error ? error.message : "Could not open live voice session.",
        true,
      );
      return false;
    }
  };

  const startCapture = async () => {
    if (isAborted() || muted || paused || finishingTurn) return;
    if (mediaStream !== undefined) return;
    if (startingMicToken !== undefined) {
      // An obsolete getUserMedia is still settling; restart cleanly as soon as it lands.
      pendingRestartCapture = true;
      return;
    }
    if (options.backend !== "turn-by-turn" && liveHandle === undefined) return;
    pendingRestartCapture = false;
    const token = ++captureToken;
    startingMicToken = token;
    earlyReleaseToken = undefined;
    const acquired = await acquireMicStream();
    if (startingMicToken === token) startingMicToken = undefined;
    const releasedEarly = earlyReleaseToken === token;
    if (releasedEarly) earlyReleaseToken = undefined;
    if (acquired === undefined) return;
    if (isAborted() || muted || paused || token !== captureToken || releasedEarly) {
      for (const track of acquired.getTracks()) track.stop();
      if (releasedEarly && !isAborted()) {
        options.onStatusNote("Hold a moment longer to record a turn.");
      }
      if (
        pendingRestartCapture &&
        !isAborted() &&
        !muted &&
        !paused &&
        !holdToTalk &&
        !finishingTurn
      ) {
        pendingRestartCapture = false;
        void startCapture();
      }
      return;
    }
    mediaStream = acquired;
    recordedBlobs = [];
    recordedPcmChunks = [];
    recordedPcmBytes = 0;
    heardSpeech = false;

    if (options.backend !== "turn-by-turn" && liveHandle !== undefined) {
      const handle = liveHandle;
      stopPcmTap = startPcmFrameCapture(acquired, (pcm) => {
        if (isAborted() || muted || paused || token !== captureToken) return;
        void handle.sendAudio(pcm).catch(() => undefined);
      });
      options.onStatusNote("Live voice connected — listening.");
      return;
    }

    const startFallbackMediaRecorder = () => {
      if (options.preferWavClip === true || mediaRecorder !== undefined) return;
      if (typeof MediaRecorder === "undefined") return;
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
    };

    const preSpeechFrames: Array<Uint8Array> = [];
    let preSpeechBytes = 0;
    const earlyFrames: Array<Uint8Array> = [];
    let earlyBytes = 0;
    let earlyBufferOverflowed = false;
    let readyStream: SpeechTranscriptionStreamHandle | undefined;
    let streamOpening = false;
    let utteranceActive = holdToTalk;

    const openStreamingIfSupported = () => {
      if (
        streamOpening ||
        earlyBufferOverflowed ||
        readyStream !== undefined ||
        !options.streamingSupported ||
        options.client.startTranscriptionStream === undefined
      ) {
        return;
      }
      streamOpening = true;
      const rev = ++captureRevision;
      const abortController = new AbortController();
      streamAbort = abortController;
      void options.client
        .startTranscriptionStream({
          captureRevision: rev,
          ...(options.language === undefined ? {} : { language: options.language }),
          onEvent: () => undefined,
          signal: abortController.signal,
        })
        .then((handle) => {
          if (
            isAborted() ||
            muted ||
            paused ||
            finishingTurn ||
            earlyBufferOverflowed ||
            token !== captureToken
          ) {
            void handle.cancel();
            return;
          }
          streamHandle = handle;
          readyStream = handle;
          for (const frame of earlyFrames.splice(0)) {
            void handle.sendFrame(frame).catch(() => undefined);
          }
        })
        .catch(() => {
          // Stay on bounded clip transcription fallback cleanly.
        });
    };

    const pushActiveFrame = (frame: Uint8Array) => {
      if (recordedPcmBytes + frame.byteLength <= MAX_CLIP_PCM_BYTES) {
        recordedPcmChunks.push(frame);
        recordedPcmBytes += frame.byteLength;
      }
      if (readyStream !== undefined) {
        void readyStream.sendFrame(frame).catch(() => undefined);
      } else if (!earlyBufferOverflowed) {
        if (earlyBytes + frame.byteLength <= MAX_EARLY_BUFFER_BYTES) {
          earlyFrames.push(frame);
          earlyBytes += frame.byteLength;
        } else {
          // Never drop middle words and finish a truncated stream: abort stream
          // setup and transcribe the complete local clip instead.
          earlyBufferOverflowed = true;
          earlyFrames.length = 0;
          streamAbort?.abort();
        }
      }
    };

    const handlePcmFrame = (pcm: Uint8Array) => {
      if (isAborted() || muted || paused || finishingTurn || token !== captureToken) return;
      const copy = Uint8Array.from(pcm);

      if (!holdToTalk) {
        const rms = pcmRms(copy);
        if (!utteranceActive) {
          if (rms >= SPEECH_RMS_THRESHOLD) {
            // Speech crossed the local voice-activity gate: flush pre-speech ring buffer
            // and open streaming only now, so quiet waits never stream silence or hit caps.
            utteranceActive = true;
            heardSpeech = true;
            clearSilenceTimer();
            startFallbackMediaRecorder();
            openStreamingIfSupported();
            for (const buffered of preSpeechFrames.splice(0)) {
              pushActiveFrame(buffered);
            }
            preSpeechBytes = 0;
            pushActiveFrame(copy);
          } else {
            preSpeechFrames.push(copy);
            preSpeechBytes += copy.byteLength;
            while (preSpeechBytes > MAX_PRE_SPEECH_BYTES && preSpeechFrames.length > 0) {
              const dropped = preSpeechFrames.shift();
              if (dropped !== undefined) preSpeechBytes -= dropped.byteLength;
            }
          }
          return;
        }

        pushActiveFrame(copy);
        if (rms >= SPEECH_RMS_THRESHOLD) {
          heardSpeech = true;
          clearSilenceTimer();
        } else if (heardSpeech && silenceTimer === undefined) {
          silenceTimer = setTimeout(() => {
            silenceTimer = undefined;
            if (!isAborted() && !muted && !paused && !holdToTalk && !finishingTurn) {
              void finishTurnNow();
            }
          }, endOfSpeechMs);
        }
        return;
      }

      pushActiveFrame(copy);
    };

    stopPcmTap = startPcmFrameCapture(acquired, handlePcmFrame);
    if (stopPcmTap === undefined) {
      // Web Audio PCM tap unavailable (e.g. headless browser): record clip via MediaRecorder.
      startFallbackMediaRecorder();
    } else if (holdToTalk) {
      startFallbackMediaRecorder();
      openStreamingIfSupported();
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
    if (options.preferWavClip === true && recordedPcmChunks.length > 0) {
      const wav = encodePcm16kWav(concatPcm(recordedPcmChunks));
      return new Blob([Uint8Array.from(wav)], { type: "audio/wav" });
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
    if (isAborted() || finishingTurn) return;
    // Handle quick Hold-to-Talk release while getUserMedia is still resolving.
    if (startingMicToken !== undefined && mediaStream === undefined) {
      earlyReleaseToken = startingMicToken;
      captureToken += 1;
      options.onStatusNote("Hold a moment longer to record a turn.");
      return;
    }
    if (options.backend !== "turn-by-turn") {
      // On a live backend in Hold-to-Talk mode, stop the mic and explicitly commit
      // the spoken turn to the provider so it responds immediately without waiting for VAD.
      if (holdToTalk) {
        captureToken += 1;
        releaseMicrophone();
        await liveHandle?.commitTurn?.().catch(() => undefined);
        options.onStatusNote("Live turn sent — hold to talk again.");
      }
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
        const result = await activeStream.finish();
        transcriptText = result.text.trim();
      }
      if (transcriptText.length === 0 && clip !== undefined && clip.size > 0) {
        const fallback = await options.client.transcribe({
          audio: clip,
          ...(options.language === undefined ? {} : { language: options.language }),
        });
        transcriptText = fallback.text.trim();
      }
      if (!isAborted()) {
        if (transcriptText.length > 0) {
          options.onTranscript(makeUtteranceId(), transcriptText);
        } else {
          options.onStatusNote("Nothing was heard — still listening.");
        }
      }
    } catch (error) {
      if (!isAborted()) {
        options.onError(error instanceof Error ? error.message : "Could not transcribe that turn.");
      }
    } finally {
      activeAbort?.abort();
      finishingTurn = false;
      if (!isAborted() && !muted && !paused && !holdToTalk) {
        void startCapture();
      }
    }
  };

  const dispose = async () => {
    if (disposed) return;
    disposed = true;
    captureToken += 1;
    startingMicToken = undefined;
    earlyReleaseToken = undefined;
    releaseMicrophone();
    livePlayer.dispose();
    const live = liveHandle;
    liveHandle = undefined;
    if (live !== undefined) {
      await live.close().catch(() => undefined);
    }
  };

  const onSignalAbort = () => {
    void dispose();
  };
  options.signal?.addEventListener("abort", onSignalAbort, { once: true });

  const driver: VoiceCallAudioDriver = {
    setMuted(nextMuted) {
      muted = nextMuted;
      if (muted) {
        pendingRestartCapture = false;
        captureToken += 1;
        releaseMicrophone();
      } else if (!paused && !holdToTalk && !isAborted()) {
        void startCapture();
      }
    },
    setPaused(nextPaused) {
      paused = nextPaused;
      if (paused) {
        pendingRestartCapture = false;
        captureToken += 1;
        releaseMicrophone();
      } else if (!muted && !holdToTalk && !isAborted()) {
        void startCapture();
      }
    },
    setHoldToTalk(enabled) {
      holdToTalk = enabled;
      if (liveHandle !== undefined) {
        void liveHandle.setHoldToTalk?.(enabled).catch(() => undefined);
      }
      if (enabled) {
        pendingRestartCapture = false;
        captureToken += 1;
        releaseMicrophone();
      } else if (!muted && !paused && !isAborted()) {
        void startCapture();
      }
    },
    async beginHoldToTalk() {
      if (isAborted() || muted || paused) return;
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
      options.signal?.removeEventListener("abort", onSignalAbort);
      await dispose();
    },
  };

  if (!isAborted()) {
    if (options.backend !== "turn-by-turn") {
      void startLiveBackendSession().then((ok) => {
        if (ok && !isAborted() && !muted && !paused && !holdToTalk) {
          void startCapture();
        }
      });
    } else if (!muted && !paused && !holdToTalk) {
      void startCapture();
    }
  }

  return driver;
}

export async function startVoiceCallAudioDriver(
  options: VoiceCallAudioDriverOptions,
): Promise<VoiceCallAudioDriver> {
  return createVoiceCallAudioDriver(options);
}
