import {
  SpeechClientFailure,
  type SpeechTranscriptionStreamHandle,
} from "@octant/client-runtime/speech-client";
import type { SpeechStreamEvent } from "@octant/contracts";
import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useComposerNoticeSink } from "../composer/ComposerNotice";
import type { ComposerInputElement } from "../composer/ComposerInput";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantSpinner } from "../ui/base/OctantSpinner";
import { Mic, Stop } from "../ui/icons";
import { appendTranscript } from "./appendTranscript";
import {
  ComposerDictationContext,
  preloadDictationPill,
  type ComposerDictation,
} from "./composerDictation";
import { useReadAloudController } from "./ReadAloudContext";
import { useSpeechCapability } from "./SpeechCapabilityContext";
import { useDictationShortcut } from "./useDictationShortcut";
import { MAX_VOICE_RECORDING_MS, useVoiceRecorder } from "./voiceRecorder";

export interface ComposerVoiceButtonProps {
  /**
   * The draft the words are for. A dictation belongs to it: when the composer
   * turns to another thread or draft, the microphone stops and nothing lands.
   */
  readonly scope: string;
  /** Receives what puts the words at the end of a draft. Nothing is sent. */
  readonly onTranscript: (append: (draft: string) => string) => void;
  readonly disabled?: boolean | undefined;
  /** Optional BCP-47 hint forwarded to transcription. */
  readonly language?: string | undefined;
}

type Phase =
  | { readonly kind: "ready" }
  | { readonly kind: "transcribing" }
  | { readonly kind: "interrupted"; readonly message: string; readonly confirmedText: string }
  | { readonly kind: "failed"; readonly message: string };

interface ActiveStreamSession {
  readonly captureRevision: number;
  readonly handle: SpeechTranscriptionStreamHandle;
  readonly stopPcm: (() => void) | undefined;
  readonly abortController: AbortController;
  readonly helpers: typeof import("./pcmStreamCapture");
  state: import("./pcmStreamCapture").StreamingTranscriptState;
}

/**
 * The microphone, just before Send. It exists only while the host reports
 * transcription `ready` and this browser can record; otherwise the composer
 * looks exactly as it did before voice shipped. Pressed again it stops: the
 * finished clip goes to the host and comes back as text for the draft, and the
 * person still reads it and presses send. Meanwhile the composer's pill says
 * how it goes and Send waits, both through {@link ComposerDictationContext}.
 */
export function ComposerVoiceButton(props: ComposerVoiceButtonProps) {
  return <VoiceButton key={props.scope} {...props} />;
}

