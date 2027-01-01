import { SpeechClientFailure } from "@octant/client-runtime/speech-client";
import type { SettingsDeepLink } from "@octant/contracts";
import { readAloudPieces, VOICE_SYNTHESIS_TARGET } from "@octant/domain";
import { useCallback, useEffect, useRef, useState } from "react";
import { useSpeechCapability } from "./SpeechCapabilityContext";

export type ReadAloudVoice = "provider" | "system" | "unavailable" | "none";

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
  readonly speaking: boolean;
  readonly error: string | undefined;
  readonly speak: (text: string) => Promise<void>;
  readonly stop: () => void;
}

/**
 * Reads text aloud. A configured synthesis endpoint is asked for audio and the
 * bytes are played; without one the operating system's speech synthesizer
 * speaks locally and the host is never called. A saved provider voice that is
 * unavailable or fails is reported, never quietly replaced by the system voice
 * — Settings distinguishes a saved voice that cannot play from no selection.
 */
export function useReadAloud(): ReadAloud {
  const speech = useSpeechCapability();
  const [speaking, setSpeaking] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  const playback = useRef<{ audio: HTMLAudioElement; url: string; settle: () => void } | undefined>(
    undefined,
  );
  const requestId = useRef(0);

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

  const stop = useCallback(() => {
    requestId.current += 1;
    const current = playback.current;
    playback.current = undefined;
    if (current !== undefined) {
      current.audio.pause();
      URL.revokeObjectURL(current.url);
      current.settle();
    }
    if (systemAvailable) window.speechSynthesis.cancel();
    setSpeaking(false);
  }, [systemAvailable]);

  /** Resolves when the piece ends or is stopped; rejects when it cannot play. */
  const playPiece = useCallback(
    (bytes: Blob) =>
      new Promise<void>((resolve, reject) => {
        const url = URL.createObjectURL(bytes);
        const element = new Audio(url);
        const entry = { audio: element, url, settle: () => resolve() };
        playback.current = entry;
        const release = () => {
          if (playback.current === entry) playback.current = undefined;
          URL.revokeObjectURL(url);
        };
        element.addEventListener("ended", () => {
          release();
          resolve();
        });
        element.addEventListener("error", () => {
          release();
          reject(new PlaybackFailure());
        });
        element.play().catch((failure: unknown) => {
          release();
          reject(failure);
        });
      }),
    [],
  );

  const speak = useCallback(
    async (text: string) => {
      const spoken = text.trim();
      if (spoken.length === 0) return;
      stop();
      setError(undefined);
      if (voice === "unavailable") {
        setError(
          unavailableReason ??
            "The saved voice is unavailable. Choose another voice in Settings › Voice, images & video.",
        );
        return;
      }
      const id = ++requestId.current;
      if (voice === "provider" && speech.client !== undefined) {
        setSpeaking(true);
        // One request takes at most 4,096 characters, so a longer reply is read
        // in pieces. The next piece is asked for while the current one plays,
        // so the gap between them is the player's, not the provider's.
        const client = speech.client;
        const pieces = readAloudPieces(spoken);
        const fetchPiece = (piece: string) => {
          const asked = client.synthesize({ text: piece });
          // A chain stopped mid-way never awaits this; its failure is not news.
          asked.catch(() => undefined);
          return asked;
        };
        try {
          let upcoming = fetchPiece(pieces[0] ?? spoken);
          for (let index = 0; index < pieces.length; index += 1) {
            const audio = await upcoming;
            if (id !== requestId.current) return;
            const next = pieces[index + 1];
            if (next !== undefined) upcoming = fetchPiece(next);
            await playPiece(audio.bytes);
            if (id !== requestId.current) return;
          }
          setSpeaking(false);
        } catch (failure) {
          if (id !== requestId.current) return;
          setSpeaking(false);
          setError(
            failure instanceof PlaybackFailure
              ? "The audio could not be played."
              : failure instanceof SpeechClientFailure
                ? failure.message
                : "The reply could not be read aloud.",
          );
        }
        return;
      }
      if (voice === "system") {
        const utterance = new SpeechSynthesisUtterance(spoken);
        utterance.addEventListener("end", () => {
          if (id === requestId.current) setSpeaking(false);
        });
        utterance.addEventListener("error", () => {
          if (id !== requestId.current) return;
          setSpeaking(false);
          setError("This computer's voice could not read the reply.");
        });
        setSpeaking(true);
        window.speechSynthesis.speak(utterance);
      }
    },
    [playPiece, speech.client, stop, unavailableReason, voice],
  );

  const openSettings = speech.openSettings;
  const openVoiceSettings = useCallback(
    () => openSettings?.(settingsTarget ?? VOICE_SYNTHESIS_TARGET),
    [openSettings, settingsTarget],
  );

  useEffect(() => stop, [stop]);

  return {
    voice,
    unavailableReason,
    settingsTarget,
    openVoiceSettings: openSettings === undefined ? undefined : openVoiceSettings,
    speaking,
    error,
    speak,
    stop,
  };
}

class PlaybackFailure extends Error {}
