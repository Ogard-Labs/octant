import {
  mobileSubagentIsActive,
  type MobileInboxRow,
  type MobileProviderDirectoryEntry,
  type MobileSubagent,
} from "@octant/client-runtime";
import { RUN_STATUS_PRESENTATION } from "@octant/theme/work-presentation";
import { t, tShared, tSpan } from "../language/translate";

export type SubagentTone = "working" | "done" | "failed" | "stopped";

/** The shared table's word for the host's lifecycle status, and its colour role here. */
export function subagentStatus(status: string): {
  readonly label: string;
  readonly tone: SubagentTone;
} {
  switch (status) {
    case "queued":
      return { label: tShared(RUN_STATUS_PRESENTATION.queued.label), tone: "working" };
    case "starting":
      return { label: tShared(RUN_STATUS_PRESENTATION.starting.label), tone: "working" };
    case "running":
      return { label: tShared(RUN_STATUS_PRESENTATION.running.label), tone: "working" };
    case "waiting":
      return { label: tShared(RUN_STATUS_PRESENTATION.waiting.label), tone: "working" };
    case "completed":
      return { label: tShared(RUN_STATUS_PRESENTATION.completed.label), tone: "done" };
    case "failed":
      return { label: tShared(RUN_STATUS_PRESENTATION.failed.label), tone: "failed" };
    case "cancelled":
      return { label: tShared(RUN_STATUS_PRESENTATION.cancelled.label), tone: "stopped" };
    case "interrupted":
      return { label: tShared(RUN_STATUS_PRESENTATION.interrupted.label), tone: "failed" };
    default:
      return { label: t("Unknown"), tone: "stopped" };
  }
}

/**
 * "5m 21s", "17s", "1h 4m": how long a subagent ran, or has run so far. A
 * finished one's time stops at its last update. Empty when the start is unknown.
 */
export function subagentRunTime(subagent: MobileSubagent, now: number): string {
  if (subagent.startedAt === undefined) return "";
  const started = Date.parse(subagent.startedAt);
  const ended = mobileSubagentIsActive(subagent.status) ? now : Date.parse(subagent.updatedAt);
  const seconds = Math.max(0, Math.floor((ended - started) / 1_000));
  if (!Number.isFinite(seconds)) return "";
  if (seconds < 60) return tSpan(`${seconds}s`);
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return tSpan(`${minutes}m ${seconds % 60}s`);
  return tSpan(`${Math.floor(minutes / 60)}h ${minutes % 60}m`);
}

function capitalized(value: string): string {
  return value.length === 0 ? value : `${value[0]?.toUpperCase() ?? ""}${value.slice(1)}`;
}

/**
 * "Claude · Opus 5.5 · Medium": where the subagent runs, by the names the
 * computer's provider list gives, falling back to the ids it reported.
 */
export function subagentRouteLabel(
  subagent: MobileSubagent,
  directory: ReadonlyArray<MobileProviderDirectoryEntry>,
): string {
  const provider = directory.find(
    (entry) => entry.providerInstanceId === subagent.providerInstanceId,
  );
  const model =
    subagent.modelId === undefined
      ? undefined
      : (provider?.models.find((entry) => entry.modelId === subagent.modelId)?.displayName ??
        subagent.modelId);
  return [
    provider?.displayName,
    model,
    subagent.effort === undefined ? undefined : capitalized(subagent.effort),
  ]
    .filter((part): part is string => part !== undefined && part.length > 0)
    .join(" · ");
}

/** A subagent's title: its task's first line, or a stand-in when none was given. */
export function subagentTitle(subagent: MobileSubagent): string {
  const line = subagent.task
    .split("\n")
    .find((part) => part.trim().length > 0)
    ?.trim();
  return line ?? t("Agent");
}

/** Keep the host's order within each group. Never fold an unknown state or a failure. */
export function groupSubagents(subagents: ReadonlyArray<MobileSubagent>) {
  const waiting: MobileSubagent[] = [];
  const failed: MobileSubagent[] = [];
  const working: MobileSubagent[] = [];
  const finished: MobileSubagent[] = [];
  for (const agent of subagents) {
    if (agent.status === "waiting") waiting.push(agent);
    else if (agent.status === "failed" || agent.status === "interrupted") failed.push(agent);
    else if (agent.status === "completed" || agent.status === "cancelled") finished.push(agent);
    else working.push(agent);
  }
  return { waiting, failed, working, finished };
}

/** A worker's ask belongs to its own thread, never to a similarly named subagent. */
export function workerRequests(
  selected: MobileInboxRow | undefined,
  rows: ReadonlyArray<MobileInboxRow> | undefined,
) {
  if (!selected || !rows) return [];
  return rows.filter(
    (row) =>
      row.hostId === selected.hostId &&
      row.mode === selected.mode &&
      (row.coordinatorThreadId ?? row.directorThreadId) === selected.threadId &&
      row.restored !== true &&
      (row.waitingAsk !== undefined || row.live === "needs-input"),
  );
}

/**
 * The pill over the composer: "2 working · 1 failed · 11 finished", naming only
 * the counts that are not zero. Undefined when the thread has no subagents.
 */
export function subagentsPillLabel(subagents: ReadonlyArray<MobileSubagent>): string | undefined {
  if (subagents.length === 0) return undefined;
  let working = 0;
  let failed = 0;
  let finished = 0;
  for (const subagent of subagents) {
    const { tone } = subagentStatus(subagent.status);
    if (tone === "working") working += 1;
    else if (tone === "failed") failed += 1;
    else finished += 1;
  }
  return [
    working > 0 ? t`${working} working` : undefined,
    failed > 0 ? t`${failed} failed` : undefined,
    finished > 0 ? t`${finished} finished` : undefined,
  ]
    .filter((part): part is string => part !== undefined)
    .join(" · ");
}
