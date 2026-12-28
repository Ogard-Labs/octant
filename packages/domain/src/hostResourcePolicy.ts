import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  DEFAULT_KEEP_AWAKE_POLICY,
  type DesktopAgentWorkSnapshot,
  type HostResourcePolicy,
  type KeepAwakePolicy,
} from "@octant/contracts";

/** The keep-awake policy in force: the stored choice, or `always` when absent. */
export function effectiveKeepAwakePolicy(
  policy?: Pick<HostResourcePolicy, "keepAwake">,
): KeepAwakePolicy {
  return policy?.keepAwake ?? DEFAULT_KEEP_AWAKE_POLICY;
}

/**
 * How long a hold outlives the last work. A minute bridges the gap between one
 * turn ending and the next starting, so a queued follow-up does not find the
 * computer asleep. Shared by the desktop's hold and the host's own.
 */
export const KEEP_AWAKE_RELEASE_DELAY_MS = 60_000;
/** A routine due within this lead counts as work, so it does not miss its time. */
export const KEEP_AWAKE_ROUTINE_LEAD_MS = 5 * 60_000;
/** The first wait before a failed hold is tried again while work continues. */
export const KEEP_AWAKE_RETRY_FIRST_MS = 5_000;
/** The longest wait between tries; the wait doubles up to this. */
export const KEEP_AWAKE_RETRY_MAX_MS = 10 * 60_000;

/** The wait before the next try of a failed hold, given the previous wait. */
export function nextKeepAwakeRetryDelayMs(previousMs: number | undefined): number {
  if (previousMs === undefined) return KEEP_AWAKE_RETRY_FIRST_MS;
  return Math.min(previousMs * 2, KEEP_AWAKE_RETRY_MAX_MS);
}

export interface KeepAwakeWorkSummaryCounts {
  readonly totalTurns: number;
  readonly childRuns: number;
  readonly coordinatorWorkers: number;
  readonly routineDueSoon: boolean;
}

export interface KeepAwakeDemand extends KeepAwakeWorkSummaryCounts {
  readonly hasWork: boolean;
}

/** What running work asks of the keep-awake hold: counts only, never titles or paths. */
export function keepAwakeDemand(
  snapshot: DesktopAgentWorkSnapshot | undefined,
  nowMs: number,
  routineLeadMs: number = KEEP_AWAKE_ROUTINE_LEAD_MS,
): KeepAwakeDemand {
  const totalTurns =
    snapshot === undefined
      ? 0
      : snapshot.turns[THREAD_ROUTE.text] +
        snapshot.turns[THREAD_ROUTE.folder] +
        snapshot.turns[THREAD_ROUTE.checkout];
  const childRuns = snapshot?.childRuns ?? 0;
  const coordinatorWorkers = snapshot?.coordinatorWorkers ?? 0;
  const dueMs =
    snapshot?.nextRoutineDueAt === null || snapshot === undefined
      ? Number.NaN
      : Date.parse(snapshot.nextRoutineDueAt);
  const routineDueSoon = Number.isFinite(dueMs) && dueMs <= nowMs + routineLeadMs;
  return {
    totalTurns,
    childRuns,
    coordinatorWorkers,
    routineDueSoon,
    hasWork: totalTurns > 0 || childRuns > 0 || coordinatorWorkers > 0 || routineDueSoon,
  };
}

/**
 * Formats the live status line strictly from running-work counts and routine
 * proximity — never thread titles or paths.
 */
