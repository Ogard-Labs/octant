import {
  AGENT_GRANT_OPT_IN_TOOLS,
  AGENT_GRANT_TOOLS,
  type AgentGrantTool,
} from "@octant/contracts/agent-access";

/** Read only is a tool allowlist, independent of the threads a grant can see. */
export const READ_ONLY_AGENT_TOOLS: readonly AgentGrantTool[] = [
  "read_thread",
  "list_projects",
  "list_threads",
  "list_waiting",
];

export const DEFAULT_AGENT_TOOLS: readonly AgentGrantTool[] = AGENT_GRANT_TOOLS.filter(
  (tool) => !AGENT_GRANT_OPT_IN_TOOLS.some((optIn) => optIn === tool),
);

export function isReadOnlyAgentGrant(tools: readonly AgentGrantTool[]): boolean {
  return tools.every((tool) => READ_ONLY_AGENT_TOOLS.includes(tool));
}
