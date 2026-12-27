import type {
  MobileAutomationList,
  MobileAutomationRead,
} from "@octant/client-runtime/mobile-automations-client";
import type { AutomationRun } from "@octant/contracts";
import type { AUTOMATIONS_COPY } from "./automationsCopy";

/** Why a computer's automations are not what it says now. */
export type AutomationReadProblem = keyof typeof AUTOMATIONS_COPY.notRead;

export interface HostAutomations {
  readonly hostId: string;
  readonly items: MobileAutomationList["items"];
  readonly truncated: boolean;
  /** Set while the latest read did not land; the items are what it last said. */
  readonly problem: AutomationReadProblem | undefined;
}

export function automationReadProblem(
  read: Exclude<MobileAutomationRead<unknown>, { readonly status: "loaded" }>,
): AutomationReadProblem {
  return read.status === "failed" ? read.reason : read.status;
}

/** A computer's newest answer over its last one, which stays while a read only failed. */
export function hostAutomationsAfter(
  hostId: string,
  previous: HostAutomations | undefined,
  read: MobileAutomationRead<MobileAutomationList>,
): HostAutomations {
  if (read.status === "loaded") return { hostId, ...read.value, problem: undefined };
  const problem = automationReadProblem(read);
  // Away for a moment keeps the list. A refusal, or a record the computer
  // could not rebuild, says the old one no longer stands.
  const keeps = problem === "unreachable" || problem === "unavailable";
  return {
    hostId,
    items: keeps ? (previous?.items ?? []) : [],
    truncated: keeps && previous?.truncated === true,
    problem,
  };
}

/** Newest first, each run once: the newest reading of a run stands for it. */
export function mergeAutomationRuns(
  older: ReadonlyArray<AutomationRun>,
  newest: ReadonlyArray<AutomationRun>,
): ReadonlyArray<AutomationRun> {
  const runs = new Map(older.map((run) => [String(run.id), run]));
  for (const run of newest) runs.set(String(run.id), run);
  return [...runs.values()].sort(
    (left, right) => Date.parse(right.claimedAt) - Date.parse(left.claimedAt),
  );
}
