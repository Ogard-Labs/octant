import { SpeechClientFailure } from "@octant/client-runtime/speech-client";
import { Mic, Square, X } from "../ui/icons";
import { useEffect, useRef, useState } from "react";
import { useComposerNoticeSink } from "../composer/ComposerNotice";
import { OctantButton } from "../ui/base/OctantButton";
import { useSpeechCapability } from "./SpeechCapabilityContext";
import { useDictationShortcut } from "./useDictationShortcut";
import { formatRecordingDuration, MAX_VOICE_RECORDING_MS, useVoiceRecorder } from "./voiceRecorder";
import { OctantSpinner } from "../ui/base/OctantSpinner";

export interface ComposerVoiceButtonProps {
  /** Receives the transcript; the caller appends it to its draft. Nothing is sent. */
  readonly onTranscript: (transcript: string) => void;
  readonly disabled?: boolean | undefined;
  /** Optional BCP-47 hint forwarded to transcription. */
  readonly language?: string | undefined;
}

type Phase =
  | { readonly kind: "ready" }
  | { readonly kind: "transcribing" }
  | { readonly kind: "failed"; readonly message: string };

/**
 * The microphone beside a composer's attach control. It exists only while the
 * host reports transcription `ready` and this browser can record; otherwise
 * the composer looks exactly as it did before voice shipped. A finished clip
 * goes to the host and comes back as text the caller appends — the person
 * still reads it and presses send.
 */
export function ComposerVoiceButton(props: ComposerVoiceButtonProps) {
  const speech = useSpeechCapability();
  const recorder = useVoiceRecorder();
  const [phase, setPhase] = useState<Phase>({ kind: "ready" });
  const [dismissedFailure, setDismissedFailure] = useState<string | undefined>(undefined);
  const requestId = useRef(0);
  const anchor = useRef<HTMLSpanElement>(null);
  const onTranscript = useRef(props.onTranscript);
  onTranscript.current = props.onTranscript;

  const client = speech.client;
  const ready = speech.status.transcription.status === "ready" && client !== undefined;

  const finish = async () => {
    const recording = await recorder.stop();
    if (recording === undefined || client === undefined) return;
    const id = ++requestId.current;
    setPhase({ kind: "transcribing" });
    try {
      const transcript = await client.transcribe({
        audio: recording.audio,
        ...(props.language === undefined ? {} : { language: props.language }),
      });
      if (id !== requestId.current) return;
      setPhase({ kind: "ready" });
      if (transcript.text.trim().length === 0) {
        setPhase({ kind: "failed", message: "Nothing was heard in that recording." });
        return;
      }
      onTranscript.current(transcript.text);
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
  const overLimit =
    recorder.state.kind === "recording" && recorder.elapsedMs >= MAX_VOICE_RECORDING_MS;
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
      recorder.cancel();
      setPhase({ kind: "ready" });
    }
  }, [ready]);

  // Inside a thread composer the failure is said in its notice card, where it
  // wraps; standing alone the control says it beside itself.
  const rawFailure =
    phase.kind === "failed"
      ? phase.message
      : recorder.state.kind === "unavailable"
        ? recorder.state.reason
        : undefined;
  const failure =
    rawFailure !== undefined && rawFailure !== dismissedFailure ? rawFailure : undefined;
  const dismissFailure = () => {
    setPhase((current) => (current.kind === "failed" ? { kind: "ready" } : current));
    if (rawFailure !== undefined) setDismissedFailure(rawFailure);
  };
  const said = useComposerNoticeSink(
    "dictation",
    failure === undefined || !ready || !recorder.supported
      ? undefined
      : {
          key: "dictation",
          tone: "warning",
          role: "alert",
          text: failure,
          action: (
            <OctantButton onClick={dismissFailure} size="sm" type="button" variant="secondary">
              Dismiss
            </OctantButton>
          ),
        },
  );

  const recording = recorder.state.kind === "recording";
  const busy = recorder.state.kind === "requesting" || phase.kind === "transcribing";
  const begin = () => {
    setDismissedFailure(undefined);
    setPhase({ kind: "ready" });
    void recorder.start();
  };
  const cancel = () => {
    requestId.current += 1;
    recorder.cancel();
    setPhase({ kind: "ready" });
  };
  useDictationShortcut({
    enabled: ready && recorder.supported && props.disabled !== true && !busy,
    recording,
    starting: recorder.state.kind === "requesting",
    anchor,
    start: begin,
    stop: () => void finish(),
    cancel,
  });

  if (!ready || !recorder.supported) return null;
  const label = recording
    ? "Stop dictating"
    : phase.kind === "transcribing"
      ? "Transcribing…"
      : recorder.state.kind === "requesting"
        ? "Starting microphone…"
        : "Dictate message";

  return (
    <span className="composer-voice" ref={anchor}>
      {recording ? (
        <>
          <OctantButton
            aria-label="Cancel dictating"
            className="composer-voice__cancel"
            onClick={cancel}
            size="icon-sm"
            title="Cancel dictating (Esc)"
            type="button"
            variant="ghost"
          >
            <X aria-hidden="true" size={14} />
          </OctantButton>
          <span aria-live="off" className="composer-voice__timer">
            {formatRecordingDuration(recorder.elapsedMs)}
          </span>
        </>
      ) : null}
      <OctantButton
        aria-label={label}
        aria-pressed={recording}
        className="composer-voice__button"
        data-recording={recording ? "true" : undefined}
        disabled={!recording && (props.disabled === true || busy)}
        onClick={() => {
          if (recording) {
            void finish();
            return;
          }
          begin();
        }}
        size="icon"
        title={label}
        type="button"
        variant={recording ? "destructive" : "ghost"}
      >
        {busy ? (
          <OctantSpinner />
        ) : recording ? (
          <Square aria-hidden="true" fill="currentColor" size={12} />
        ) : (
          <Mic aria-hidden="true" size={16} />
        )}
      </OctantButton>
      {failure === undefined || said ? null : (
        /* ui-boundary-exception: compact-status */
        <span className="composer-voice__error" role="alert">
          {failure}
        </span>
      )}
    </span>
  );
}
