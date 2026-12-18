import type { ThreadWakeupSchedule } from "@octant/contracts";
import type { ThreadWakeupHolder, ThreadWakeupService } from "./threadWakeupService";

export type SchedulePullRequestMerge = (
  input: Parameters<ThreadWakeupService["schedulePullRequestMerge"]>[0],
) => Promise<
  | {
      readonly status: "scheduled";
      readonly wakeup: { readonly id: string; readonly schedule?: ThreadWakeupSchedule };
    }
  | { readonly status: "refused"; readonly reason: string }
>;

export const scheduleMergeOnHost =
  (wakeups: ThreadWakeupHolder): SchedulePullRequestMerge =>
  async (input) =>
    wakeups.service?.schedulePullRequestMerge(input) ?? {
      status: "refused",
      reason: "The host's wake-up service is unavailable.",
    };
