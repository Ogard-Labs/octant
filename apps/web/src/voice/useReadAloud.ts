import type { SettingsDeepLink } from "@octant/contracts";
import {
  EXPRESSIVE_PLAYBACK_PAIRED_REASON,
  VOICE_EXPRESSIVE_PLAYBACK_TARGET,
  VOICE_SYNTHESIS_TARGET,
  type ReadAloudMode,
  type ReadAloudTurnOutcome,
  type SavedSystemVoice,
} from "@octant/domain";
import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import type {
  ReadAloudExpressiveVoice,
  ReadAloudPhase,
  ReadAloudSnapshot,
  ReadAloudVoice,
} from "./readAloudController";
import {
  createReadAloudHandle,
  useReadAloudController,
  type ReadAloudControllerHandle,
} from "./ReadAloudContext";
import {
  EXPRESSIVE_PLAYBACK_PENDING_REASON,
  useSpeechCapability,
} from "./SpeechCapabilityContext";

export type { ReadAloudPhase, ReadAloudSnapshot, ReadAloudVoice } from "./readAloudController";

export interface UseReadAloudOptions {
  /** Identifies the consumer so only the active source shows Pause/Stop controls. */
  readonly sourceId?: string | undefined;
  /** Plain label shown in the playback bar (e.g. thread title or "Navigator"). */
  readonly originLabel?: string | undefined;
  /** Optional jump-back action when the person navigates away while listening. */
  readonly onReturn?: (() => void) | undefined;
}

export interface ReadAloudSpeakOptions {
  readonly mode?: ReadAloudMode | undefined;
  readonly outcome?: ReadAloudTurnOutcome | undefined;
  readonly originLabel?: string | undefined;
  readonly canSwitchMode?: boolean | undefined;
  readonly voiceOverride?: SavedSystemVoice | undefined;
}

export interface ReadAloud {
  /**
   * Where speech would come from: the configured provider, this computer's
   * own voices when no provider is set, `unavailable` when a saved provider
   * voice cannot play right now (never silently switched to system voices), or
   * nowhere at all.
   */
  readonly voice: ReadAloudVoice;
  readonly unavailableReason: string | undefined;
  readonly settingsTarget: SettingsDeepLink | undefined;
  readonly openVoiceSettings: (() => void) | undefined;
  /** Opt-in, host-only expressive Realtime playback (`gpt-realtime-2.1-mini`), distinct from verbatim read-aloud. */
  readonly expressiveVoice: ReadAloudExpressiveVoice;
  readonly expressiveUnavailableReason: string | undefined;
  /** True when expressive playback is unavailable due to a local setting the person can repair in Settings. */
  readonly expressiveRepairable: boolean;
  readonly openExpressiveSettings: (() => void) | undefined;
  /** True while this consumer owns an active reading (loading, speaking, or paused). */
  readonly active: boolean;
  /** True while this consumer's reading is loading or actively playing audio. */
  readonly speaking: boolean;
  /** True while this consumer's reading is paused. */
  readonly paused: boolean;
  /** True while this consumer's first or next provider piece is still fetching. */
  readonly loading: boolean;
  readonly phase: ReadAloudPhase;
  readonly mode: ReadAloudMode;
  readonly speed: number;
  readonly notice: string | undefined;
  readonly error: string | undefined;
  readonly speak: (text: string, options?: ReadAloudSpeakOptions) => Promise<void>;
  readonly speakExpressive: (text: string, options?: ReadAloudSpeakOptions) => Promise<void>;
  readonly pause: () => void;
  readonly resume: () => void;
  readonly stop: () => void;
  readonly clearError: () => void;
  readonly setSpeed: (speed: number) => void;
  readonly setMode: (mode: ReadAloudMode) => void;
  readonly returnToOrigin: () => void;
}

/**
 * Reads text aloud through the window's single foreground playback owner. A
 * configured synthesis endpoint is asked for audio and the bytes are played;
 * without one this computer's speech synthesizer speaks locally and the host
 * is never called. A saved provider voice that is unavailable or fails is
 * reported, never quietly replaced by the system voice.
 */
