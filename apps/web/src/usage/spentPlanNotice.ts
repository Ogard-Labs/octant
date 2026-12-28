import { useMemo } from "react";
import type { ComposerNoticeItem } from "../composer/ComposerNotice";
import { usePlanUsageInstances, usePlanUsageReading } from "./PlanUsageContext";
import { providerRoomByInstance, roomOf } from "./providerRoom";
import { resetCountdown } from "./railUsageReading";

/**
 * What a start screen says while the account it will send to is at its plan's
 * limit, by the rule that names that account "Usage limit reached" in the
 * model menu. It holds nothing back, because the provider's own limit decides
 * whether a turn runs. An account with room, or only close to its limit, says
 * nothing here.
 */
export function useSpentPlanNotice(
  providerInstanceId: string | undefined,
): ComposerNoticeItem | undefined {
  const { snapshot, now } = usePlanUsageReading();
  const instances = usePlanUsageInstances();
  return useMemo(() => {
    if (snapshot === undefined || providerInstanceId === undefined) return undefined;
    const room = roomOf(providerRoomByInstance(snapshot.entries, now), providerInstanceId);
    if (room.standing !== "limited") return undefined;
    const account = instances.find((instance) => String(instance.id) === providerInstanceId);
    const name = account?.displayName ?? "This account";
    const countdown = resetCountdown(room.resetsAt, now);
    return {
      key: "plan-limit",
      tone: "warning",
      // It stands on the page from the start and refuses nothing.
      role: "status",
      title: "Usage limit reached",
      text:
        countdown === undefined
          ? `${name} has no plan usage left.`
          : `${name} resets in ${countdown}.`,
    };
  }, [instances, now, providerInstanceId, snapshot]);
}
