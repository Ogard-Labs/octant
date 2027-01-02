import type { SpeechClient } from "@octant/client-runtime/speech-client";
import type {
  ProviderInstance,
  SettingsDeepLink,
  SpeechCapabilityStatus,
  SpeechStatusResponse,
  VoiceSettings,
} from "@octant/contracts";
import {
  LOCAL_SPEECH_DOWNLOADING_REASON,
  OPENAI_TRANSCRIPTION_RETIREMENT_AT_MS,
  OPENAI_TRANSCRIPTION_SNAPSHOT_RETIREMENT_AT_MS,
  OPENAI_TTS_RETIREMENT_AT_MS,
  openAiTranscriptionRetirementFor,
  openAiTtsRetirementFor,
  speechStatusOf,
} from "@octant/domain";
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
import { ReadAloudProvider } from "./ReadAloudContext";
import { VoiceCallProvider } from "./VoiceCallContext";

const MAX_TIMEOUT_MS = 2_147_483_647;

const SPEECH_RETIREMENT_CUTOFFS_MS: ReadonlyArray<number> = [
  OPENAI_TTS_RETIREMENT_AT_MS,
  OPENAI_TRANSCRIPTION_SNAPSHOT_RETIREMENT_AT_MS,
  OPENAI_TRANSCRIPTION_RETIREMENT_AT_MS,
];

/**
 * Returns a stable discrete policy timestamp that only advances when `Date.now()`
 * crosses one of OpenAI's speech retirement cutoffs (Jan 6 TTS, Jan 20 snapshot
 * transcription, Feb 26 legacy transcription), so consumers never re-render from
 * raw `Date.now()` changes. Chains bounded timers for watched future cutoffs so
 * long-open windows (> 24.8 days) still flip automatically at each cutoff.
 */
export function useSpeechPolicyNow(watchCutoffsMs: ReadonlyArray<number>): number {
  const [tick, setTick] = useState(0);
  const now = Date.now();
  let policyNow = OPENAI_TTS_RETIREMENT_AT_MS - 1;
  for (const cutoff of SPEECH_RETIREMENT_CUTOFFS_MS) {
    if (now >= cutoff) policyNow = cutoff;
  }
  let nextWatchCutoff: number | undefined;
  for (const cutoff of watchCutoffsMs) {
    if (cutoff > now && (nextWatchCutoff === undefined || cutoff < nextWatchCutoff)) {
      nextWatchCutoff = cutoff;
    }
  }
  useEffect(() => {
    if (nextWatchCutoff === undefined) return undefined;
    const remaining = nextWatchCutoff - Date.now();
    const delay = Math.min(MAX_TIMEOUT_MS, Math.max(1, remaining));
    const timer = window.setTimeout(() => setTick((count) => count + 1), delay);
    return () => window.clearTimeout(timer);
  }, [nextWatchCutoff, tick]);
  return policyNow;
}

/**
 * Tracks whether the OpenAI TTS shutdown cutoff has passed as a stable boolean.
 */
export function useOpenAiTtsRetired(watch: boolean): boolean {
  const policyNow = useSpeechPolicyNow(watch ? [OPENAI_TTS_RETIREMENT_AT_MS] : []);
  return policyNow >= OPENAI_TTS_RETIREMENT_AT_MS;
}

export interface SpeechCapability {
  /** Absent when this renderer has no host speech routes to call. */
  readonly client: SpeechClient | undefined;
  /**
   * Readiness of each direction, decided by the same policy the host routes
   * run over the same inputs (Voice settings and the provider registry). A
   * surface reads this to decide whether to offer a control at all; the host
   * still resolves and enforces on every call.
   */
  readonly status: SpeechStatusResponse;
  /** Asks the host again, after something that may have made its engine ready. */
  readonly refresh: () => void;
  /** Opens Settings at the given voice target, where this host supports it. */
  readonly openSettings?: (target: SettingsDeepLink) => void;
  /** Saved preferred dictation/voice language tag when configured in Voice settings. */
  readonly preferredLanguage?: string | undefined;
  /** True when the active transcription route supports live streaming dictation. */
  readonly streamingSupported?: boolean | undefined;
}

const NO_SPEECH: SpeechCapability = {
  client: undefined,
  status: speechStatusOf({}, []),
  refresh: () => undefined,
};

const LIVE_STT_MODEL_PATTERN =
  /^(?:gpt-live-transcribe|voxtral-mini-transcribe-realtime-3-0|scribe_v3_live|gemini-transcribe-live-1)(?:-[a-z0-9._-]+)?$/i;

const SpeechCapabilityContext = createContext<SpeechCapability>(NO_SPEECH);

export interface SpeechCapabilityProviderProps {
  readonly client: SpeechClient | undefined;
  readonly settings: VoiceSettings;
  readonly instances: ReadonlyArray<ProviderInstance>;
  readonly onOpenSettings?: (target: SettingsDeepLink) => void;
  readonly onInspectThread?: ((mode: string, threadId: string, label?: string) => void) | undefined;
  readonly children: ReactNode;
}

