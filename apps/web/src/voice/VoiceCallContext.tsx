import type {
  VoiceCallBackendKind,
  VoiceCallCaption,
  VoiceCallState,
  VoiceCallTarget,
} from "@octant/contracts";
import { evaluateCallUtterance } from "@octant/domain/voice-call-policy";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useReadAloudController } from "./ReadAloudContext";

export interface VoiceCallPendingUtterance {
  readonly utteranceId: string;
  readonly spokenText: string;
  readonly reformulatedText?: string | undefined;
  readonly scopeChanged: boolean;
}

export interface VoiceCallBriefingSource {
  readonly id: string;
  readonly label: string;
  readonly projectName: string;
  readonly freshnessLabel: string;
  readonly needsCardAction: boolean;
  readonly evidenceKey: string;
  readonly onInspect: () => void;
}

export interface VoiceCallConsentInfo {
  readonly audioDestination: string;
  readonly transcriptRecipient: string;
  readonly agentLabel: string;
  readonly submissionBehavior: string;
  readonly billingDisclosure: string;
  readonly muteMeterDisclosure?: string | undefined;
}

export interface StartVoiceCallInput {
  readonly target: VoiceCallTarget;
  readonly backend?: VoiceCallBackendKind | undefined;
  readonly consent: VoiceCallConsentInfo;
  readonly reviewBeforeSend?: boolean | undefined;
  readonly onSubmitUtterance?:
    | ((utteranceId: string, text: string) => Promise<void> | void)
    | undefined;
  readonly onReturn?: (() => void) | undefined;
}

export interface ActiveVoiceCall {
  readonly callId: string;
  readonly target: VoiceCallTarget;
  readonly backend: VoiceCallBackendKind;
  readonly state: VoiceCallState;
  readonly consentPending: boolean;
  readonly consent: VoiceCallConsentInfo;
  readonly muted: boolean;
  readonly holdToTalk: boolean;
  readonly reviewBeforeSend: boolean;
  readonly collapsed: boolean;
  readonly startedAtMs: number;
  readonly captions: ReadonlyArray<VoiceCallCaption>;
  readonly pendingUtterance: VoiceCallPendingUtterance | undefined;
  readonly briefingSources: ReadonlyArray<VoiceCallBriefingSource>;
  readonly statusNote: string | undefined;
  readonly pendingApprovals: number;
  readonly canReturn: boolean;
}

export interface VoiceCallContextValue {
  readonly activeCall: ActiveVoiceCall | undefined;
  readonly requestStartCall: (input: StartVoiceCallInput) => void;
  readonly acceptConsentAndConnect: () => void;
  readonly cancelConsent: () => void;
  readonly endCall: (note?: string) => void;
  readonly toggleMute: () => void;
  readonly toggleHoldToTalk: () => void;
  readonly toggleReviewBeforeSend: () => void;
  readonly toggleCollapsed: () => void;
  readonly finishTurnNow: () => void;
  readonly bargeIn: () => void;
  readonly returnToTarget: () => void;
  readonly receiveFinalUtterance: (input: {
    readonly utteranceId: string;
    readonly spokenText: string;
    readonly reformulatedText?: string | undefined;
    readonly scopeChanged?: boolean | undefined;
  }) => Promise<boolean>;
  readonly confirmPendingUtterance: () => Promise<void>;
  readonly dismissPendingUtterance: () => void;
  readonly pushAgentUpdate: (text: string, turnId?: string) => void;
  readonly pushBriefing: (input: {
    readonly spokenText: string;
    readonly evidenceKeys: ReadonlyArray<string>;
    readonly sources: ReadonlyArray<VoiceCallBriefingSource>;
  }) => boolean;
  readonly setNeedsYou: (pendingApprovals: number, reason?: string) => void;
}

const VoiceCallContext = createContext<VoiceCallContextValue | undefined>(undefined);

