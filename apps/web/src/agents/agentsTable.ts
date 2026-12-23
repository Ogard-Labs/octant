import type { AgentRunCenterSummary, AgentRunLifecycleStatus } from "@octant/contracts";
import { isAgentRunActiveStatus } from "@octant/domain";
import { elapsedLabel, relativeTimeLabel } from "../lib/relativeTime";
import { formatAgentRunTokenCount } from "./agentRunGraphFacts";

/** "12m ago", "18h ago", "2d ago" or "just now": the app's own short age. */
export function startedCell(createdAt: string, now: string): string {
  return relativeTimeLabel(createdAt, Date.parse(now));
}

/**
 * How long a live run has worked so far. A run that has not begun (queued or
 * starting) has no run time yet, and a stopped one is blank too: the summary
 * carries no end time, and its last update moves when the result is
 * acknowledged or delivered, so "last update minus start" turned a 5-minute
 * run into 4 hours once acknowledged (review finding, 2026-11-17).
 */
export function runTimeCell(
  summary: {
    readonly lifecycleStatus: AgentRunLifecycleStatus;
    readonly createdAt: string;
  },
  now: string,
): string {
  if (summary.lifecycleStatus === "queued" || summary.lifecycleStatus === "starting") return "";
  if (!isAgentRunActiveStatus(summary.lifecycleStatus)) return "";
  const span = Date.parse(now) - Date.parse(summary.createdAt);
  return Number.isFinite(span) && span >= 0 ? elapsedLabel(summary.createdAt, Date.parse(now)) : "";
}

export interface UsageCell {
  /** The total tokens, or the word Estimated when only an estimate exists. */
  readonly primary: string;
  /** The split, "12k in · 3k out"; empty when there is no reported split. */
  readonly secondary: string;
}

/**
 * The Usage column. Only counts a provider reported appear as numbers; an
 * estimate says so in words, and anything else is blank, never zero.
 */
export function usageCell(
  summary: Pick<AgentRunCenterSummary, "usage" | "usageQuality">,
): UsageCell {
  if (summary.usageQuality === "provider-reported" && summary.usage !== undefined) {
    const { inputTokens, outputTokens } = summary.usage;
    return {
      primary: formatAgentRunTokenCount(inputTokens + outputTokens),
      secondary: `${formatAgentRunTokenCount(inputTokens)} in · ${formatAgentRunTokenCount(outputTokens)} out`,
    };
  }
  if (summary.usageQuality === "estimated") return { primary: "Estimated", secondary: "" };
  return { primary: "", secondary: "" };
}