export function useReadAloud(options: UseReadAloudOptions = {}): ReadAloud {
  const speech = useSpeechCapability();
  const sharedController = useReadAloudController();
  const [localController] = useState<ReadAloudControllerHandle>(
    () => sharedController ?? createReadAloudHandle(),
  );
  const controller = sharedController ?? localController;
  const ownsLocalController = sharedController === undefined;
  const fallbackId = useId();
  const sourceId = options.sourceId ?? fallbackId;

  const onReturnRef = useRef(options.onReturn);
  onReturnRef.current = options.onReturn;
  const hasOnReturn = options.onReturn !== undefined;
  const onReturn = useCallback(() => onReturnRef.current?.(), []);

  useEffect(() => {
    if (!ownsLocalController) return undefined;
    localController.attach();
    return () => localController.detach();
  }, [localController, ownsLocalController]);

  const snapshot = useSyncExternalStore(
    controller.subscribe,
    controller.snapshot,
    controller.snapshot,
  );

  const synthesis = speech.status.synthesis;
  const providerReady = synthesis.status === "ready" && speech.client !== undefined;
  const providerUnavailable = synthesis.status === "unavailable";
  const unavailableReason = providerUnavailable ? synthesis.reason : undefined;
  const settingsTarget = synthesis.status === "ready" ? undefined : synthesis.settingsTarget;
  const systemAvailable = typeof window !== "undefined" && "speechSynthesis" in window;
  const voice: ReadAloudVoice = providerReady
    ? "provider"
    : providerUnavailable
      ? "unavailable"
      : systemAvailable
        ? "system"
        : "none";

  const expressive = speech.expressivePlayback;
  const expressiveVoice: ReadAloudExpressiveVoice =
    expressive.status === "ready" && speech.client?.synthesizeExpressive !== undefined
      ? "ready"
      : expressive.status === "unavailable"
        ? "unavailable"
        : "unconfigured";
  const expressiveUnavailableReason =
    expressive.status === "unavailable" ? expressive.reason : undefined;
  const expressiveRepairable =
    expressive.status === "unavailable" &&
    expressive.reason !== EXPRESSIVE_PLAYBACK_PAIRED_REASON &&
    expressive.reason !== EXPRESSIVE_PLAYBACK_PENDING_REASON;
  const expressiveSettingsTarget =
    expressive.status === "ready" ? VOICE_EXPRESSIVE_PLAYBACK_TARGET : expressive.settingsTarget;

  const isOwned = snapshot.sourceId === sourceId && snapshot.phase !== "idle";
  const phase: ReadAloudPhase = isOwned ? snapshot.phase : "idle";
  const speaking = phase === "speaking" || phase === "loading";
  const paused = phase === "paused";
  const loading = phase === "loading";
  const error = snapshot.errorSourceId === sourceId ? snapshot.error : undefined;
  const notice = isOwned ? snapshot.notice : undefined;

  const originLabel = options.originLabel ?? "Reply";
  const speak = useCallback(
    (text: string, speakOptions?: ReadAloudSpeakOptions) =>
      controller.speak({
        sourceId,
        originLabel: speakOptions?.originLabel ?? originLabel,
        text,
        outcome: speakOptions?.outcome,
        mode: speakOptions?.mode,
        transport: "synthesis",
        canSwitchMode: speakOptions?.canSwitchMode,
        voiceOverride: speakOptions?.voiceOverride,
        ...(hasOnReturn ? { onReturn } : {}),
        capability: {
          voice,
          unavailableReason,
          expressiveVoice,
          expressiveUnavailableReason,
          client: speech.client,
          preferredLocale: speech.preferredLanguage,
        },
      }),
    [
      controller,
      expressiveUnavailableReason,
      expressiveVoice,
      hasOnReturn,
      onReturn,
      originLabel,
      sourceId,
      speech.client,
      speech.preferredLanguage,
      unavailableReason,
      voice,
    ],
  );

  const speakExpressive = useCallback(
    (text: string, speakOptions?: ReadAloudSpeakOptions) =>
      controller.speak({
        sourceId,
        originLabel: speakOptions?.originLabel ?? originLabel,
        text,
        outcome: speakOptions?.outcome,
        mode: speakOptions?.mode,
        transport: "expressive",
        canSwitchMode: speakOptions?.canSwitchMode,
        ...(hasOnReturn ? { onReturn } : {}),
        capability: {
          voice,
          unavailableReason,
          expressiveVoice,
          expressiveUnavailableReason,
          client: speech.client,
          preferredLocale: speech.preferredLanguage,
        },
      }),
    [
      controller,
      expressiveUnavailableReason,
      expressiveVoice,
      hasOnReturn,
      onReturn,
      originLabel,
      sourceId,
      speech.client,
      speech.preferredLanguage,
      unavailableReason,
      voice,
    ],
  );

  const pause = useCallback(() => {
    if (controller.snapshot().sourceId === sourceId) controller.pause();
  }, [controller, sourceId]);

  const resume = useCallback(() => {
    if (controller.snapshot().sourceId === sourceId) controller.resume();
  }, [controller, sourceId]);

  const stop = useCallback(() => {
    controller.stop();
  }, [controller]);

  const clearError = useCallback(() => {
    controller.clearError(sourceId);
  }, [controller, sourceId]);

  const setSpeed = useCallback((speed: number) => controller.setSpeed(speed), [controller]);
  const setMode = useCallback((mode: ReadAloudMode) => controller.setMode(mode), [controller]);
  const returnToOrigin = useCallback(() => controller.returnToOrigin(), [controller]);

  const openSettings = speech.openSettings;
  const openVoiceSettings = useCallback(
    () => openSettings?.(settingsTarget ?? VOICE_SYNTHESIS_TARGET),
    [openSettings, settingsTarget],
  );
  const openExpressiveSettings = useCallback(
    () => openSettings?.(expressiveSettingsTarget ?? VOICE_EXPRESSIVE_PLAYBACK_TARGET),
    [expressiveSettingsTarget, openSettings],
  );

  return {
    voice,
    unavailableReason,
    settingsTarget,
    openVoiceSettings: openSettings === undefined ? undefined : openVoiceSettings,
    expressiveVoice,
    expressiveUnavailableReason,
    expressiveRepairable,
    openExpressiveSettings:
      openSettings === undefined || !expressiveRepairable ? undefined : openExpressiveSettings,
    active: isOwned,
    speaking,
    paused,
    loading,
    phase,
    mode: snapshot.mode,
    speed: snapshot.speed,
    notice,
    error,
    speak,
    speakExpressive,
    pause,
    resume,
    stop,
    clearError,
    setSpeed,
    setMode,
    returnToOrigin,
  };
}

/** Observes the window's single foreground read-aloud session for the global bar. */
export function useActiveReadAloud(): {
  readonly snapshot: ReadAloudSnapshot | undefined;
  readonly controller: ReadAloudControllerHandle | undefined;
} {
  const controller = useReadAloudController();
  const subscribe = useCallback(
    (listener: () => void) => controller?.subscribe(listener) ?? (() => undefined),
    [controller],
  );
  const getSnapshot = useCallback(() => controller?.snapshot(), [controller]);
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  return { snapshot, controller };
}