function makeId(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${String(Date.now())}-${String(Math.random()).slice(2)}`;
}

/**
 * Single foreground voice call owner per window. Coordinates with
 * `ReadAloudController` so starting a call or interrupting speech silences
 * playback immediately without cancelling background agent turns or touching
 * unsent composer drafts.
 */
export function VoiceCallProvider(props: { readonly children: ReactNode }) {
  const readAloud = useReadAloudController();
  const [activeCall, setActiveCall] = useState<ActiveVoiceCall | undefined>(undefined);
  const submitRef = useRef<
    ((utteranceId: string, text: string) => Promise<void> | void) | undefined
  >(undefined);
  const returnRef = useRef<(() => void) | undefined>(undefined);
  const submittedIdsRef = useRef(new Set<string>());
  const announcedBriefingKeysRef = useRef(new Set<string>());
  const lastSpokenRef = useRef<string>("");
  const activeCallRef = useRef<ActiveVoiceCall | undefined>(undefined);
  activeCallRef.current = activeCall;

  const endCall = useCallback(
    (note?: string) => {
      readAloud?.silenceForTakeover();
      submitRef.current = undefined;
      returnRef.current = undefined;
      announcedBriefingKeysRef.current.clear();
      lastSpokenRef.current = "";
      setActiveCall((current) => {
        if (current === undefined) return undefined;
        if (note !== undefined && current.state === "working") {
          return undefined;
        }
        return undefined;
      });
    },
    [readAloud],
  );

  // Clean up on page hide / unload so no microphone track survives sleep or exit.
  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const onUnload = () => {
      if (activeCallRef.current !== undefined) {
        readAloud?.silenceForTakeover();
      }
    };
    window.addEventListener("pagehide", onUnload);
    return () => window.removeEventListener("pagehide", onUnload);
  }, [readAloud]);

  const requestStartCall = useCallback(
    (input: StartVoiceCallInput) => {
      readAloud?.silenceForTakeover();
      submittedIdsRef.current.clear();
      announcedBriefingKeysRef.current.clear();
      lastSpokenRef.current = "";
      submitRef.current = input.onSubmitUtterance;
      returnRef.current = input.onReturn;
      setActiveCall({
        callId: makeId("call"),
        target: input.target,
        backend: input.backend ?? "turn-by-turn",
        state: "connecting",
        consentPending: true,
        consent: input.consent,
        muted: false,
        holdToTalk: false,
        reviewBeforeSend: input.reviewBeforeSend === true,
        collapsed: false,
        startedAtMs: Date.now(),
        captions: [],
        pendingUtterance: undefined,
        briefingSources: [],
        statusNote: undefined,
        pendingApprovals: 0,
        canReturn: input.onReturn !== undefined,
      });
    },
    [readAloud],
  );

  const acceptConsentAndConnect = useCallback(() => {
    readAloud?.silenceForTakeover();
    setActiveCall((current) =>
      current === undefined
        ? undefined
        : {
            ...current,
            consentPending: false,
            state: "listening",
            startedAtMs: Date.now(),
            statusNote: "Listening — speak naturally or use Hold to talk.",
          },
    );
  }, [readAloud]);

  const cancelConsent = useCallback(() => {
    submitRef.current = undefined;
    returnRef.current = undefined;
    setActiveCall(undefined);
  }, []);

  const toggleMute = useCallback(() => {
    setActiveCall((current) => {
      if (current === undefined || current.consentPending) return current;
      const nextMuted = !current.muted;
      return {
        ...current,
        muted: nextMuted,
        state: nextMuted ? "muted" : current.pendingApprovals > 0 ? "needs-you" : "listening",
        statusNote: nextMuted ? "Microphone muted." : "Listening.",
      };
    });
  }, []);

  const toggleHoldToTalk = useCallback(() => {
    setActiveCall((current) =>
      current === undefined ? undefined : { ...current, holdToTalk: !current.holdToTalk },
    );
  }, []);

  const toggleReviewBeforeSend = useCallback(() => {
    setActiveCall((current) =>
      current === undefined
        ? undefined
        : { ...current, reviewBeforeSend: !current.reviewBeforeSend },
    );
  }, []);

  const toggleCollapsed = useCallback(() => {
    setActiveCall((current) =>
      current === undefined ? undefined : { ...current, collapsed: !current.collapsed },
    );
  }, []);

  const finishTurnNow = useCallback(() => {
    setActiveCall((current) => {
      if (current === undefined || current.consentPending || current.muted) return current;
      return { ...current, state: "transcribing", statusNote: "Finishing your turn…" };
    });
  }, []);

  const bargeIn = useCallback(() => {
    // Interrupting playback stops audio immediately without cancelling agent work.
    readAloud?.silenceForTakeover();
    setActiveCall((current) => {
      if (current === undefined || current.consentPending) return current;
      return {
        ...current,
        state: current.muted ? "muted" : "listening",
        statusNote: "Interrupted playback. Any running work continues.",
      };
    });
  }, [readAloud]);

  const returnToTarget = useCallback(() => {
    returnRef.current?.();
  }, []);

  const dispatchUtterance = useCallback(async (utteranceId: string, text: string) => {
    if (submittedIdsRef.current.has(utteranceId)) return;
    submittedIdsRef.current.add(utteranceId);
    setActiveCall((current) =>
      current === undefined
        ? undefined
        : {
            ...current,
            state: "working",
            pendingUtterance: undefined,
            statusNote: `${current.target.agentLabel} is working…`,
            captions: [
              ...current.captions.slice(-24),
              {
                id: utteranceId,
                speaker: "person",
                text,
                timestampMs: Date.now(),
              },
            ],
          },
    );
    await submitRef.current?.(utteranceId, text);
  }, []);

  const receiveFinalUtterance = useCallback(
    async (input: {
      readonly utteranceId: string;
      readonly spokenText: string;
      readonly reformulatedText?: string | undefined;
      readonly scopeChanged?: boolean | undefined;
    }): Promise<boolean> => {
      const current = activeCallRef.current;
      if (current === undefined || current.consentPending || current.muted) return false;
      const clean = input.spokenText.trim();
      if (clean.length === 0) return false;
      if (submittedIdsRef.current.has(input.utteranceId)) return false;

      const decision = evaluateCallUtterance({
        text: clean,
        isFinal: true,
        lastAgentSpokenText: lastSpokenRef.current,
        agentCurrentlySpeaking: current.state === "speaking",
        pendingApprovals: current.pendingApprovals,
        reviewBeforeSend: current.reviewBeforeSend,
        reformulatedText: input.reformulatedText,
        scopeChanged: input.scopeChanged,
      });
      if (!decision.accept) {
        if (current.pendingApprovals > 0 && decision.reason?.includes("approval")) {
          setActiveCall((prev) =>
            prev === undefined
              ? undefined
              : {
                  ...prev,
                  state: "needs-you",
                  statusNote: "Approval cards stay on screen — spoken approval was ignored.",
                },
          );
        }
        return false;
      }

      const reformulated = input.reformulatedText?.trim();
      const altered =
        reformulated !== undefined &&
        reformulated.length > 0 &&
        reformulated.toLowerCase() !== clean.toLowerCase();
      const needsReview = current.reviewBeforeSend || input.scopeChanged === true || altered;

      if (needsReview) {
        setActiveCall((prev) =>
          prev === undefined
            ? undefined
            : {
                ...prev,
                state: "listening",
                pendingUtterance: {
                  utteranceId: input.utteranceId,
                  spokenText: clean,
                  ...(altered && reformulated !== undefined
                    ? { reformulatedText: reformulated }
                    : {}),
                  scopeChanged: input.scopeChanged === true,
                },
                statusNote: altered
                  ? "Voice model reworded your request — review before sending."
                  : "Review before sending to the thread.",
              },
        );
        return true;
      }

      await dispatchUtterance(input.utteranceId, clean);
      return true;
    },
    [dispatchUtterance],
  );

  const confirmPendingUtterance = useCallback(async () => {
    const pending = activeCallRef.current?.pendingUtterance;
    if (pending === undefined) return;
    await dispatchUtterance(pending.utteranceId, pending.reformulatedText ?? pending.spokenText);
  }, [dispatchUtterance]);

  const dismissPendingUtterance = useCallback(() => {
    setActiveCall((current) =>
      current === undefined
        ? undefined
        : {
            ...current,
            pendingUtterance: undefined,
            statusNote: "Discarded unconfirmed speech.",
          },
    );
  }, []);

  const pushAgentUpdate = useCallback((text: string, turnId?: string) => {
    const clean = text.trim();
    if (clean.length === 0) return;
    lastSpokenRef.current = clean;
    setActiveCall((current) =>
      current === undefined || current.consentPending
        ? current
        : {
            ...current,
            state: "speaking",
            statusNote: undefined,
            captions: [
              ...current.captions.slice(-24),
              {
                id: makeId("cap"),
                speaker: "agent",
                text: clean,
                timestampMs: Date.now(),
                ...(turnId === undefined ? {} : { turnId }),
              },
            ],
          },
    );
  }, []);

  const pushBriefing = useCallback(
    (input: {
      readonly spokenText: string;
      readonly evidenceKeys: ReadonlyArray<string>;
      readonly sources: ReadonlyArray<VoiceCallBriefingSource>;
    }): boolean => {
      const current = activeCallRef.current;
      if (current === undefined || current.consentPending) return false;
      const unseen = input.evidenceKeys.filter((key) => !announcedBriefingKeysRef.current.has(key));
      if (unseen.length === 0) {
        setActiveCall((prev) =>
          prev === undefined ? undefined : { ...prev, briefingSources: input.sources },
        );
        return false;
      }
      for (const key of unseen) announcedBriefingKeysRef.current.add(key);
      const clean = input.spokenText.trim();
      if (clean.length > 0) lastSpokenRef.current = clean;
      setActiveCall((prev) =>
        prev === undefined || prev.consentPending
          ? prev
          : {
              ...prev,
              state: clean.length > 0 ? "speaking" : prev.state,
              briefingSources: input.sources,
              captions:
                clean.length === 0
                  ? prev.captions
                  : [
                      ...prev.captions.slice(-24),
                      {
                        id: makeId("brief"),
                        speaker: "agent",
                        text: clean,
                        timestampMs: Date.now(),
                      },
                    ],
            },
      );
      return true;
    },
    [],
  );

  const setNeedsYou = useCallback((pendingApprovals: number, reason?: string) => {
    setActiveCall((current) => {
      if (current === undefined || current.consentPending) return current;
      const blocked = pendingApprovals > 0;
      return {
        ...current,
        pendingApprovals,
        state: blocked ? "needs-you" : current.muted ? "muted" : "listening",
        statusNote: blocked
          ? (reason ?? "Action needed on screen. Microphone paused for approval.")
          : "Ready to listen.",
      };
    });
  }, []);

  const value = useMemo<VoiceCallContextValue>(
    () => ({
      activeCall,
      requestStartCall,
      acceptConsentAndConnect,
      cancelConsent,
      endCall,
      toggleMute,
      toggleHoldToTalk,
      toggleReviewBeforeSend,
      toggleCollapsed,
      finishTurnNow,
      bargeIn,
      returnToTarget,
      receiveFinalUtterance,
      confirmPendingUtterance,
      dismissPendingUtterance,
      pushAgentUpdate,
      pushBriefing,
      setNeedsYou,
    }),
    [
      activeCall,
      requestStartCall,
      acceptConsentAndConnect,
      cancelConsent,
      endCall,
      toggleMute,
      toggleHoldToTalk,
      toggleReviewBeforeSend,
      toggleCollapsed,
      finishTurnNow,
      bargeIn,
      returnToTarget,
      receiveFinalUtterance,
      confirmPendingUtterance,
      dismissPendingUtterance,
      pushAgentUpdate,
      pushBriefing,
      setNeedsYou,
    ],
  );

  return <VoiceCallContext.Provider value={value}>{props.children}</VoiceCallContext.Provider>;
}

export function useVoiceCall(): VoiceCallContextValue | undefined {
  return useContext(VoiceCallContext);
}
