import { useEffect, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";
import {
  synthesizeMobileReply,
  transcribeMobileClip,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import { createExpoReadAloudPlayer } from "./expoReadAloudPlayer";
import {
  MobileVoiceCall,
  mobileVoiceCallEligibility,
  type MobileVoiceCallSubmitResult,
  type MobileVoiceCallView,
} from "./mobileVoiceCall";
import { useVoiceSource } from "./useVoiceSource";
import {
  createUnavailableVoiceRecorderPort,
  type MobileVoiceRecorderPort,
} from "./voiceRecorderPort";

export interface MobileThreadVoiceCall {
  readonly view: MobileVoiceCallView;
  readonly hostLabel: string;
  readonly threadTitle: string;
  readonly sourceLabel: string | undefined;
  readonly startCall: () => void;
  readonly startTurn: () => void;
  readonly finishTurn: () => void;
  readonly toggleMute: () => void;
  readonly toggleHoldToTalk: () => void;
  readonly interruptPlayback: () => void;
  readonly endCall: () => void;
}

export interface MobileCommittedReply {
  readonly key: string;
  readonly text: string;
}

/**
 * Foreground-only bounded turn-by-turn voice call hook for one thread on one
 * paired computer. Releases microphone, playback, and temporary audio on any
 * backgrounding, lock, navigation away, host change, or loss of paired access,
 * and never disturbs independent read-aloud when no call is active.
 */
export function useMobileVoiceCall(input: {
  readonly transport: MobileRemoteTransport | undefined;
  readonly hostLabel: string;
  readonly threadTitle: string;
  readonly actsAsHostPerson: boolean;
  readonly permittedThread: boolean;
  readonly onScreen: boolean;
  readonly pendingDecisions: number;
  readonly latestCommittedReply?: MobileCommittedReply | undefined;
  readonly recorder?: MobileVoiceRecorderPort | undefined;
  readonly onSubmitTurn: (
    utteranceId: string,
    text: string,
  ) => Promise<MobileVoiceCallSubmitResult | void> | MobileVoiceCallSubmitResult | void;
}): MobileThreadVoiceCall | undefined {
  const unavailableRecorder = useMemo(() => createUnavailableVoiceRecorderPort(), []);
  const recorder = input.recorder ?? unavailableRecorder;
  const player = useMemo(() => createExpoReadAloudPlayer(), []);
  const stt = useVoiceSource(input.transport, "transcription");
  const tts = useVoiceSource(input.actsAsHostPerson ? input.transport : undefined, "synthesis");

  const transportRef = useRef(input.transport);
  transportRef.current = input.transport;
  const submitRef = useRef(input.onSubmitTurn);
  submitRef.current = input.onSubmitTurn;

  const [view, setView] = useState<MobileVoiceCallView>({
    kind: "hidden",
    active: false,
    muted: false,
    holdToTalk: false,
    remainingClipsThisHour: 30,
    allowanceWarning: undefined,
    captions: [],
    notice: undefined,
    subsetNote: undefined,
  });

  const controller = useMemo(
    () =>
      new MobileVoiceCall({
        recorder,
        player,
        transcribe: async (clip, signal) => {
          const transport = transportRef.current;
          if (transport === undefined) {
            return {
              status: "refused",
              category: "unavailable",
              message: "No paired computer is connected.",
            };
          }
          return transcribeMobileClip({
            transport,
            audio: clip.audio,
            mediaType: clip.mediaType,
            signal,
          });
        },
        synthesize: async (text, signal) => {
          const transport = transportRef.current;
          if (transport === undefined) {
            return {
              status: "refused",
              category: "unavailable",
              message: "No paired computer is connected.",
            };
          }
          return synthesizeMobileReply({ transport, text, signal });
        },
        submitTurn: (utteranceId, text) => submitRef.current(utteranceId, text),
        onChange: setView,
      }),
    [player, recorder],
  );

  // Check eligibility strictly at both ends.
  const eligibility = useMemo(
    () =>
      mobileVoiceCallEligibility({
        actsAsHostPerson: input.actsAsHostPerson,
        transcriptionReady: stt.source !== undefined,
        synthesisReady: tts.source !== undefined,
        recorderAvailable: recorder.available,
        playerAvailable: player.available,
        permittedThread: input.permittedThread,
        hostConnected: input.transport !== undefined,
      }),
    [
      input.actsAsHostPerson,
      stt.source,
      tts.source,
      recorder.available,
      player.available,
      input.permittedThread,
      input.transport,
    ],
  );

  useEffect(() => {
    controller.setEligibility(eligibility);
  }, [controller, eligibility]);

  useEffect(() => {
    controller.setPendingDecisions(input.pendingDecisions);
  }, [controller, input.pendingDecisions]);

  // Speak newly committed assistant replies while a foreground call is active,
  // without replaying older history that was already on screen before the call.
  const lastSpokenReplyKeyRef = useRef<string | undefined>(input.latestCommittedReply?.key);
  const latestReplyKey = input.latestCommittedReply?.key;
  const latestReplyText = input.latestCommittedReply?.text;
  useEffect(() => {
    if (!view.active) {
      lastSpokenReplyKeyRef.current = latestReplyKey;
      return;
    }
    if (
      latestReplyKey !== undefined &&
      latestReplyKey !== lastSpokenReplyKeyRef.current &&
      latestReplyText !== undefined &&
      latestReplyText.trim().length > 0
    ) {
      lastSpokenReplyKeyRef.current = latestReplyKey;
      void controller.speakReply(latestReplyText);
    }
  }, [controller, view.active, latestReplyKey, latestReplyText]);

  // Leaving the active surface stops the call and releases microphone/playback immediately.
  useEffect(() => {
    if (!input.onScreen) {
      void controller.handleInterruption("left-screen");
    }
  }, [controller, input.onScreen]);

  // Host change ends the active call cleanly so audio never routes to another host.
  const hostId = input.transport?.hostId;
  const previousHostRef = useRef<string | undefined>(hostId);
  useEffect(() => {
    if (previousHostRef.current !== undefined && previousHostRef.current !== hostId) {
      void controller.handleInterruption("host-changed");
    }
    previousHostRef.current = hostId;
  }, [controller, hostId]);

  // App backgrounding / lock / OS interruption ends capture immediately.
  useEffect(() => {
    const sub = AppState.addEventListener("change", (next) => {
      if (next !== "active") {
        void controller.handleInterruption("background");
      }
    });
    return () => {
      sub.remove();
      void controller.handleInterruption("left-screen");
    };
  }, [controller]);

  if (view.kind === "hidden" && view.subsetNote === undefined && view.notice === undefined) {
    return undefined;
  }

  return {
    view,
    hostLabel: input.hostLabel,
    threadTitle: input.threadTitle,
    sourceLabel: stt.source ?? tts.source,
    startCall: () => void controller.startCall(),
    startTurn: () => void controller.startTurn(),
    finishTurn: () => void controller.finishTurn(),
    toggleMute: () => controller.toggleMute(),
    toggleHoldToTalk: () => controller.toggleHoldToTalk(),
    interruptPlayback: () => void controller.interruptPlayback(),
    endCall: () => void controller.endCall(),
  };
}