/**
 * Hands every composer and Navigator one view of what voice can do right now,
 * so a microphone appears wherever text is typed without each surface threading
 * a client and two settings objects through its props.
 *
 * Whether the host's own engine is ready is a fact of the host (its system,
 * its speech model, whether this window is on it), so with that engine chosen
 * the host is asked, and asked again when the window regains focus. Until it
 * answers ready, no microphone is offered.
 */
export function SpeechCapabilityProvider(props: SpeechCapabilityProviderProps) {
  const local = props.settings.transcriptionEngine !== undefined;
  const client = props.client;
  const [hostTranscription, setHostTranscription] = useState<SpeechCapabilityStatus>();
  const [asked, setAsked] = useState(0);
  const refresh = useCallback(() => setAsked((count) => count + 1), []);
  const hasOpenSettings = props.onOpenSettings !== undefined;
  const onOpenSettingsRef = useRef(props.onOpenSettings);
  onOpenSettingsRef.current = props.onOpenSettings;
  const openSettings = useCallback(
    (target: SettingsDeepLink) => onOpenSettingsRef.current?.(target),
    [],
  );

  useEffect(() => {
    if (!local || client === undefined) {
      setHostTranscription(undefined);
      return undefined;
    }
    let live = true;
    const read = (upgradeOnly: boolean) => {
      // A read on focus only ever turns the microphone on. A slow or busy
      // helper must not take it away mid-dictation; a model that is gone is
      // said by the host when the clip is sent.
      client.status().then(
        (status) => {
          if (!live) return;
          if (upgradeOnly && status.transcription.status !== "ready") return;
          setHostTranscription(status.transcription);
        },
        () => undefined,
      );
    };
    const onFocus = () => read(true);
    read(false);
    window.addEventListener("focus", onFocus);
    return () => {
      live = false;
      window.removeEventListener("focus", onFocus);
    };
  }, [client, local, props.settings.language, asked]);

  // A download outlives the Settings page that started it. While the host says
  // one is under way, ask again now and then, so the microphone appears when
  // it ends; a model that is simply missing is not asked about again.
  const downloading =
    hostTranscription?.status === "unavailable" &&
    hostTranscription.reason === LOCAL_SPEECH_DOWNLOADING_REASON;
  useEffect(() => {
    if (!downloading) return undefined;
    const timer = window.setInterval(refresh, 2_000);
    return () => window.clearInterval(timer);
  }, [downloading, refresh]);

  const ttsRetirement = openAiTtsRetirementFor(
    props.settings.synthesis,
    props.instances,
    OPENAI_TTS_RETIREMENT_AT_MS - 1,
  );
  const transcriptionRetirement =
    props.settings.transcriptionEngine === undefined
      ? openAiTranscriptionRetirementFor(
          props.settings.transcription,
          props.instances,
          OPENAI_TTS_RETIREMENT_AT_MS - 1,
        )
      : undefined;
  const watchCutoffs = useMemo(() => {
    const list: Array<number> = [];
    if (ttsRetirement !== undefined) list.push(ttsRetirement.retiresAtMs);
    if (transcriptionRetirement !== undefined) list.push(transcriptionRetirement.retiresAtMs);
    return list;
  }, [ttsRetirement?.retiresAtMs, transcriptionRetirement?.retiresAtMs]);
  const policyNow = useSpeechPolicyNow(watchCutoffs);

  const value = useMemo<SpeechCapability>(() => {
    const status = speechStatusOf(props.settings, props.instances, undefined, {
      now: policyNow,
    });
    const effectiveStatus =
      local && hostTranscription !== undefined
        ? { ...status, transcription: hostTranscription }
        : status;
    const streamingSupported =
      effectiveStatus.transcription.status === "ready" &&
      ("engine" in effectiveStatus.transcription
        ? effectiveStatus.transcription.engine === "apple-speech"
        : LIVE_STT_MODEL_PATTERN.test(String(effectiveStatus.transcription.modelId)));
    return {
      client:
        local && client !== undefined
          ? {
              ...client,
              transcribe: async (input) => {
                const { toLocalClip } = await import("./localClip");
                return client.transcribe({ ...input, audio: await toLocalClip(input.audio) });
              },
            }
          : client,
      status: effectiveStatus,
      refresh,
      ...(hasOpenSettings ? { openSettings } : {}),
      ...(props.settings.language === undefined
        ? {}
        : { preferredLanguage: props.settings.language }),
      ...(streamingSupported ? { streamingSupported: true } : {}),
    };
  }, [
    client,
    local,
    hostTranscription,
    policyNow,
    props.settings,
    props.instances,
    refresh,
    hasOpenSettings,
    openSettings,
  ]);
  return (
    <SpeechCapabilityContext.Provider value={value}>
      <ReadAloudProvider>
        <VoiceCallProvider
          instances={props.instances}
          onInspectThread={props.onInspectThread}
          preferWavClip={props.settings.transcriptionEngine === "apple-speech"}
          preferredLanguage={value.preferredLanguage}
          speechClient={value.client}
          streamingSupported={value.streamingSupported === true}
          synthesisReady={value.status.synthesis.status === "ready"}
        >
          {props.children}
        </VoiceCallProvider>
      </ReadAloudProvider>
    </SpeechCapabilityContext.Provider>
  );
}

export function useSpeechCapability(): SpeechCapability {
  return useContext(SpeechCapabilityContext);
}
