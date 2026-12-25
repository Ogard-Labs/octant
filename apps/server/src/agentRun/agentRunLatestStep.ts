import type { AgentRunConversationEntry, AgentRunConversationTool } from "@octant/contracts";

/** A run's current step as its parent's summary carries it: the tool, and its one bounded line. */
export type AgentRunLatestStep = Pick<AgentRunConversationTool, "toolName" | "summary">;

/**
 * What a run is doing, from the steps its conversation already keeps: the
 * newest step still under way, else the one it took last. Only the latest
 * step's generation counts, since a step an earlier attempt never finished is
 * not running now. A finished step keeps the line its start gave (the command,
 * the file) unless it failed, as the run's own tab shows it.
 */
export function latestAgentRunStep(
  entries: ReadonlyArray<AgentRunConversationEntry>,
): AgentRunLatestStep | undefined {
  const last = entries.findLast((entry) => entry.tool !== undefined);
  if (last?.tool === undefined) return undefined;
  const finished = new Set<string>();
  const starts = new Map<string, AgentRunConversationTool>();
  let running: AgentRunConversationTool | undefined;
  for (const { tool, generation } of entries.toReversed()) {
    if (tool === undefined || generation !== last.generation) continue;
    if (tool.state !== "started") finished.add(tool.toolCallId);
    else {
      if (!finished.has(tool.toolCallId)) running ??= tool;
      starts.set(tool.toolCallId, tool);
    }
  }
  const step = running ?? last.tool;
  const summary =
    step.state === "completed"
      ? (starts.get(step.toolCallId)?.summary ?? step.summary)
      : step.summary;
  return { toolName: step.toolName, ...(summary === undefined ? {} : { summary }) };
}