function VoiceButton(props: ComposerVoiceButtonProps) {
  const speech = useSpeechCapability();
  const readAloudController = useReadAloudController();
  const recorder = useVoiceRecorder();
  const { state } = recorder;
  const [phase, setPhase] = useState<Phase>({ kind: "ready" });
  const [dismissedFailure, setDismissedFailure] = useState<string | undefined>(undefined);
  const [refusedSends, setRefusedSends] = useState(0);
  const [outcome, setOutcome] = useState("");
  const [livePreview, setLivePreview] = useState<{
    readonly confirmedText: string;
    readonly provisionalText: string;
  }>({ confirmedText: "", provisionalText: "" });
  const requestId = useRef(0);
  const captureRevisionRef = useRef(0);
  const currentRouteKey = JSON.stringify(speech.status.transcription);
  const currentRouteKeyRef = useRef(currentRouteKey);
  currentRouteKeyRef.current = currentRouteKey;
  const captureRouteKeyRef = useRef(currentRouteKey);
  const activeStreamRef = useRef<ActiveStreamSession | undefined>(undefined);
  const pendingStartupCleanupRef = useRef<(() => void) | undefined>(undefined);
  const anchor = useRef<HTMLSpanElement>(null);
  const onTranscript = useRef(props.onTranscript);
  onTranscript.current = props.onTranscript;

  const client = speech.client;
  const ready = speech.status.transcription.status === "ready" && client !== undefined;
  const canStream =
    ready && speech.streamingSupported === true && client.startTranscriptionStream !== undefined;

  const teardownStream = useCallback((sendCancel: boolean) => {
    const cleanupStartup = pendingStartupCleanupRef.current;
    pendingStartupCleanupRef.current = undefined;
    cleanupStartup?.();
    const active = activeStreamRef.current;
    activeStreamRef.current = undefined;
    setLivePreview({ confirmedText: "", provisionalText: "" });
    if (active === undefined) return;
    active.stopPcm?.();
    active.abortController.abort();
    if (sendCancel) void active.handle.cancel();
  }, []);

  const commitTranscriptText = useCallback(
    (text: string) => {
      const prompt = promptBeside(anchor.current);
      const away = keyboardLeftWithDictation(anchor.current);
      const follows = away || (prompt?.selectionEnd ?? 0) >= (prompt?.value.length ?? 0);
      flushSync(() => {
        setPhase({ kind: "ready" });
        setOutcome(wordsAdded(text));
        onTranscript.current((draft) => appendTranscript(props.scope, draft, text));
      });
      if (follows) prompt?.setSelectionRange(prompt.value.length, prompt.value.length);
      if (away) prompt?.focus();
    },
    [props.scope],
  );

  const finish = async () => {
    const id = ++requestId.current;
    // Said before the clip is closed, so Send never comes back in between.
    setPhase({ kind: "transcribing" });
    const streamSession = activeStreamRef.current;
    if (streamSession !== undefined) {
      streamSession.stopPcm?.();
      activeStreamRef.current = undefined;
      setLivePreview({ confirmedText: "", provisionalText: "" });
      // Keep the full recorded clip so we can fall back cleanly if the stream
      // failed or dropped frames instead of silently losing the person's speech.
      const fallbackClip = await recorder.stop();
      if (id !== requestId.current) {
        void streamSession.handle.cancel();
        return;
      }
      try {
        const result = await streamSession.handle.finish();
        if (id !== requestId.current) return;
        const reconciled = streamSession.helpers.applyStreamingTranscriptEvent(
          streamSession.state,
          { kind: "completed", text: result.text },
        );
        const finalText = streamSession.helpers.finalizeStreamingTranscript(
          reconciled,
          props.scope,
        );
        if (finalText.trim().length > 0) {
          commitTranscriptText(finalText);
          return;
        }
        // Empty completed stream with a recorded clip on the same route: one single bounded clip attempt.
        if (
          fallbackClip !== undefined &&
          client !== undefined &&
          captureRouteKeyRef.current === currentRouteKeyRef.current
        ) {
          try {
            const clipTranscript = await client.transcribe({
              audio: fallbackClip.audio,
              ...(props.language === undefined ? {} : { language: props.language }),
            });
            if (id !== requestId.current) return;
            if (clipTranscript.text.trim().length > 0) {
              commitTranscriptText(clipTranscript.text);
              return;
            }
          } catch (clipError) {
            if (id !== requestId.current) return;
            const clipMessage =
              clipError instanceof SpeechClientFailure
                ? clipError.message
                : "Could not transcribe that recording.";
            setPhase({ kind: "failed", message: clipMessage });
            return;
          }
        }
        setPhase({ kind: "failed", message: "Nothing was heard in that recording." });
      } catch (error) {
        if (id !== requestId.current) return;
        // Never silently re-upload audio to a paid endpoint after a live stream failed;
        // surface confirmed-text recovery or the error so the person decides.
        const confirmed = streamSession.helpers.recoverableConfirmedTranscript(
          streamSession.state,
          props.scope,
        );
        const message =
          error instanceof SpeechClientFailure
            ? error.message
            : "Live dictation stopped before finishing.";
        if (confirmed.length > 0) {
          setPhase({ kind: "interrupted", message, confirmedText: confirmed });
        } else {
          setPhase({ kind: "failed", message });
        }
      }
      return;
    }

    const recording = await recorder.stop();
    if (id !== requestId.current) return;
    if (recording === undefined || client === undefined) {
      setPhase({ kind: "ready" });
      return;
    }
    try {
      const transcript = await client.transcribe({
        audio: recording.audio,
        ...(props.language === undefined ? {} : { language: props.language }),
      });
      if (id !== requestId.current) return;
      if (transcript.text.trim().length === 0) {
        setPhase({ kind: "failed", message: "Nothing was heard in that recording." });
        return;
      }
      commitTranscriptText(transcript.text);
    } catch (error) {
      if (id !== requestId.current) return;
      setPhase({
        kind: "failed",
        message:
          error instanceof SpeechClientFailure
            ? error.message
            : "The recording could not be transcribed.",
      });
    }
  };

  // The recorder stops a forgotten dictation itself; the clip is still
  // transcribed, because the words spoken before the limit were meant.
  const overLimit = state.kind === "recording" && recorder.elapsedMs >= MAX_VOICE_RECORDING_MS;
  useEffect(() => {
    if (overLimit) void finish();
    // `finish` closes over the current recorder and client; re-running on
    // every render would restart the effect without the limit having moved.
  }, [overLimit]);

  // A transcription that is still in flight when the endpoint disappears must
  // not land in a composer that no longer offers voice.
  useEffect(() => {
    if (!ready) {
      requestId.current += 1;
      teardownStream(true);
      recorder.cancel();
      setPhase({ kind: "ready" });
    }
  }, [ready, teardownStream]);
  // Nor in the draft another thread's composer holds by then.
  useEffect(
    () => () => {
      requestId.current += 1;
      teardownStream(true);
    },
    [teardownStream],
  );

  const rawFailure =
    phase.kind === "failed"
      ? phase.message
      : state.kind === "unavailable"
        ? state.reason
        : undefined;
  const failure = rawFailure === dismissedFailure ? undefined : rawFailure;
  useComposerNoticeSink(
    "dictation",
    failure === undefined || !ready || !recorder.supported
      ? undefined
      : {
          key: "dictation",
          tone: "warning",
          role: "alert",
          title: "Couldn't dictate",
          text: failure,
          onDismiss: () => {
            setPhase((current) => (current.kind === "failed" ? { kind: "ready" } : current));
            setDismissedFailure(failure);
          },
        },
  );

  const recording = phase.kind !== "transcribing" && state.kind === "recording";
  const starting = state.kind === "requesting";
  const dictating =
    phase.kind === "transcribing"
      ? "transcribing"
      : recording
        ? "recording"
        : starting
          ? "starting"
          : phase.kind === "interrupted"
            ? "transcribing"
            : undefined;
  const { cancel: cancelRecording, listen } = recorder;
  const cancel = useCallback(() => {
    if (keyboardLeftWithDictation(anchor.current)) promptBeside(anchor.current)?.focus();
    requestId.current += 1;
    teardownStream(true);
    cancelRecording();
    setPhase({ kind: "ready" });
    setOutcome("Dictation cancelled");
  }, [cancelRecording, teardownStream]);
  const keepConfirmed = useCallback(() => {
    if (phase.kind !== "interrupted") return;
    commitTranscriptText(phase.confirmedText);
  }, [commitTranscriptText, phase]);
  const refuseSend = useCallback(() => setRefusedSends((count) => count + 1), []);
  const begin = () => {
    readAloudController?.silenceForTakeover();
    preloadDictationPill();
    setDismissedFailure(undefined);
    setPhase({ kind: "ready" });
    setRefusedSends(0);
    setOutcome("");
    teardownStream(true);
    const id = ++requestId.current;
    const captureRevision = ++captureRevisionRef.current;
    captureRouteKeyRef.current = currentRouteKey;

    void (async () => {
      await recorder.start();
      if (
        id !== requestId.current ||
        !canStream ||
        client?.startTranscriptionStream === undefined
      ) {
        return;
      }
      // Never open a host or provider streaming session when microphone capture
      // failed or was denied (no live MediaStream available).
      const mediaStream = recorder.mediaStream();
      if (mediaStream === undefined) return;
      let earlyStopPcm: (() => void) | undefined;
      try {
        const helpers = await import("./pcmStreamCapture");
        if (id !== requestId.current) return;
        // Start tapping PCM immediately and buffer frames spoken while the
        // streaming connection opens so opening words are never dropped.
        const earlyFrames: Array<Uint8Array> = [];
        let earlyBytes = 0;
        let earlyBufferOverflowed = false;
        const MAX_EARLY_BUFFER_BYTES = 256 * 1024;
        let readyHandle: SpeechTranscriptionStreamHandle | undefined;
        let startupAbortRef: AbortController | undefined;
        earlyStopPcm = helpers.startPcmFrameCapture(mediaStream, (pcm) => {
          if (id !== requestId.current) return;
          if (readyHandle !== undefined) {
            void readyHandle.sendFrame(pcm).catch(() => undefined);
            return;
          }
          if (earlyBufferOverflowed) return;
          if (earlyBytes + pcm.byteLength <= MAX_EARLY_BUFFER_BYTES) {
            earlyFrames.push(Uint8Array.from(pcm));
            earlyBytes += pcm.byteLength;
          } else {
            // Never silently drop early speech and commit an incomplete stream:
            // abort stream setup so the full local recording uses bounded clip mode.
            earlyBufferOverflowed = true;
            earlyFrames.length = 0;
            startupAbortRef?.abort();
          }
        });
        if (earlyStopPcm === undefined) {
          // AudioContext PCM capture unavailable: stay in bounded clip mode cleanly.
          return;
        }
        const abortController = new AbortController();
        startupAbortRef = abortController;
        const stopEarly = earlyStopPcm;
        pendingStartupCleanupRef.current = () => {
          stopEarly();
          abortController.abort();
        };
        let streamState = helpers.createStreamingTranscriptState(props.scope, captureRevision);
        const handleEvent = (event: SpeechStreamEvent) => {
          if (id !== requestId.current) return;
          streamState = helpers.applyStreamingTranscriptEvent(streamState, event);
          const current = activeStreamRef.current;
          if (current !== undefined && current.captureRevision === captureRevision) {
            current.state = streamState;
          }
          if (event.kind === "interrupted" || event.kind === "failed") {
            const confirmed = helpers.recoverableConfirmedTranscript(streamState, props.scope);
            const message = event.kind === "interrupted" ? event.reason : event.error;
            teardownStream(false);
            recorder.cancel();
            if (confirmed.length > 0) {
              setPhase({ kind: "interrupted", message, confirmedText: confirmed });
            } else {
              setPhase({ kind: "failed", message });
            }
            return;
          }
          setLivePreview({
            confirmedText: helpers.streamingConfirmedText(streamState),
            provisionalText: helpers.streamingProvisionalText(streamState),
          });
        };

        const handle = await client.startTranscriptionStream({
          captureRevision,
          ...(props.language === undefined ? {} : { language: props.language }),
          onEvent: handleEvent,
          signal: abortController.signal,
        });
        pendingStartupCleanupRef.current = undefined;
        if (id !== requestId.current || earlyBufferOverflowed) {
          earlyStopPcm();
          void handle.cancel();
          return;
        }
        readyHandle = handle;
        for (const buffered of earlyFrames.splice(0)) {
          void handle.sendFrame(buffered).catch(() => undefined);
        }
        activeStreamRef.current = {
          captureRevision,
          handle,
          stopPcm: earlyStopPcm,
          abortController,
          helpers,
          state: streamState,
        };
      } catch {
        pendingStartupCleanupRef.current = undefined;
        earlyStopPcm?.();
        // Streaming could not establish before capture: leave the active
        // recorder in bounded clip mode so the person's recording still works.
      }
    })();
  };

  const publish = useContext(ComposerDictationContext);
  const startedAt = state.kind === "recording" ? state.startedAt : undefined;
  const interruptedNotice = phase.kind === "interrupted" ? phase.message : undefined;
  useLayoutEffect(() => {
    if (dictating === undefined) return undefined;
    publish?.({
      phase: dictating,
      refusedSends,
      refuseSend,
      cancel,
      ...(dictating === "recording" ? { startedAt, listen } : {}),
      ...(activeStreamRef.current !== undefined ? { streaming: true } : {}),
      ...(livePreview.confirmedText.length > 0 ? { confirmedText: livePreview.confirmedText } : {}),
      ...(livePreview.provisionalText.length > 0
        ? { provisionalText: livePreview.provisionalText }
        : {}),
      ...(interruptedNotice === undefined ? {} : { interruptedNotice, keepConfirmed }),
    });
    return () => publish?.(undefined);
  }, [
    publish,
    dictating,
    startedAt,
    listen,
    refusedSends,
    refuseSend,
    cancel,
    livePreview.confirmedText,
    livePreview.provisionalText,
    interruptedNotice,
    keepConfirmed,
  ]);

  useDictationShortcut({
    enabled: ready && recorder.supported && props.disabled !== true && dictating === undefined,
    recording,
    starting,
    active: dictating !== undefined,
    anchor,
    start: begin,
    stop: () => void finish(),
    cancel,
    refuseSend,
  });

  if (!ready || !recorder.supported) return null;
  return (
    <span className="composer-voice" ref={anchor}>
      <MicrophoneButton
        disabled={props.disabled === true}
        onPress={() => {
          if (recording) void finish();
          else begin();
        }}
        phase={dictating}
      />
      <span className="sr-only" role="status">
        {outcome}
      </span>
    </span>
  );
}

