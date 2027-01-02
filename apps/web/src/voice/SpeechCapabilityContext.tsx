import type { SpeechClient } from "@octant/client-runtime/speech-client";
import type {
  ProviderInstance,
  SettingsDeepLink,
  SpeechCapabilityStatus,
  SpeechStatusResponse,
  VoiceSettings,
} from "@octant/contracts";
import {
  EXPRESSIVE_PLAYBACK_PAIRED_REASON,
  expressivePlaybackStatusOf,
  LOCAL_SPEECH_DOWNLOADING_REASON,
  OPENAI_TRANSCRIPTION_RETIREMENT_AT_MS,
  OPENAI_TRANSCRIPTION_SNAPSHOT_RETIREMENT_AT_MS,
  OPENAI_TTS_RETIREMENT_AT_MS,
  openAiTranscriptionRetirementFor,
  openAiTtsRetirementFor,
  speechStatusOf,
  subscriptionDescriptorIdOf,
  VOICE_EXPRESSIVE_PLAYBACK_TARGET,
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
  /** Readiness of opt-in, host-only expressive Realtime playback (`gpt-realtime-2.1-mini`). */
  readonly expressivePlayback: SpeechCapabilityStatus;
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
  expressivePlayback: {
    status: "unconfigured",
    settingsTarget: VOICE_EXPRESSIVE_PLAYBACK_TARGET,
  },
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
function sameSpeechCapabilityStatus(
  left: SpeechCapabilityStatus | undefined,
  right: SpeechCapabilityStatus | undefined,
): boolean {
  if (left === right) return true;
  if (left === undefined || right === undefined || left.status !== right.status) return false;
  if (left.status === "ready" && right.status === "ready") {
    return (
      ("providerInstanceId" in left ? left.providerInstanceId : undefined) ===
        ("providerInstanceId" in right ? right.providerInstanceId : undefined) &&
      ("modelId" in left ? left.modelId : undefined) ===
        ("modelId" in right ? right.modelId : undefined) &&
      ("voice" in left ? left.voice : undefined) === ("voice" in right ? right.voice : undefined) &&
      ("engine" in left ? left.engine : undefined) ===
        ("engine" in right ? right.engine : undefined)
    );
  }
  if (left.status === "unavailable" && right.status === "unavailable") {
    return left.reason === right.reason;
  }
  return left.status === "unconfigured" && right.status === "unconfigured";
}

/** Shown while the host has not yet confirmed whether expressive playback is available here. */
export const EXPRESSIVE_PLAYBACK_PENDING_REASON =
  "Checking whether expressive playback is available on this computer.";

interface ConfirmedHostExpressive {
  readonly client: SpeechClient;
  readonly key: string;
  readonly status: SpeechCapabilityStatus;
}

function expressiveEndpointKeyOf(
  settings: VoiceSettings,
  instances: ReadonlyArray<ProviderInstance>,
): string {
  const ref = settings.expressivePlayback;
  if (ref === undefined) return "";
  const instance = instances.find(
    (candidate) => String(candidate.id) === String(ref.providerInstanceId),
  );
  if (instance === undefined) {
    return `${String(ref.providerInstanceId)}|${String(ref.modelId)}|${String(ref.voice)}|missing`;
  }
  const configKey =
    instance.driverKind === "openai-compatible"
      ? `${instance.configuration.baseUrl.trim()}|${instance.configuration.authentication}|${subscriptionDescriptorIdOf(instance.configuration) ?? ""}`
      : "";
  return [
    String(ref.providerInstanceId),
    String(ref.modelId),
    String(ref.voice),
    instance.driverKind,
    instance.enabled ? "enabled" : "disabled",
    configKey,
  ].join("|");
}

function expressiveReadyMatchesSelection(
  status: SpeechCapabilityStatus,
  selected: VoiceSettings["expressivePlayback"],
): boolean {
  if (status.status !== "ready" || selected === undefined) return false;
  if (!("providerInstanceId" in status)) return false;
  return (
    String(status.providerInstanceId) === String(selected.providerInstanceId) &&
    String(status.modelId) === String(selected.modelId) &&
    status.voice !== undefined &&
    String(status.voice) === String(selected.voice)
  );
}

function isPairedExpressiveDenial(status: SpeechCapabilityStatus | undefined): boolean {
  return (
    status !== undefined &&
    status.status === "unavailable" &&
    status.reason === EXPRESSIVE_PLAYBACK_PAIRED_REASON
  );
}

export function SpeechCapabilityProvider(props: SpeechCapabilityProviderProps) {
  const local = props.settings.transcriptionEngine !== undefined;
  const expressiveConfigured = props.settings.expressivePlayback !== undefined;
  const expressiveSelectionRef = useRef(props.settings.expressivePlayback);
  expressiveSelectionRef.current = props.settings.expressivePlayback;
  const expressiveKey = expressiveEndpointKeyOf(props.settings, props.instances);
  const client = props.client;
  const pairedExpressiveClientsRef = useRef<WeakSet<SpeechClient>>(new WeakSet());
  const [hostTranscription, setHostTranscription] = useState<SpeechCapabilityStatus>();
  const [hostExpressive, setHostExpressive] = useState<ConfirmedHostExpressive>();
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
    }
    if (!expressiveConfigured || client === undefined) {
      setHostExpressive(undefined);
    } else {
      setHostExpressive((prev) =>
        prev !== undefined && prev.client === client && prev.key === expressiveKey
          ? prev
          : undefined,
      );
    }
    if ((!local && !expressiveConfigured) || client === undefined) {
      return undefined;
    }
    let live = true;
    let latestRequest = 0;
    const read = (upgradeOnly: boolean) => {
      const requestSeq = ++latestRequest;
      // A read on focus never downgrades an already-ready microphone mid-dictation,
      // while still adopting initial unavailable/downloading status so download
      // polling starts even if focus supersedes the initial status request.
      // Expressive playback always requires authoritative host confirmation for
      // the selected provider, model, and voice.
      client.status().then(
        (status) => {
          if (!live || requestSeq !== latestRequest) return;
          if (local) {
            setHostTranscription((prev) => {
              if (
                upgradeOnly &&
                prev?.status === "ready" &&
                status.transcription.status !== "ready"
              ) {
                return prev;
              }
              return sameSpeechCapabilityStatus(prev, status.transcription)
                ? prev
                : status.transcription;
            });
          }
          if (expressiveConfigured) {
            const nextStatus: SpeechCapabilityStatus = status.expressivePlayback ?? {
              status: "unavailable",
              reason: EXPRESSIVE_PLAYBACK_PAIRED_REASON,
              settingsTarget: VOICE_EXPRESSIVE_PLAYBACK_TARGET,
            };
            if (isPairedExpressiveDenial(nextStatus)) {
              pairedExpressiveClientsRef.current.add(client);
            }
            if (
              nextStatus.status === "ready" &&
              !expressiveReadyMatchesSelection(nextStatus, expressiveSelectionRef.current)
            ) {
              setHostExpressive(undefined);
              return;
            }
            setHostExpressive((prev) =>
              prev !== undefined &&
              prev.client === client &&
              prev.key === expressiveKey &&
              sameSpeechCapabilityStatus(prev.status, nextStatus)
                ? prev
                : { client, key: expressiveKey, status: nextStatus },
            );
          }
        },
        () => {
          if (!live || requestSeq !== latestRequest) return;
          if (expressiveConfigured && !upgradeOnly) {
            setHostExpressive((prev) => {
              if (pairedExpressiveClientsRef.current.has(client)) {
                const denial: SpeechCapabilityStatus = {
                  status: "unavailable",
                  reason: EXPRESSIVE_PLAYBACK_PAIRED_REASON,
                  settingsTarget: VOICE_EXPRESSIVE_PLAYBACK_TARGET,
                };
                return prev !== undefined &&
                  prev.client === client &&
                  prev.key === expressiveKey &&
                  sameSpeechCapabilityStatus(prev.status, denial)
                  ? prev
                  : { client, key: expressiveKey, status: denial };
              }
              return undefined;
            });
          }
        },
      );
    };
    const onFocus = () => read(true);
    read(false);
    window.addEventListener("focus", onFocus);
    return () => {
      live = false;
      window.removeEventListener("focus", onFocus);
    };
  }, [client, local, expressiveConfigured, expressiveKey, props.settings.language, asked]);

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

  const matchedHostExpressive =
    hostExpressive !== undefined &&
    hostExpressive.client === client &&
    hostExpressive.key === expressiveKey
      ? hostExpressive.status
      : undefined;

  const value = useMemo<SpeechCapability>(() => {
    const status = speechStatusOf(props.settings, props.instances, undefined, {
      now: policyNow,
    });
    const currentLocalExpressive = expressivePlaybackStatusOf(props.settings, props.instances);
    let expressivePlayback: SpeechCapabilityStatus;
    if (!expressiveConfigured) {
      expressivePlayback = currentLocalExpressive;
    } else if (client === undefined) {
      expressivePlayback = {
        status: "unavailable",
        reason: EXPRESSIVE_PLAYBACK_PAIRED_REASON,
        settingsTarget: VOICE_EXPRESSIVE_PLAYBACK_TARGET,
      };
    } else if (matchedHostExpressive === undefined) {
      expressivePlayback = {
        status: "unavailable",
        reason: pairedExpressiveClientsRef.current.has(client)
          ? EXPRESSIVE_PLAYBACK_PAIRED_REASON
          : EXPRESSIVE_PLAYBACK_PENDING_REASON,
        settingsTarget: VOICE_EXPRESSIVE_PLAYBACK_TARGET,
      };
    } else if (matchedHostExpressive.status === "unavailable") {
      expressivePlayback = matchedHostExpressive;
    } else if (
      currentLocalExpressive.status !== "ready" ||
      !expressiveReadyMatchesSelection(matchedHostExpressive, props.settings.expressivePlayback)
    ) {
      expressivePlayback =
        currentLocalExpressive.status !== "ready"
          ? currentLocalExpressive
          : {
              status: "unavailable",
              reason: EXPRESSIVE_PLAYBACK_PENDING_REASON,
              settingsTarget: VOICE_EXPRESSIVE_PLAYBACK_TARGET,
            };
    } else {
      expressivePlayback = matchedHostExpressive;
    }
    const effectiveStatus: SpeechStatusResponse = {
      ...status,
      ...(local && hostTranscription !== undefined ? { transcription: hostTranscription } : {}),
      ...(expressiveConfigured ? { expressivePlayback } : {}),
    };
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
      expressivePlayback,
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
    expressiveConfigured,
    hostTranscription,
    matchedHostExpressive,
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