export function formatKeepAwakeSummary(counts: KeepAwakeWorkSummaryCounts): string {
  const parts: string[] = [];
  if (counts.totalTurns > 0) {
    parts.push(`${counts.totalTurns} ${counts.totalTurns === 1 ? "turn" : "turns"}`);
  }
  if (counts.childRuns > 0) {
    parts.push(`${counts.childRuns} ${counts.childRuns === 1 ? "child run" : "child runs"}`);
  }
  if (counts.coordinatorWorkers > 0) {
    parts.push(
      `${counts.coordinatorWorkers} ${counts.coordinatorWorkers === 1 ? "worker" : "workers"}`,
    );
  }
  if (counts.routineDueSoon) {
    parts.push("routine due soon");
  }
  if (parts.length === 0) {
    return "Kept awake: recent work";
  }
  if (parts.length === 1 && counts.totalTurns > 0) {
    return `Kept awake: ${parts[0]} running`;
  }
  return `Kept awake: ${parts.join(", ")}`;
}

export interface HostResourceReading {
  readonly cores: number;
  readonly totalMemoryBytes: number;
  readonly availableMemoryBytes: number | undefined;
  readonly memoryPressure?: "normal" | "warning" | "critical" | "unknown";
  readonly cpuPercent: number;
  readonly load: number;
}
export interface HostResourceLimits {
  readonly commands: number;
  readonly workers: number;
  readonly agents: number;
  readonly reason:
    | "ready"
    | "cpu-pressure"
    | "memory-pressure"
    | "paused"
    | "unavailable"
    | "recovering";
}

/** Admission estimates, not OS CPU or memory quotas. A unit reserves 1 GiB and one core. */
export function decideHostResourceLimits(
  policy: HostResourcePolicy,
  reading: HostResourceReading,
): HostResourceLimits {
  const held = (reason: HostResourceLimits["reason"]): HostResourceLimits => ({
    commands: 0,
    workers: 1,
    agents: 0,
    reason,
  });
  if (policy.mode === "paused") return held("paused");
  if (policy.mode === "manual")
    return {
      commands: policy.maxCommands,
      workers: policy.maxWorkers,
      agents: policy.maxAgents,
      reason: "ready",
    };
  if (reading.memoryPressure === "warning" || reading.memoryPressure === "critical")
    return held("memory-pressure");
  if (
    (Number.isFinite(reading.cpuPercent) && reading.cpuPercent >= policy.cpuTargetPercent) ||
    (Number.isFinite(reading.load) &&
      reading.cores >= 1 &&
      Number.isFinite(reading.cores) &&
      reading.load >= (reading.cores * policy.cpuTargetPercent) / 100)
  )
    return held("cpu-pressure");
  if (
    [reading.cores, reading.totalMemoryBytes, reading.cpuPercent, reading.load].some(
      (value) => !Number.isFinite(value) || value < 0,
    ) ||
    (reading.availableMemoryBytes === undefined
      ? reading.memoryPressure !== "normal"
      : !Number.isFinite(reading.availableMemoryBytes) || reading.availableMemoryBytes < 0) ||
    reading.cores < 1 ||
    reading.totalMemoryBytes <= 0
  ) {
    return { commands: 1, workers: 1, agents: 1, reason: "unavailable" };
  }
  const reserve = Math.max(2 ** 30, (reading.totalMemoryBytes * policy.memoryReservePercent) / 100);
  // macOS supplies pressure, not an honest available-byte count. With normal
  // pressure, bound by hardware; warning/critical holds admission above.
  const memoryUnits = Math.floor(
    ((reading.availableMemoryBytes ?? reading.totalMemoryBytes) - reserve) / 2 ** 30,
  );
  if (memoryUnits < 1) return held("memory-pressure");
  // Both instantaneous CPU and the one-minute runnable load include other local work.
  const freeCores = (reading.cores * (policy.cpuTargetPercent - reading.cpuPercent)) / 100;
  const units = Math.max(
    1,
    Math.min(
      memoryUnits,
      Math.floor(freeCores),
      Math.floor((reading.cores * policy.cpuTargetPercent) / 100 - reading.load),
    ),
  );
  return {
    commands: Math.min(policy.maxCommands, units),
    workers: Math.min(policy.maxWorkers, units),
    agents: Math.min(policy.maxAgents, units),
    reason: "ready",
  };
}
