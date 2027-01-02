import type { SpeechClient } from "@octant/client-runtime/speech-client";
import type {
  ProviderInstance,
  ProviderInstanceId,
  ProviderModelId,
  VoiceCallBackendKind,
  VoiceCallCaption,
  VoiceCallState,
  VoiceCallTarget,
} from "@octant/contracts";
import type {
  evaluateCallUtterance as EvaluateCallUtteranceFn,
  formatCallSpokenUpdate as FormatCallSpokenUpdateFn,
  liveVoiceBackendEligibilityOf as LiveVoiceBackendEligibilityOfFn,
} from "@octant/domain/voice-call-policy";

type VoiceCallPolicyModule = {
  readonly evaluateCallUtterance: typeof EvaluateCallUtteranceFn;
  readonly formatCallSpokenUpdate: typeof FormatCallSpokenUpdateFn;
  readonly liveVoiceBackendEligibilityOf: typeof LiveVoiceBackendEligibilityOfFn;
};

let voiceCallPolicyPromise: Promise<VoiceCallPolicyModule> | undefined;

function loadVoiceCallPolicy(): Promise<VoiceCallPolicyModule> {
  voiceCallPolicyPromise ??= import("@octant/domain/voice-call-policy");
  return voiceCallPolicyPromise;
}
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
import type { VoiceCallAudioDriver } from "./voiceCallAudioDriver";

export type VoiceCallSubmissionOutcome =
  | {
      readonly ok: true;
      /** The queued message the words became, where another turn was running. */
      readonly queuedMessageId?: string | undefined;
    }
  | { readonly ok: false; readonly message: string };

/** A turn of the thread that has ended, whichever way. */
export interface VoiceCallEndedTurn {
  readonly key: string;
  /** What it answered. Without it the turn ended before it gave an answer. */
  readonly reply?: string | undefined;
  readonly failed?: boolean | undefined;
}

