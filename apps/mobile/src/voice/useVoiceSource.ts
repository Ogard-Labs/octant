import { useEffect, useState } from "react";
import { AppState } from "react-native";
import { readMobileSpeechStatus, type MobileRemoteTransport } from "@octant/client-runtime";
import type { SpeechCapabilityStatus, SpeechStatusResponse } from "@octant/contracts";
import { t } from "../language/translate";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { useMobileSession } from "../session/MobileSessionContext";
import { voiceProblem, voiceSource } from "./voiceSource";

interface VoiceAnswer {
  readonly transport: MobileRemoteTransport;
  readonly status: SpeechCapabilityStatus | undefined;
  readonly lost: boolean;
}

/** A foreground read supersedes the last one, even across repeat pairings. */
export function useVoiceSource(
  transport: MobileRemoteTransport | undefined,
  kind: keyof SpeechStatusResponse,
) {
  const { hosts } = useMobileSession();
  const [answer, setAnswer] = useState<VoiceAnswer>();
  useEffect(() => {
    if (!transport) {
      setAnswer(undefined);
      return;
    }
    let active: AbortController | undefined;
    let ready = false;
    const check = () => {
      active?.abort();
      active = new AbortController();
      const { signal } = active;
      void readMobileSpeechStatus({ transport, signal }).then((status) => {
        if (signal.aborted) return;
        const next = status?.[kind];
        setAnswer({ transport, status: next, lost: ready && next?.status !== "ready" });
        ready = next?.status === "ready";
      });
    };
    check();
    let previous = AppState.currentState;
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "active" && previous !== "active") check();
      previous = next;
    });
    return () => {
      active?.abort();
      subscription.remove();
    };
  }, [transport, kind]);
  // Explain a vanished control once. A computer without Voice configured
  // should never fill the composer with a persistent setup prompt.
  useEffect(() => {
    if (!answer?.lost) return;
    const timer = setTimeout(
      () => setAnswer((value) => (value === answer ? { ...answer, lost: false } : value)),
      8000,
    );
    return () => clearTimeout(timer);
  }, [answer]);
  const current = answer && answer.transport === transport ? answer : undefined;
  const status = current?.status;
  const computer = formatScreenshotSafeLabel(
    hosts.find((host) => host.hostId === transport?.hostId)?.label ?? t("Computer"),
  );
  return {
    source: status?.status === "ready" ? `${computer} · ${voiceSource(status)}` : undefined,
    problem:
      current?.lost && status?.status !== "ready"
        ? `${computer} · ${voiceProblem(status)}`
        : undefined,
  };
}
