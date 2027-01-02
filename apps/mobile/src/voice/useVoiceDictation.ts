import { useEffect, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";
import { transcribeMobileClip, type MobileRemoteTransport } from "@octant/client-runtime";
import { useExpoVoiceRecorder } from "./expoVoiceRecorder";
import { useVoiceSource } from "./useVoiceSource";
import { VoiceDictation, type VoiceDictationView } from "./voiceDictation";
import type { MobileVoiceRecorderPort } from "./voiceRecorderPort";
import { t, tShared } from "../language/translate";

/** What a composer needs to draw its microphone; absent, it draws none. */
export interface ComposerVoice {
  readonly state: "idle" | "recording" | "transcribing";
  /** Keep the interruption notice without drawing a microphone. */
  readonly unavailable?: boolean;
  readonly source?: string;
  readonly onShowSource?: () => void;
  readonly onPress: () => void;
  readonly notice: string | undefined;
  /** Shared foreground microphone port for the active screen. */
  readonly recorder?: MobileVoiceRecorderPort;
}

/**
 * Dictation for one composer on one host. The host's readiness is read when
 * the host changes and whenever the app returns to the foreground; leaving the
 * foreground or the screen drops a recording unsent.
 */
export function useVoiceDictation(input: {
  readonly transport: MobileRemoteTransport | undefined;
  readonly editable: boolean;
  readonly appendToDraft: (text: string) => void;
}): ComposerVoice | undefined {
  const recorder = useExpoVoiceRecorder();
  const { source, problem } = useVoiceSource(input.transport, "transcription");
  const [showSource, setShowSource] = useState(false);
  useEffect(() => {
    if (!showSource) return;
    const timer = setTimeout(() => setShowSource(false), 5000);
    return () => clearTimeout(timer);
  }, [showSource]);
  const [view, setView] = useState<VoiceDictationView>({ kind: "hidden" });
  const [notice, setNotice] = useState<string | undefined>();
  const transportRef = useRef(input.transport);
  transportRef.current = input.transport;
  const appendRef = useRef(input.appendToDraft);
  appendRef.current = input.appendToDraft;

  const dictation = useMemo(
    () =>
      new VoiceDictation({
        recorder,
        transcribe: async (clip) => {
          const transport = transportRef.current;
          if (transport === undefined) {
            return {
              status: "refused",
              category: "unavailable",
              message: t("No computer is connected to transcribe the recording."),
            };
          }
          return transcribeMobileClip({ transport, audio: clip.audio, mediaType: clip.mediaType });
        },
        appendToDraft: (text) => appendRef.current(text),
        onChange: (next, nextNotice) => {
          setView(next);
          setNotice(nextNotice);
        },
      }),
    [recorder],
  );

  useEffect(() => {
    dictation.setReady(source !== undefined);
  }, [dictation, source]);
  useEffect(() => {
    if (!input.transport) return;
    const subscription = AppState.addEventListener("change", (next) => {
      if (next !== "active") void dictation.cancel(true);
    });
    return () => {
      subscription.remove();
      void dictation.cancel();
    };
  }, [dictation, input.transport]);

  if (!source) {
    if (!problem || !input.editable || !recorder.available) return undefined;
    return {
      state: "idle",
      unavailable: true,
      onPress: () => undefined,
      notice: t`Dictation unavailable · ${problem}`,
    };
  }
  if (view.kind === "hidden") return undefined;
  if (view.kind === "idle" && !input.editable) return undefined;
  return {
    state: view.kind,
    source,
    recorder,
    onShowSource: () => setShowSource(true),
    onPress: () => {
      setShowSource(false);
      void dictation.press();
    },
    notice:
      notice !== undefined
        ? `${source} · ${tShared(notice)}`
        : view.kind !== "idle" || showSource
          ? t`Dictation · ${source}`
          : undefined,
  };
}
