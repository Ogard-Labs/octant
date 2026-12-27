import {
  changeMobileAutomation,
  type MobileAutomationChange,
} from "@octant/client-runtime/mobile-automations-client";
import type { AutomationClientCommand } from "@octant/client-runtime";
import { useCallback, useEffect, useRef, useState } from "react";
import { AccessibilityInfo } from "react-native";
import { useMobileSession } from "../session/MobileSessionContext";
import { hapticFailure, hapticSuccess } from "../ui/haptics";
import { AUTOMATIONS_COPY } from "./automationsCopy";

/** Why a change did not happen, or may not have, in words for the person. */
export function automationChangeProblem(
  change: Exclude<MobileAutomationChange, { readonly status: "done" }>,
): string {
  switch (change.status) {
    case "refused":
      return change.stale ? AUTOMATIONS_COPY.changedElsewhere : change.message;
    case "active-run":
      return AUTOMATIONS_COPY.activeRun;
    case "not-allowed":
      return AUTOMATIONS_COPY.notAllowed;
    case "unconfirmed":
      return AUTOMATIONS_COPY.unconfirmed;
  }
}

export interface AutomationOutcome {
  readonly tone: "done" | "problem";
  readonly text: string;
}

/**
 * Asks one computer for a change, one at a time, and says what came of it: on
 * screen, to a screen reader and in the hand.
 */
export function useAutomationChange(hostId: string | undefined) {
  const { transportForHost } = useMobileSession();
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<AutomationOutcome>();
  // A ref, not the busy state: two taps in one tick both see busy as false.
  const sending = useRef(false);
  const gone = useRef(false);
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
    };
  }, []);

  const say = useCallback((next: AutomationOutcome) => {
    if (next.tone === "done") hapticSuccess();
    else hapticFailure();
    AccessibilityInfo.announceForAccessibility(next.text);
    if (!gone.current) setOutcome(next);
  }, []);

  const change = useCallback(
    async (
      command: AutomationClientCommand,
      done: string,
    ): Promise<MobileAutomationChange | undefined> => {
      if (sending.current) return undefined;
      const transport = hostId === undefined ? undefined : transportForHost(hostId);
      if (transport === undefined) {
        say({ tone: "problem", text: AUTOMATIONS_COPY.noConnection });
        return undefined;
      }
      sending.current = true;
      setBusy(true);
      setOutcome(undefined);
      const answer = await changeMobileAutomation(transport, command);
      sending.current = false;
      if (!gone.current) setBusy(false);
      say(
        answer.status === "done"
          ? { tone: "done", text: done }
          : { tone: "problem", text: automationChangeProblem(answer) },
      );
      return answer;
    },
    [hostId, say, transportForHost],
  );
  const clear = useCallback(() => setOutcome(undefined), []);
  return { busy, change, clear, outcome };
}

export type AutomationChanges = ReturnType<typeof useAutomationChange>;
