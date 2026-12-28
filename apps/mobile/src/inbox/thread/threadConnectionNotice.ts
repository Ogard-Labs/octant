import { useEffect, useState } from "react";
import { MOBILE_COPY } from "../../copy";
import { t } from "../../language/translate";
import type { MobileHostHealthKind } from "../../session/MobileHostSessionHub";

export interface ThreadConnectionNotice {
  readonly title: string;
  readonly detail: string | undefined;
  /** The person can have the phone try the computer again now. */
  readonly retry: boolean;
}

/** How long a first connection may take before the thread says anything of it. */
const FIRST_CONNECTION_MS = 1_500;

/**
 * The one thing a thread says about its connection. It reads the computer's
 * health, which stays unanswered through every retry, so the words hold still
 * while the phone tries again.
 */
export function threadConnectionNotice(input: {
  readonly health: MobileHostHealthKind;
  /** The phone itself has no network. */
  readonly phoneOffline: boolean;
  /** The session holds, but the reply's stream or the session's renewal does not. */
  readonly behind: "reply" | "session" | undefined;
  /** A first connection that has only just begun. */
  readonly settling: boolean;
  readonly computer: string;
  /** When the page on screen was saved, for one drawn from this phone. */
  readonly saved: string | undefined;
  /** A message written now is kept and sent once the computer is back. */
  readonly sendsWait: boolean;
  /** Reading is all this page ever offers, whatever the connection does. */
  readonly readOnly: boolean;
  /** Trying again is offered here. */
  readonly mayRetry: boolean;
}): ThreadConnectionNotice | undefined {
  const { computer, health } = input;
  const answers = health === "ready" && input.saved === undefined;
  const detail = (readOnly: string): string | undefined => {
    const parts = [
      input.saved === undefined ? undefined : MOBILE_COPY.connectionSaved(input.saved),
      input.saved === undefined ? undefined : t("Last loaded page only."),
      input.sendsWait
        ? MOBILE_COPY.connectionSendsWait
        : input.readOnly || answers
          ? undefined
          : readOnly,
    ].filter((part) => part !== undefined);
    return parts.length === 0 ? undefined : parts.join(" ");
  };
  if (health === "unauthorized")
    return {
      title: MOBILE_COPY.connectionRefused(computer),
      detail: detail(MOBILE_COPY.connectionPairAgain),
      retry: false,
    };
  if (health === "incompatible")
    return {
      title: MOBILE_COPY.connectionMismatch(computer),
      detail: detail(MOBILE_COPY.connectionUpdate),
      retry: false,
    };
  if (input.phoneOffline)
    return {
      title: MOBILE_COPY.connectionPhoneOffline,
      detail: detail(MOBILE_COPY.connectionReadOnlyOffline),
      retry: false,
    };
  if (answers)
    return input.behind === undefined
      ? undefined
      : {
          title: MOBILE_COPY.connectionReconnecting,
          detail: input.behind === "reply" ? MOBILE_COPY.connectionReplyBehind : undefined,
          retry: false,
        };
  if (input.settling && input.saved === undefined) return undefined;
  return {
    title: MOBILE_COPY.connectionLost(computer),
    detail: detail(MOBILE_COPY.connectionReadOnly),
    retry: input.mayRetry,
  };
}

/** A first connection usually lands at once, so opening the app does not flash a notice. */
export function useFirstConnection(input: {
  readonly health: MobileHostHealthKind;
  readonly attempts: number;
}): boolean {
  const first = (input.health === "idle" || input.health === "connecting") && input.attempts === 0;
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    if (!first) return;
    const timer = setTimeout(() => setWaited(true), FIRST_CONNECTION_MS);
    return () => {
      clearTimeout(timer);
      setWaited(false);
    };
  }, [first]);
  return first && !waited;
}