export interface VoiceCallPendingUtterance {
  readonly utteranceId: string;
  /** Its place among all that was said in the call. */
  readonly order: number;
  readonly spokenText: string;
  readonly reformulatedText?: string | undefined;
  readonly scopeChanged: boolean;
  /** The thread did not take these words, so nothing said later replaces them. */
  readonly kept?: boolean | undefined;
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

export interface VoiceCallLiveBackendOption {
  readonly backend: VoiceCallBackendKind;
  readonly label: string;
  readonly audioDestination?: string | undefined;
  readonly providerInstanceId?: ProviderInstanceId | undefined;
  readonly modelId?: ProviderModelId | undefined;
  readonly billingDisclosure: string;
  readonly muteMeterDisclosure?: string | undefined;
}

/**
 * Real workspace bridge registered by an active Chat, Work, or Code thread
 * view so voice calls connect to actual thread submission, committed agent
 * replies, live pending decision cards, and Done/archived gating.
 */
export interface VoiceCallThreadBridge {
  readonly target: VoiceCallTarget;
  readonly canSubmit: boolean;
  /** Why an open thread holds its messages now; without it the call says the thread is closed. */
  readonly heldReason?: string | undefined;
  readonly isCoordinator?: boolean | undefined;
  readonly pendingDecisions: number;
  readonly latestEndedTurn?: VoiceCallEndedTurn | undefined;
  /** The queued messages no ended turn has taken, so their answers are still to come. */
  readonly waitingMessageIds?: ReadonlyArray<string> | undefined;
  readonly submitUtterance: (
    utteranceId: string,
    text: string,
  ) => Promise<VoiceCallSubmissionOutcome>;
  readonly onReturn?: (() => void) | undefined;
  readonly onInspectThread?: ((mode: string, threadId: string) => void) | undefined;
}

export interface StartVoiceCallInput {
  readonly target: VoiceCallTarget;
  readonly backend?: VoiceCallBackendKind | undefined;
  readonly liveProviderInstanceId?: ProviderInstanceId | undefined;
  readonly liveModelId?: ProviderModelId | undefined;
  readonly isCoordinator?: boolean | undefined;
  readonly consent: VoiceCallConsentInfo;
  readonly reviewBeforeSend?: boolean | undefined;
  readonly onSubmitUtterance?:
    | ((utteranceId: string, text: string) => Promise<VoiceCallSubmissionOutcome | void> | void)
    | undefined;
  readonly onReturn?: (() => void) | undefined;
  readonly onRequestBriefing?: (() => Promise<void>) | undefined;
}

export interface ActiveVoiceCall {
  readonly callId: string;
  readonly target: VoiceCallTarget;
  readonly backend: VoiceCallBackendKind;
  readonly liveProviderInstanceId?: ProviderInstanceId | undefined;
  readonly liveModelId?: ProviderModelId | undefined;
  readonly isCoordinator: boolean;
  readonly state: VoiceCallState;
  readonly consentPending: boolean;
  readonly consent: VoiceCallConsentInfo;
  readonly availableBackends: ReadonlyArray<VoiceCallLiveBackendOption>;
  readonly muted: boolean;
  readonly holdToTalk: boolean;
  readonly holdingToTalk: boolean;
  readonly reviewBeforeSend: boolean;
  readonly collapsed: boolean;
  readonly startedAtMs: number;
  readonly captions: ReadonlyArray<VoiceCallCaption>;
  readonly pendingUtterance: VoiceCallPendingUtterance | undefined;
  /** What was said after words the thread did not take. It waits its turn behind them. */
  readonly laterUtterances: ReadonlyArray<VoiceCallPendingUtterance>;
  readonly briefingSources: ReadonlyArray<VoiceCallBriefingSource>;
  readonly statusNote: string | undefined;
  /**
   * Why the thread takes no message now, with the microphone paused. It stands
   * beside `state` and `statusNote`, which go on following the call, so nothing
   * the person presses meanwhile takes the reason away.
   */
  readonly heldReason: string | undefined;
  readonly pendingApprovals: number;
  readonly canReturn: boolean;
  readonly canRequestBriefing: boolean;
}

export interface VoiceCallContextValue {
  readonly activeCall: ActiveVoiceCall | undefined;
  readonly registerTargetBridge: (bridge: VoiceCallThreadBridge) => () => void;
  readonly getTargetBridge: (mode: string, threadId: string) => VoiceCallThreadBridge | undefined;
  readonly requestStartCall: (input: StartVoiceCallInput) => void;
  readonly selectCallBackend: (backend: VoiceCallBackendKind) => void;
  readonly acceptConsentAndConnect: () => void;
  readonly cancelConsent: () => void;
  readonly endCall: (note?: string) => void;
  readonly toggleMute: () => void;
  readonly toggleHoldToTalk: () => void;
  readonly beginHoldToTalkTurn: () => void;
  readonly endHoldToTalkTurn: () => void;
  readonly toggleReviewBeforeSend: () => void;
  readonly toggleCollapsed: () => void;
  readonly finishTurnNow: () => void;
  readonly bargeIn: () => void;
  readonly returnToTarget: () => void;
  readonly requestCoordinatorBriefing: () => Promise<void>;
  readonly receiveFinalUtterance: (input: {
    readonly utteranceId: string;
    readonly spokenText: string;
    readonly reformulatedText?: string | undefined;
    readonly scopeChanged?: boolean | undefined;
    readonly requiresReview?: boolean | undefined;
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

function targetKey(mode: string, threadId: string): string {
  return `${mode}:${threadId}`;
}

const APPROVAL_NOTE = "Action needed on screen. Microphone paused for approval.";
const REVIEW_NOTE = "Review before sending to the thread.";
const CLOSED_NOTE = "This thread is no longer open for new turns.";
// Why a turn failed stays in the thread: the reason may quote a path or a
// program's output, which no voice service was meant to get.
const FAILED_TURN = "That turn failed. The thread says why.";
const UNANSWERED_TURN = "That turn ended without an answer.";
const SHARED_TURN = "This request was part of the same turn.";

/** The call once no turn runs and nothing is read aloud. */
function atRest(call: ActiveVoiceCall): ActiveVoiceCall {
  if (call.muted) return { ...call, state: "muted", statusNote: "Microphone muted." };
  if (call.pendingApprovals > 0) return { ...call, state: "needs-you", statusNote: APPROVAL_NOTE };
  const statusNote = call.pendingUtterance === undefined ? "Listening." : REVIEW_NOTE;
  return { ...call, state: "listening", statusNote };
}

/** The call as its thread starts to hold messages, or takes them again. */
function withHold(call: ActiveVoiceCall, heldReason: string | undefined): ActiveVoiceCall {
  if (heldReason !== undefined) return { ...call, heldReason, holdingToTalk: false };
  // A turn that still runs, or is being read aloud, goes on saying so.
  if (call.state === "working" || call.state === "speaking") return { ...call, heldReason };
  return atRest({ ...call, heldReason });
}

/** What waits on screen for the person, in the order it was said. */
function waitingUtterances(call: ActiveVoiceCall): ReadonlyArray<VoiceCallPendingUtterance> {
  const { pendingUtterance, laterUtterances } = call;
  return pendingUtterance === undefined ? [] : [pendingUtterance, ...laterUtterances];
}

function withWaiting(
  call: ActiveVoiceCall,
  waiting: ReadonlyArray<VoiceCallPendingUtterance>,
): ActiveVoiceCall {
  const [pendingUtterance, ...laterUtterances] = waiting;
  return { ...call, pendingUtterance, laterUtterances };
}

/**
 * The call with words the thread did not take. They stay where the person
 * sends or discards them, and so does everything that waits with them. Their
 * id stays too: the host and a live voice service know the message by it.
 */
function withWordsKept(
  call: ActiveVoiceCall,
  utterance: VoiceCallPendingUtterance,
): ActiveVoiceCall {
  const { utteranceId } = utterance;
  const others = waitingUtterances(call).filter((entry) => entry.utteranceId !== utteranceId);
  const waiting = [...others, utterance]
    .map((entry) => ({ ...entry, kept: true }))
    .sort((left, right) => left.order - right.order);
  return {
    ...withWaiting(call, waiting),
    captions: call.captions.filter((caption) => caption.id !== utteranceId),
  };
}

/**
 * The call with words the person looks at before they are sent. They replace
 * what was up for review, but wait behind words the thread did not take: those
 * were said to be sent, and may change what the newer ones mean.
 */
function withReview(call: ActiveVoiceCall, utterance: VoiceCallPendingUtterance): ActiveVoiceCall {
  const keep = call.heldReason !== undefined || call.pendingUtterance?.kept === true;
  return keep ? withWordsKept(call, utterance) : withWaiting(call, [utterance]);
}

/** What a live voice model asked of the thread and has no answer to yet. */
interface OpenLiveRequest {
  readonly utteranceId: string;
  readonly queuedMessageId?: string | undefined;
}

const NON_WORKER_TARGET_WORDS = new Set([
  "me",
  "us",
  "you",
  "yourself",
  "myself",
  "them",
  "everyone",
  "it",
  "this",
  "that",
  "something",
  "anything",
  "nothing",
  "what",
  "how",
  "why",
  "where",
  "when",
  "if",
  "whether",
  "about",
]);

function isSelfOrQuestionTarget(rawTarget: string): boolean {
  const words = rawTarget.toLowerCase().trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const first = words[0] ?? "";
  const last = words[words.length - 1] ?? "";
  return NON_WORKER_TARGET_WORDS.has(first) || NON_WORKER_TARGET_WORDS.has(last);
}

export interface VoiceCallProviderProps {
  readonly children: ReactNode;
  readonly speechClient?: SpeechClient | undefined;
  readonly streamingSupported?: boolean | undefined;
  readonly preferredLanguage?: string | undefined;
  readonly synthesisReady?: boolean | undefined;
  readonly preferWavClip?: boolean | undefined;
  readonly instances?: ReadonlyArray<ProviderInstance> | undefined;
  readonly onInspectThread?: ((mode: string, threadId: string, label?: string) => void) | undefined;
}

/**
 * Single foreground voice call owner per window. Connects active Chat, Work,
 * and Code thread bridges to a lazy-loaded real microphone/streaming/live
 * audio driver, plays committed replies via `ReadAloudController`, pauses
 * capture whenever approval/question cards wait, and releases hardware
 * immediately on Mute, Escape, pagehide, or End call.
 */
export function VoiceCallProvider(props: VoiceCallProviderProps) {
  const readAloud = useReadAloudController();
  const [activeCall, setActiveCall] = useState<ActiveVoiceCall | undefined>(undefined);
  const [bridgeRevision, setBridgeRevision] = useState(0);
  const bridgesRef = useRef(new Map<string, VoiceCallThreadBridge>());
  const submitRef = useRef<
    | ((utteranceId: string, text: string) => Promise<VoiceCallSubmissionOutcome | void> | void)
    | undefined
  >(undefined);
  const returnRef = useRef<(() => void) | undefined>(undefined);
  const briefingHandlerRef = useRef<(() => Promise<void>) | undefined>(undefined);
  const driverRef = useRef<VoiceCallAudioDriver | undefined>(undefined);
  const startupAbortRef = useRef<AbortController | undefined>(undefined);
  const connectGenRef = useRef(0);
  const callUsedBridgeRef = useRef(false);
  /** What counts no more when it is heard again: messages sent, and words discarded. */
  const submittedIdsRef = useRef(new Set<string>());
  const heardCountRef = useRef(0);
  const announcedBriefingKeysRef = useRef(new Set<string>());
  const lastSpokenRef = useRef<string>("");
  const lastUtteranceIdRef = useRef<string | undefined>(undefined);
  /** In the order they were sent. */
  const openLiveRequestsRef = useRef<ReadonlyArray<OpenLiveRequest>>([]);
  const lastSeenTurnKeyRef = useRef<string | undefined>(undefined);
  const speakingSourceIdRef = useRef<string | undefined>(undefined);
  const activeCallRef = useRef<ActiveVoiceCall | undefined>(undefined);
  activeCallRef.current = activeCall;

  const speechClientRef = useRef(props.speechClient);
  speechClientRef.current = props.speechClient;
  const streamingSupportedRef = useRef(props.streamingSupported === true);
  streamingSupportedRef.current = props.streamingSupported === true;
  const preferredLanguageRef = useRef(props.preferredLanguage);
  preferredLanguageRef.current = props.preferredLanguage;
  const synthesisReadyRef = useRef(props.synthesisReady === true);
  synthesisReadyRef.current = props.synthesisReady === true;
  const preferWavClipRef = useRef(props.preferWavClip === true);
  preferWavClipRef.current = props.preferWavClip === true;
  const instancesRef = useRef(props.instances ?? []);
  instancesRef.current = props.instances ?? [];
  const onInspectThreadRef = useRef(props.onInspectThread);
  onInspectThreadRef.current = props.onInspectThread;

  const teardownDriver = useCallback(() => {
    connectGenRef.current += 1;
    startupAbortRef.current?.abort();
    startupAbortRef.current = undefined;
    openLiveRequestsRef.current = [];
    const driver = driverRef.current;
    driverRef.current = undefined;
    if (driver !== undefined) {
      void driver.dispose();
    }
  }, []);

  const endCall = useCallback(
    (_note?: string) => {
      teardownDriver();
      readAloud?.silenceForTakeover();
      callUsedBridgeRef.current = false;
      submitRef.current = undefined;
      returnRef.current = undefined;
      briefingHandlerRef.current = undefined;
      announcedBriefingKeysRef.current.clear();
      lastSpokenRef.current = "";
      lastUtteranceIdRef.current = undefined;
      lastSeenTurnKeyRef.current = undefined;
      speakingSourceIdRef.current = undefined;
      setActiveCall(undefined);
    },
    [readAloud, teardownDriver],
  );

  // Clean up on page hide / unload so no microphone track or live session survives sleep or exit.
  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const onUnload = () => {
      if (activeCallRef.current !== undefined) {
        endCall("Call ended when the window went to sleep.");
      }
    };
    window.addEventListener("pagehide", onUnload);
    return () => {
      window.removeEventListener("pagehide", onUnload);
      teardownDriver();
    };
  }, [endCall, teardownDriver]);

  // Transition back from speaking -> listening once ReadAloudController finishes the call's clip.
  useEffect(() => {
    if (readAloud === undefined) return undefined;
    return readAloud.subscribe(() => {
      const sourceId = speakingSourceIdRef.current;
      if (sourceId === undefined) return;
      const snap = readAloud.snapshot();
      if (snap.phase === "idle" || (snap.sourceId !== undefined && snap.sourceId !== sourceId)) {
        speakingSourceIdRef.current = undefined;
        setActiveCall((current) => {
          if (current === undefined || current.consentPending || current.state !== "speaking") {
            return current;
          }
          return {
            ...current,
            state: current.muted
              ? "muted"
              : current.pendingApprovals > 0
                ? "needs-you"
                : "listening",
          };
        });
      }
    });
  }, [readAloud]);

  const speakCallText = useCallback(
    (call: ActiveVoiceCall, text: string, keySuffix: string) => {
      if (readAloud === undefined) return;
      const hasSystem = typeof window !== "undefined" && "speechSynthesis" in window;
      const voice = synthesisReadyRef.current ? "provider" : hasSystem ? "system" : "none";
      if (voice === "none") return;
      const sourceId = `call:${call.callId}:${keySuffix}`;
      speakingSourceIdRef.current = sourceId;
      void readAloud.speak({
        sourceId,
        originLabel: call.target.title,
        text,
        mode: "brief",
        canSwitchMode: false,
        onReturn: returnRef.current,
        capability: {
          voice,
          unavailableReason: undefined,
          client: speechClientRef.current,
          preferredLocale: preferredLanguageRef.current,
        },
      });
    },
    [readAloud],
  );

  const registerTargetBridge = useCallback((bridge: VoiceCallThreadBridge) => {
    const key = targetKey(bridge.target.mode, bridge.target.threadId);
    const prev = bridgesRef.current.get(key);
    bridgesRef.current.set(key, bridge);
    const changed =
      prev === undefined ||
      prev.canSubmit !== bridge.canSubmit ||
      prev.heldReason !== bridge.heldReason ||
      prev.pendingDecisions !== bridge.pendingDecisions ||
      prev.isCoordinator !== bridge.isCoordinator ||
      prev.latestEndedTurn?.key !== bridge.latestEndedTurn?.key ||
      prev.target.title !== bridge.target.title ||
      prev.target.agentLabel !== bridge.target.agentLabel;
    if (changed) {
      setBridgeRevision((rev) => rev + 1);
    }
    return () => {
      if (bridgesRef.current.get(key) === bridge) {
        bridgesRef.current.delete(key);
        setBridgeRevision((rev) => rev + 1);
      }
    };
  }, []);

  const getTargetBridge = useCallback(
    (mode: string, threadId: string): VoiceCallThreadBridge | undefined => {
      void bridgeRevision;
      return bridgesRef.current.get(targetKey(mode, threadId));
    },
    [bridgeRevision],
  );

  const computeAvailableBackends = useCallback(
    (
      baseConsent: VoiceCallConsentInfo,
      eligibilityOf: typeof LiveVoiceBackendEligibilityOfFn,
    ): ReadonlyArray<VoiceCallLiveBackendOption> => {
      const options: Array<VoiceCallLiveBackendOption> = [
        {
          backend: "turn-by-turn",
          label: "Standard speech (any coding or chat agent)",
          audioDestination: baseConsent.audioDestination,
          billingDisclosure: baseConsent.billingDisclosure,
        },
      ];
      const instances = instancesRef.current;
      for (const liveBackend of ["gpt-live", "gemini-live"] as const) {
        const eligibility = eligibilityOf({
          backend: liveBackend,
          instances,
        });
        if (!eligibility.eligible || eligibility.modelId === undefined) continue;
        const matching = instances.find((candidate) => {
          if (candidate.driverKind !== "openai-compatible" || !candidate.enabled) return false;
          const check = eligibilityOf({
            backend: liveBackend,
            instances: [candidate],
            providerInstanceId: String(candidate.id),
            modelId: eligibility.modelId,
          });
          return check.eligible;
        });
        if (matching === undefined) continue;
        options.push({
          backend: liveBackend,
          label:
            liveBackend === "gpt-live"
              ? `GPT-Live (${eligibility.modelId})`
              : `Gemini Live (${eligibility.modelId})`,
          audioDestination:
            liveBackend === "gpt-live"
              ? `OpenAI GPT-Live (${matching.displayName})`
              : `Google Gemini Live (${matching.displayName})`,
          providerInstanceId: matching.id,
          modelId: eligibility.modelId as ProviderModelId,
          billingDisclosure: eligibility.billingDisclosure,
          muteMeterDisclosure: eligibility.muteMeterDisclosure,
        });
      }
      return options;
    },
    [],
  );

  const requestStartCall = useCallback(
    (input: StartVoiceCallInput) => {
      teardownDriver();
      readAloud?.silenceForTakeover();
      submittedIdsRef.current.clear();
      announcedBriefingKeysRef.current.clear();
      lastSpokenRef.current = "";
      lastUtteranceIdRef.current = undefined;
      speakingSourceIdRef.current = undefined;

      const bridge = bridgesRef.current.get(targetKey(input.target.mode, input.target.threadId));
      callUsedBridgeRef.current = bridge !== undefined;
      lastSeenTurnKeyRef.current = bridge?.latestEndedTurn?.key;
      submitRef.current = input.onSubmitUtterance ?? bridge?.submitUtterance;
      returnRef.current = input.onReturn ?? bridge?.onReturn;
      briefingHandlerRef.current = input.onRequestBriefing;

      const callId = makeId("call");
      const defaultOption: VoiceCallLiveBackendOption = {
        backend: "turn-by-turn",
        label: "Standard speech (any coding or chat agent)",
        billingDisclosure: input.consent.billingDisclosure,
      };
      const chosenBackend = input.backend ?? "turn-by-turn";

      setActiveCall({
        callId,
        target: input.target,
        backend: chosenBackend,
        liveProviderInstanceId: input.liveProviderInstanceId,
        liveModelId: input.liveModelId,
        isCoordinator: input.isCoordinator === true || bridge?.isCoordinator === true,
        state: "connecting",
        consentPending: true,
        consent: {
          ...input.consent,
        },
        availableBackends: [defaultOption],
        muted: false,
        holdToTalk: false,
        holdingToTalk: false,
        reviewBeforeSend: input.reviewBeforeSend === true,
        collapsed: false,
        startedAtMs: Date.now(),
        captions: [],
        pendingUtterance: undefined,
        laterUtterances: [],
        briefingSources: [],
        statusNote: undefined,
        heldReason: undefined,
        pendingApprovals: bridge?.pendingDecisions ?? 0,
        canReturn: (input.onReturn ?? bridge?.onReturn) !== undefined,
        canRequestBriefing:
          input.onRequestBriefing !== undefined ||
          ((input.isCoordinator === true || bridge?.isCoordinator === true) &&
            speechClientRef.current?.coordinatorBriefing !== undefined),
      });

      // Lazily resolve eligible live backends so voice call policy stays off initial load.
      void loadVoiceCallPolicy().then((policy) => {
        const availableBackends = computeAvailableBackends(
          input.consent,
          policy.liveVoiceBackendEligibilityOf,
        );
        setActiveCall((current) => {
          if (current === undefined || current.callId !== callId || !current.consentPending) {
            return current;
          }
          const chosenOption =
            availableBackends.find((entry) => entry.backend === current.backend) ??
            availableBackends[0] ??
            defaultOption;
          return {
            ...current,
            availableBackends,
            liveProviderInstanceId:
              current.liveProviderInstanceId ?? chosenOption.providerInstanceId,
            liveModelId: current.liveModelId ?? chosenOption.modelId,
            consent: {
              ...current.consent,
              ...(chosenOption.backend === current.backend &&
              chosenOption.audioDestination !== undefined
                ? { audioDestination: chosenOption.audioDestination }
                : {}),
              billingDisclosure:
                chosenOption.backend === current.backend
                  ? chosenOption.billingDisclosure
                  : current.consent.billingDisclosure,
              ...(chosenOption.muteMeterDisclosure !== undefined
                ? { muteMeterDisclosure: chosenOption.muteMeterDisclosure }
                : {}),
            },
          };
        });
      });
    },
    [computeAvailableBackends, readAloud, teardownDriver],
  );

  const selectCallBackend = useCallback((backend: VoiceCallBackendKind) => {
    setActiveCall((current) => {
      if (current === undefined || !current.consentPending) return current;
      const option = current.availableBackends.find((entry) => entry.backend === backend);
      if (option === undefined) return current;
      return {
        ...current,
        backend: option.backend,
        liveProviderInstanceId: option.providerInstanceId,
        liveModelId: option.modelId,
        consent: {
          ...current.consent,
          ...(option.audioDestination === undefined
            ? {}
            : { audioDestination: option.audioDestination }),
          billingDisclosure: option.billingDisclosure,
          muteMeterDisclosure: option.muteMeterDisclosure,
        },
      };
    });
  }, []);

  const dispatchUtterance = useCallback(
    async (utterance: VoiceCallPendingUtterance) => {
      const { utteranceId } = utterance;
      const text = utterance.reformulatedText ?? utterance.spokenText;
      const currentCallAtDispatch = activeCallRef.current;
      if (
        callUsedBridgeRef.current &&
        currentCallAtDispatch !== undefined &&
        bridgesRef.current.get(
          targetKey(currentCallAtDispatch.target.mode, currentCallAtDispatch.target.threadId),
        ) === undefined
      ) {
        setActiveCall((current) =>
          current === undefined
            ? undefined
            : {
                ...withWordsKept(current, utterance),
                state: current.muted ? "muted" : "needs-you",
                statusNote: "Return to the original thread before sending another spoken turn.",
              },
        );
        return;
      }
      const submitter = submitRef.current;
      if (submitter === undefined) {
        setActiveCall((current) =>
          current === undefined
            ? undefined
            : {
                ...withWordsKept(current, utterance),
                state: current.muted ? "muted" : "listening",
                statusNote: "This thread cannot accept voice turns right now.",
              },
        );
        return;
      }
      if (submittedIdsRef.current.has(utteranceId)) return;
      submittedIdsRef.current.add(utteranceId);
      lastUtteranceIdRef.current = utteranceId;
      setActiveCall((current) =>
        current === undefined
          ? undefined
          : {
              ...withWaiting(
                current,
                // What only waited for review gives way to newer words.
                waitingUtterances(current).filter(
                  (entry) => entry.kept === true && entry.utteranceId !== utteranceId,
                ),
              ),
              state: "working",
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
      try {
        const currentCall = activeCallRef.current;
        const originCallId = currentCall?.callId;
        const client = speechClientRef.current;
        const workerFollowUpMatch =
          currentCall?.isCoordinator === true && client?.coordinatorFollowUp !== undefined
            ? /^(?:tell|ask|message|send to)\s+([^,.:]+?)(?:\s+to\s+|\s*[:,]\s*)(.+)$/i.exec(text)
            : null;
        if (
          currentCall !== undefined &&
          workerFollowUpMatch !== null &&
          client?.coordinatorFollowUp !== undefined
        ) {
          const spokenTarget = workerFollowUpMatch[1]?.trim() ?? "";
          const instruction = workerFollowUpMatch[2]?.trim() ?? text;
          if (
            spokenTarget.length > 0 &&
            instruction.length > 0 &&
            !isSelfOrQuestionTarget(spokenTarget)
          ) {
            const routed = await client.coordinatorFollowUp({
              mode: currentCall.target.mode === "work" ? "folder" : "checkout",
              coordinatorThreadId: currentCall.target.threadId,
              utteranceId,
              spokenTarget,
              spokenText: instruction,
            });
            // Never leak a late coordinator response into a replacement call.
            if (activeCallRef.current?.callId !== originCallId) return;
            const replyText =
              routed.spokenReply.trim() ||
              (routed.status === "refused"
                ? "That worker follow-up was refused and nothing was sent."
                : "");
            if (replyText.length > 0) {
              lastSpokenRef.current = replyText;
              const refused = routed.status === "refused";
              // Later these may go through. A name that fits no worker needs other words.
              const keepsWords = refused && routed.mayResend === true;
              if (keepsWords) submittedIdsRef.current.delete(utteranceId);
              setActiveCall((prev) => {
                if (prev === undefined || prev.consentPending || prev.callId !== originCallId) {
                  return prev;
                }
                const call = keepsWords ? withWordsKept(prev, utterance) : prev;
                return {
                  ...call,
                  state: refused
                    ? call.muted
                      ? "muted"
                      : call.pendingApprovals > 0
                        ? "needs-you"
                        : "listening"
                    : "speaking",
                  statusNote: refused ? replyText : undefined,
                  captions: [
                    ...call.captions.slice(-24),
                    {
                      id: makeId("coordcap"),
                      speaker: "agent",
                      text: replyText,
                      timestampMs: Date.now(),
                    },
                  ],
                };
              });
              speakCallText(currentCall, replyText, utteranceId);
            }
            // Always stop here for routed coordinator commands — a refused worker
            // follow-up must NEVER fall through to the coordinator thread.
            return;
          }
        }
        const outcome = await submitter(utteranceId, text);
        if (activeCallRef.current?.callId !== originCallId) return;
        if (outcome !== undefined && !outcome.ok) {
          submittedIdsRef.current.delete(utteranceId);
          setActiveCall((current) =>
            current === undefined || current.callId !== originCallId
              ? current
              : {
                  ...withWordsKept(current, utterance),
                  state: current.muted
                    ? "muted"
                    : current.pendingApprovals > 0
                      ? "needs-you"
                      : "listening",
                  statusNote: outcome.message,
                },
          );
        } else if (currentCall !== undefined && currentCall.backend !== "turn-by-turn") {
          const queuedMessageId = outcome === undefined ? undefined : outcome.queuedMessageId;
          openLiveRequestsRef.current = [
            ...openLiveRequestsRef.current,
            { utteranceId, queuedMessageId },
          ];
        }
      } catch (error) {
        submittedIdsRef.current.delete(utteranceId);
        setActiveCall((current) =>
          current === undefined || current.callId !== currentCallAtDispatch?.callId
            ? current
            : {
                ...withWordsKept(current, utterance),
                state: current.muted
                  ? "muted"
                  : current.pendingApprovals > 0
                    ? "needs-you"
                    : "listening",
                statusNote:
                  error instanceof Error ? error.message : "Could not send your spoken turn.",
              },
        );
      }
    },
    [speakCallText],
  );

  const receiveFinalUtterance = useCallback(
    async (input: {
      readonly utteranceId: string;
      readonly spokenText: string;
      readonly reformulatedText?: string | undefined;
      readonly scopeChanged?: boolean | undefined;
      readonly requiresReview?: boolean | undefined;
    }): Promise<boolean> => {
      const current = activeCallRef.current;
      if (current === undefined || current.consentPending || current.muted) return false;
      const clean = input.spokenText.trim();
      const reformulated = input.reformulatedText?.trim();
      const countsAlready = (call: ActiveVoiceCall) =>
        submittedIdsRef.current.has(input.utteranceId) ||
        waitingUtterances(call).some(
          (entry) => entry.kept === true && entry.utteranceId === input.utteranceId,
        );
      if (countsAlready(current)) return false;
      const order = ++heardCountRef.current;

      // When a live voice model emits a delegated request without a correlated
      // user speech transcript, NEVER send it unchecked — force on-screen review.
      if (clean.length === 0) {
        if (
          input.requiresReview === true &&
          reformulated !== undefined &&
          reformulated.length > 0
        ) {
          if (current.pendingApprovals > 0) {
            setActiveCall((prev) =>
              prev === undefined
                ? undefined
                : {
                    ...prev,
                    state: "needs-you",
                    statusNote: "Approval cards stay on screen — review after answering.",
                  },
            );
            return false;
          }
          setActiveCall((prev) =>
            prev === undefined
              ? undefined
              : {
                  ...withReview(prev, {
                    utteranceId: input.utteranceId,
                    order,
                    spokenText: "(Original speech transcript unavailable)",
                    reformulatedText: reformulated,
                    scopeChanged: input.scopeChanged === true,
                  }),
                  state: "listening",
                  statusNote: "Original spoken words were unavailable — review before sending.",
                },
          );
          return true;
        }
        return false;
      }

      const { evaluateCallUtterance } = await loadVoiceCallPolicy();
      const latestAfterLoad = activeCallRef.current;
      if (
        latestAfterLoad === undefined ||
        latestAfterLoad.callId !== current.callId ||
        latestAfterLoad.consentPending ||
        latestAfterLoad.muted
      ) {
        return false;
      }
      if (countsAlready(latestAfterLoad)) return false;

      const decision = evaluateCallUtterance({
        text: clean,
        isFinal: true,
        lastAgentSpokenText: lastSpokenRef.current,
        agentCurrentlySpeaking: latestAfterLoad.state === "speaking",
        pendingApprovals: latestAfterLoad.pendingApprovals,
        reviewBeforeSend: latestAfterLoad.reviewBeforeSend,
        reformulatedText: input.reformulatedText,
        scopeChanged: input.scopeChanged,
      });
      if (!decision.accept) {
        if (latestAfterLoad.pendingApprovals > 0 && decision.reason?.includes("approval")) {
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

      const altered =
        reformulated !== undefined &&
        reformulated.length > 0 &&
        reformulated.toLowerCase() !== clean.toLowerCase();
      // While the thread holds its messages the words wait on screen as well,
      // and after that behind the words it did not take.
      const needsReview =
        latestAfterLoad.heldReason !== undefined ||
        latestAfterLoad.pendingUtterance?.kept === true ||
        latestAfterLoad.reviewBeforeSend ||
        input.scopeChanged === true ||
        input.requiresReview === true ||
        altered;

      if (needsReview) {
        setActiveCall((prev) =>
          prev === undefined
            ? undefined
            : {
                ...withReview(prev, {
                  utteranceId: input.utteranceId,
                  order,
                  spokenText: clean,
                  ...(altered && reformulated !== undefined
                    ? { reformulatedText: reformulated }
                    : {}),
                  scopeChanged: input.scopeChanged === true,
                }),
                state: "listening",
                statusNote: altered
                  ? "Voice model reworded your request — review before sending."
                  : REVIEW_NOTE,
              },
        );
        return true;
      }

      await dispatchUtterance({
        utteranceId: input.utteranceId,
        order,
        spokenText: clean,
        scopeChanged: false,
      });
      return true;
    },
    [dispatchUtterance],
  );

  const acceptConsentAndConnect = useCallback(() => {
    const current = activeCallRef.current;
    if (current === undefined) return;
    readAloud?.silenceForTakeover();
    const blocked = current.pendingApprovals > 0;
    setActiveCall((prev) =>
      prev === undefined
        ? undefined
        : {
            ...prev,
            consentPending: false,
            state: blocked ? "needs-you" : "listening",
            startedAtMs: Date.now(),
            statusNote: blocked
              ? APPROVAL_NOTE
              : prev.holdToTalk
                ? "Hold to talk enabled — press and hold to speak."
                : "Listening — speak naturally or use Hold to talk.",
          },
    );

    const client = speechClientRef.current;
    if (client === undefined) return;

    const gen = ++connectGenRef.current;
    startupAbortRef.current?.abort();
    const startupAbort = new AbortController();
    startupAbortRef.current = startupAbort;
    void import("./voiceCallAudioDriver")
      .then(({ createVoiceCallAudioDriver }) => {
        const latest = activeCallRef.current;
        if (gen !== connectGenRef.current || startupAbort.signal.aborted || latest === undefined) {
          return;
        }
        const liveBridge = bridgesRef.current.get(
          targetKey(latest.target.mode, latest.target.threadId),
        );
        const startPaused =
          latest.pendingApprovals > 0 ||
          (callUsedBridgeRef.current && (liveBridge === undefined || !liveBridge.canSubmit));
        const driver = createVoiceCallAudioDriver({
          client,
          target: latest.target,
          backend: latest.backend,
          liveProviderInstanceId: latest.liveProviderInstanceId,
          liveModelId: latest.liveModelId,
          language: preferredLanguageRef.current,
          streamingSupported: streamingSupportedRef.current,
          holdToTalk: latest.holdToTalk,
          initiallyMuted: latest.muted,
          initiallyPaused: startPaused,
          preferWavClip: preferWavClipRef.current,
          signal: startupAbort.signal,
          onTranscript: (utteranceId, text) => {
            void receiveFinalUtterance({ utteranceId, spokenText: text });
          },
          onLiveCaption: (speaker, text, final) => {
            if (!final || text.trim().length === 0) return;
            if (speaker === "agent") lastSpokenRef.current = text.trim();
            setActiveCall((prev) =>
              prev === undefined || prev.consentPending
                ? prev
                : {
                    ...prev,
                    state: speaker === "agent" ? "speaking" : prev.state,
                    captions: [
                      ...prev.captions.slice(-24),
                      {
                        id: makeId("livecap"),
                        speaker,
                        text: text.trim(),
                        timestampMs: Date.now(),
                      },
                    ],
                  },
            );
          },
          onDelegatedRequest: (req) => {
            void receiveFinalUtterance({
              utteranceId: req.utteranceId,
              spokenText: req.spokenText,
              reformulatedText: req.reformulatedText,
              scopeChanged: req.scopeChanged,
              requiresReview: req.requiresReview,
            });
          },
          onStatusNote: (note) => {
            setActiveCall((prev) =>
              prev === undefined || prev.consentPending
                ? prev
                : {
                    ...prev,
                    state: prev.state === "transcribing" ? "listening" : prev.state,
                    statusNote: note,
                  },
            );
          },
          onError: (message) => {
            setActiveCall((prev) =>
              prev === undefined || prev.consentPending
                ? prev
                : {
                    ...prev,
                    state: prev.muted ? "muted" : "listening",
                    statusNote: message,
                  },
            );
          },
          onTerminalEnd: (reason) => {
            if (gen === connectGenRef.current) {
              endCall(reason);
            }
          },
        });
        driverRef.current = driver;
      })
      .catch(() => {
        if (gen !== connectGenRef.current) return;
        setActiveCall((prev) =>
          prev === undefined ? undefined : { ...prev, statusNote: "Could not open microphone." },
        );
      });
  }, [endCall, readAloud, receiveFinalUtterance]);

  const cancelConsent = useCallback(() => {
    teardownDriver();
    submitRef.current = undefined;
    returnRef.current = undefined;
    briefingHandlerRef.current = undefined;
    setActiveCall(undefined);
  }, [teardownDriver]);

  const toggleMute = useCallback(() => {
    setActiveCall((current) => {
      if (current === undefined || current.consentPending) return current;
      const nextMuted = !current.muted;
      driverRef.current?.setMuted(nextMuted);
      return {
        ...current,
        muted: nextMuted,
        holdingToTalk: false,
        state: nextMuted ? "muted" : current.pendingApprovals > 0 ? "needs-you" : "listening",
        statusNote: nextMuted ? "Microphone muted." : "Listening.",
      };
    });
  }, []);

  const toggleHoldToTalk = useCallback(() => {
    setActiveCall((current) => {
      if (current === undefined) return undefined;
      if (!current.consentPending && current.backend === "gemini-live") {
        return {
          ...current,
          statusNote:
            "Gemini Live locks Hold to talk for the active call — end and restart to switch.",
        };
      }
      const nextHold = !current.holdToTalk;
      driverRef.current?.setHoldToTalk(nextHold);
      return {
        ...current,
        holdToTalk: nextHold,
        holdingToTalk: false,
        statusNote: nextHold
          ? "Hold to talk enabled — press and hold to speak."
          : "Listening hands-free.",
      };
    });
  }, []);

  const beginHoldToTalkTurn = useCallback(() => {
    const current = activeCallRef.current;
    if (
      current === undefined ||
      current.consentPending ||
      current.muted ||
      current.heldReason !== undefined ||
      current.pendingApprovals > 0
    ) {
      return;
    }
    setActiveCall((prev) =>
      prev === undefined
        ? undefined
        : { ...prev, holdingToTalk: true, state: "listening", statusNote: "Listening while held…" },
    );
    void driverRef.current?.beginHoldToTalk();
  }, []);

  const endHoldToTalkTurn = useCallback(() => {
    const current = activeCallRef.current;
    if (current === undefined || !current.holdingToTalk) return;
    setActiveCall((prev) =>
      prev === undefined
        ? undefined
        : {
            ...prev,
            holdingToTalk: false,
            state: "transcribing",
            statusNote: "Finishing your turn…",
          },
    );
    void driverRef.current?.finishTurnNow();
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
    const current = activeCallRef.current;
    if (
      current === undefined ||
      current.consentPending ||
      current.muted ||
      current.heldReason !== undefined ||
      current.pendingApprovals > 0
    ) {
      return;
    }
    setActiveCall((prev) =>
      prev === undefined
        ? undefined
        : { ...prev, state: "transcribing", statusNote: "Finishing your turn…" },
    );
    const driver = driverRef.current;
    if (driver !== undefined) {
      void driver.finishTurnNow();
    }
  }, []);

  const bargeIn = useCallback(() => {
    // Interrupting playback stops audio immediately without cancelling agent work.
    readAloud?.silenceForTakeover();
    speakingSourceIdRef.current = undefined;
    driverRef.current?.bargeIn();
    setActiveCall((current) => {
      if (current === undefined || current.consentPending) return current;
      return {
        ...current,
        state: current.muted ? "muted" : current.pendingApprovals > 0 ? "needs-you" : "listening",
        statusNote: "Interrupted playback. Any running work continues.",
      };
    });
  }, [readAloud]);

  const returnToTarget = useCallback(() => {
    returnRef.current?.();
  }, []);

  const confirmPendingUtterance = useCallback(async () => {
    const call = activeCallRef.current;
    const pending = call?.pendingUtterance;
    if (pending === undefined || call?.heldReason !== undefined) return;
    await dispatchUtterance(pending);
  }, [dispatchUtterance]);

  const dismissPendingUtterance = useCallback(() => {
    const discarded = activeCallRef.current?.pendingUtterance;
    if (discarded !== undefined) submittedIdsRef.current.add(discarded.utteranceId);
    setActiveCall((current) =>
      current === undefined
        ? undefined
        : {
            ...withWaiting(current, waitingUtterances(current).slice(1)),
            statusNote: "Discarded unconfirmed speech.",
          },
    );
  }, []);

  const pushAgentUpdate = useCallback(
    (text: string, turnId?: string) => {
      const clean = text.trim();
      if (clean.length === 0) return;
      lastSpokenRef.current = clean;
      const current = activeCallRef.current;
      if (current === undefined || current.consentPending) return;
      setActiveCall((prev) =>
        prev === undefined || prev.consentPending
          ? prev
          : {
              ...prev,
              state: "speaking",
              statusNote: undefined,
              captions: [
                ...prev.captions.slice(-24),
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
      if (current.backend === "turn-by-turn") {
        speakCallText(current, clean, turnId ?? makeId("upd"));
      }
    },
    [speakCallText],
  );

  const pushBriefing = useCallback(
    (input: {
      readonly spokenText: string;
      readonly evidenceKeys: ReadonlyArray<string>;
      readonly sources: ReadonlyArray<VoiceCallBriefingSource>;
    }): boolean => {
      const current = activeCallRef.current;
      if (current === undefined || current.consentPending) return false;
      const clean = input.spokenText.trim();
      const unseen = input.evidenceKeys.filter((key) => !announcedBriefingKeysRef.current.has(key));
      // Allow explicit empty-evidence "No new changes..." repeat answers to speak,
      // while still deduplicating repeat pushes of already-announced evidence keys.
      if (input.evidenceKeys.length > 0 && unseen.length === 0) {
        setActiveCall((prev) =>
          prev === undefined ? undefined : { ...prev, briefingSources: input.sources },
        );
        return false;
      }
      if (input.evidenceKeys.length === 0 && clean.length === 0) {
        setActiveCall((prev) =>
          prev === undefined ? undefined : { ...prev, briefingSources: input.sources },
        );
        return false;
      }
      for (const key of unseen) announcedBriefingKeysRef.current.add(key);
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
      if (clean.length > 0) {
        speakCallText(current, clean, makeId("brief"));
      }
      return true;
    },
    [speakCallText],
  );

  const requestCoordinatorBriefing = useCallback(async () => {
    const current = activeCallRef.current;
    if (current === undefined || current.consentPending) return;
    if (briefingHandlerRef.current !== undefined) {
      await briefingHandlerRef.current();
      return;
    }
    const client = speechClientRef.current;
    if (!current.isCoordinator || client?.coordinatorBriefing === undefined) return;
    const originCallId = current.callId;
    const bridge = bridgesRef.current.get(targetKey(current.target.mode, current.target.threadId));
    try {
      const response = await client.coordinatorBriefing({
        mode: current.target.mode === "work" ? "folder" : "checkout",
        coordinatorThreadId: current.target.threadId,
        announcedEvidenceKeys: Array.from(announcedBriefingKeysRef.current),
      });
      if (activeCallRef.current?.callId !== originCallId) return;
      pushBriefing({
        spokenText: response.spokenText,
        evidenceKeys: response.evidenceKeys,
        sources: response.sources.map((src) => ({
          id: src.id,
          label: src.label,
          projectName: src.projectName,
          freshnessLabel: src.freshnessLabel,
          needsCardAction: src.needsCardAction,
          evidenceKey: src.evidenceKey,
          onInspect: () => {
            // Prefer app-level navigation first so cross-Project worker threads open
            // with their own Project ID rather than the coordinator's Project ID.
            if (onInspectThreadRef.current !== undefined) {
              onInspectThreadRef.current(src.mode, src.threadId, src.label);
            } else if (bridge?.onInspectThread !== undefined) {
              bridge.onInspectThread(src.mode, src.threadId);
            } else {
              returnRef.current?.();
            }
          },
        })),
      });
    } catch (error) {
      if (activeCallRef.current?.callId !== originCallId) return;
      setActiveCall((prev) =>
        prev === undefined || prev.callId !== originCallId
          ? prev
          : {
              ...prev,
              statusNote:
                error instanceof Error ? error.message : "Could not load coordinator briefing.",
            },
      );
    }
  }, [pushBriefing]);

  const setNeedsYou = useCallback((pendingApprovals: number, reason?: string) => {
    const blocked = pendingApprovals > 0;
    // Answering the last card opens no microphone that the thread's hold keeps closed.
    driverRef.current?.setPaused(blocked || activeCallRef.current?.heldReason !== undefined);
    setActiveCall((current) => {
      if (current === undefined || current.consentPending) return current;
      return {
        ...current,
        pendingApprovals,
        holdingToTalk: false,
        state: blocked ? "needs-you" : current.muted ? "muted" : "listening",
        statusNote: blocked ? (reason ?? APPROVAL_NOTE) : "Ready to listen.",
      };
    });
  }, []);

  // Live synchronization between the pinned call target's registered workspace bridge
  // and the active call (pending decisions, Done state, navigation pause/resume, and ended turns).
  useEffect(() => {
    const current = activeCallRef.current;
    if (current === undefined || current.consentPending) return;
    const bridge = bridgesRef.current.get(targetKey(current.target.mode, current.target.threadId));
    if (bridge === undefined) {
      // If the pinned thread unmounted because the person navigated away, pause capture
      // until they return so turns and approval checks stay strictly synchronized.
      if (callUsedBridgeRef.current) {
        driverRef.current?.setPaused(true);
        setActiveCall((prev) =>
          prev === undefined ||
          prev.statusNote === "Paused while viewing another thread — click Return to continue."
            ? prev
            : {
                ...prev,
                heldReason: undefined,
                holdingToTalk: false,
                state: prev.muted ? "muted" : "needs-you",
                statusNote: "Paused while viewing another thread — click Return to continue.",
              },
        );
      }
      return;
    }

    callUsedBridgeRef.current = true;
    // Keep latest submit/return callbacks fresh without dropping the pinned call.
    submitRef.current = bridge.submitUtterance;
    if (bridge.onReturn !== undefined) returnRef.current = bridge.onReturn;

    const { heldReason } = bridge;
    if (!bridge.canSubmit && heldReason === undefined) {
      driverRef.current?.setPaused(true);
      setActiveCall((prev) =>
        prev === undefined || (prev.statusNote === CLOSED_NOTE && prev.heldReason === undefined)
          ? prev
          : {
              ...prev,
              heldReason: undefined,
              holdingToTalk: false,
              state: "needs-you",
              statusNote: CLOSED_NOTE,
            },
      );
      return;
    }

    if (heldReason !== current.heldReason) {
      setActiveCall((prev) =>
        prev === undefined || prev.consentPending ? prev : withHold(prev, heldReason),
      );
    }

    // Resume capture cleanly when returning to the pinned thread or when canSubmit recovers.
    const shouldPause = heldReason !== undefined || bridge.pendingDecisions > 0;
    if (bridge.pendingDecisions !== current.pendingApprovals) {
      setNeedsYou(bridge.pendingDecisions);
    } else if (!shouldPause && current.state === "needs-you") {
      setActiveCall((prev) =>
        prev === undefined || prev.consentPending
          ? prev
          : {
              ...prev,
              state: prev.muted ? "muted" : "listening",
              statusNote: prev.muted ? "Microphone muted." : "Listening.",
            },
      );
    }
    // After `setNeedsYou`, which goes by the hold as the call last showed it.
    driverRef.current?.setPaused(shouldPause);

    // A turn that was running when the hold began is still answered aloud.
    const endedTurn = bridge.latestEndedTurn;
    if (endedTurn !== undefined && endedTurn.key !== lastSeenTurnKeyRef.current) {
      lastSeenTurnKeyRef.current = endedTurn.key;
      const callId = current.callId;
      const backend = current.backend;
      const { key, reply = "", failed } = endedTurn;
      // The turn answers every request that waits no longer: the one it began with
      // and those that joined it. With none of them it was not the call's.
      const waiting = new Set(bridge.waitingMessageIds);
      const waits = ({ queuedMessageId }: OpenLiveRequest) =>
        queuedMessageId !== undefined && waiting.has(queuedMessageId);
      const answered = openLiveRequestsRef.current.filter((request) => !waits(request));
      openLiveRequestsRef.current = openLiveRequestsRef.current.filter(waits);
      void loadVoiceCallPolicy().then(async ({ formatCallSpokenUpdate }) => {
        const live = activeCallRef.current;
        if (live === undefined || live.callId !== callId || live.consentPending) return;
        const noAnswer = failed === true ? FAILED_TURN : UNANSWERED_TURN;
        const summary = reply.trim().length > 0 ? formatCallSpokenUpdate(reply) : noAnswer;
        if (backend === "turn-by-turn") {
          pushAgentUpdate(summary, key);
          return;
        }
        if (answered.length > 0 && openLiveRequestsRef.current.length === 0) {
          setActiveCall((prev) =>
            prev === undefined || prev.callId !== callId || prev.state !== "working"
              ? prev
              : atRest(prev),
          );
        }
        for (const [index, { utteranceId }] of answered.entries()) {
          await driverRef.current?.reportToolResult(
            utteranceId,
            index === 0 ? summary : SHARED_TURN,
          );
        }
      });
    }
  }, [bridgeRevision, activeCall?.consentPending, pushAgentUpdate, setNeedsYou]);

  const value = useMemo<VoiceCallContextValue>(
    () => ({
      activeCall,
      registerTargetBridge,
      getTargetBridge,
      requestStartCall,
      selectCallBackend,
      acceptConsentAndConnect,
      cancelConsent,
      endCall,
      toggleMute,
      toggleHoldToTalk,
      beginHoldToTalkTurn,
      endHoldToTalkTurn,
      toggleReviewBeforeSend,
      toggleCollapsed,
      finishTurnNow,
      bargeIn,
      returnToTarget,
      requestCoordinatorBriefing,
      receiveFinalUtterance,
      confirmPendingUtterance,
      dismissPendingUtterance,
      pushAgentUpdate,
      pushBriefing,
      setNeedsYou,
    }),
    [
      activeCall,
      registerTargetBridge,
      getTargetBridge,
      requestStartCall,
      selectCallBackend,
      acceptConsentAndConnect,
      cancelConsent,
      endCall,
      toggleMute,
      toggleHoldToTalk,
      beginHoldToTalkTurn,
      endHoldToTalkTurn,
      toggleReviewBeforeSend,
      toggleCollapsed,
      finishTurnNow,
      bargeIn,
      returnToTarget,
      requestCoordinatorBriefing,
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

/**
 * Registers an active thread workspace so desktop calls connect to its real
 * submission queue, ended turns, and live approval cards.
 */
export function useRegisterVoiceCallTarget(bridge: VoiceCallThreadBridge | undefined): void {
  const voiceCall = useVoiceCall();
  const register = voiceCall?.registerTargetBridge;
  const latestRef = useRef(bridge);
  latestRef.current = bridge;

  const mode = bridge?.target.mode;
  const threadId = bridge?.target.threadId;
  const canSubmit = bridge?.canSubmit;
  const heldReason = bridge?.heldReason;
  const pendingDecisions = bridge?.pendingDecisions;
  const isCoordinator = bridge?.isCoordinator;
  const endedTurnKey = bridge?.latestEndedTurn?.key;
  const title = bridge?.target.title;
  const agentLabel = bridge?.target.agentLabel;

  useEffect(() => {
    const initial = latestRef.current;
    if (register === undefined || initial === undefined) return undefined;
    let active = true;
    const boundMode = initial.target.mode;
    const boundThreadId = initial.target.threadId;
    const boundHostLabel = initial.target.hostLabel;
    const stableBridge: VoiceCallThreadBridge = {
      get target() {
        return latestRef.current?.target ?? initial.target;
      },
      get canSubmit() {
        return active && (latestRef.current?.canSubmit ?? false);
      },
      get heldReason() {
        return latestRef.current?.heldReason;
      },
      get isCoordinator() {
        return latestRef.current?.isCoordinator;
      },
      get pendingDecisions() {
        return latestRef.current?.pendingDecisions ?? 0;
      },
      get latestEndedTurn() {
        return latestRef.current?.latestEndedTurn;
      },
      get waitingMessageIds() {
        return latestRef.current?.waitingMessageIds;
      },
      submitUtterance: (utteranceId, text) => {
        const cur = latestRef.current;
        if (
          !active ||
          cur === undefined ||
          cur.target.mode !== boundMode ||
          cur.target.threadId !== boundThreadId ||
          cur.target.hostLabel !== boundHostLabel
        ) {
          return Promise.resolve({
            ok: false,
            message: "Return to the original thread before sending another spoken turn.",
          });
        }
        return cur.submitUtterance(utteranceId, text);
      },
      ...(initial.onReturn === undefined
        ? {}
        : { onReturn: () => latestRef.current?.onReturn?.() }),
      ...(initial.onInspectThread === undefined
        ? {}
        : {
            onInspectThread: (m: string, id: string) => latestRef.current?.onInspectThread?.(m, id),
          }),
    };
    const unregister = register(stableBridge);
    return () => {
      active = false;
      unregister();
    };
  }, [
    register,
    mode,
    threadId,
    canSubmit,
    heldReason,
    pendingDecisions,
    isCoordinator,
    endedTurnKey,
    title,
    agentLabel,
  ]);
}