/**
 * The control itself: a microphone, the stop while one records, and a spinner
 * while it starts or its clip is read. The keyboard stays on it while it waits.
 */
export function MicrophoneButton({
  phase,
  disabled = false,
  onPress,
}: {
  readonly phase: ComposerDictation["phase"] | undefined;
  readonly disabled?: boolean | undefined;
  readonly onPress: () => void;
}) {
  const recording = phase === "recording";
  const waiting = phase === "starting" || phase === "transcribing";
  const label = recording
    ? "Stop dictating"
    : phase === "transcribing"
      ? "Turning speech into text…"
      : phase === "starting"
        ? "Starting microphone…"
        : "Dictate message";
  return (
    <OctantButton
      aria-label={label}
      aria-pressed={recording}
      className="composer-voice__button"
      data-recording={recording ? "true" : undefined}
      disabled={waiting || (!recording && disabled)}
      focusableWhenDisabled={waiting}
      onClick={onPress}
      size="icon"
      title={label}
      type="button"
      variant="ghost"
    >
      {waiting ? (
        <OctantSpinner />
      ) : recording ? (
        <Stop aria-hidden="true" size={16} weight="fill" />
      ) : (
        <Mic aria-hidden="true" size={16} />
      )}
    </OctantButton>
  );
}

/** What was added, for a person who cannot see it land in the prompt. */
function wordsAdded(transcript: string): string {
  if (typeof Intl.Segmenter !== "function") return "Words added";
  const segments = new Intl.Segmenter(undefined, { granularity: "word" }).segment(transcript);
  const count = [...segments].filter((segment) => segment.isWordLike === true).length;
  return `Added ${String(count)} ${count === 1 ? "word" : "words"}`;
}

function promptBeside(anchor: HTMLElement | null): ComposerInputElement | undefined {
  const composer = anchor?.closest(".composer");
  return composer?.querySelector<ComposerInputElement>(".composer-input") ?? undefined;
}

/**
 * Whether the keyboard is on a control that ends with the dictation, or on
 * nothing: it then goes to the prompt, where the words are read and sent. A
 * finger is left alone, since focus would raise the on-screen keyboard.
 */
function keyboardLeftWithDictation(anchor: HTMLElement | null): boolean {
  if (globalThis.matchMedia?.("(pointer: coarse)").matches === true) return false;
  const at = document.activeElement;
  return (
    at === null ||
    at === document.body ||
    anchor?.contains(at) === true ||
    at.closest(".dictation-pill") !== null
  );
}
