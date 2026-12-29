import type {
  DiscoveredAgentToolingOrigin,
  DiscoveredMcpServer,
} from "@octant/contracts/extension-rpc";

export const ORIGIN_LABEL: Record<DiscoveredAgentToolingOrigin, string> = {
  "project-mcp-json": "Project .mcp.json",
  "claude-code": "Claude Code",
  codex: "Codex",
  opencode: "OpenCode",
  grok: "Grok Build",
  gemini: "Gemini CLI",
  antigravity: "Google Antigravity",
  kiro: "Kiro CLI",
  "mistral-vibe": "Mistral Vibe",
  copilot: "GitHub Copilot",
  devin: "Devin",
  qwen: "Qwen Code",
  kilo: "Kilo",
  "kimi-code": "Kimi Code",
  cline: "Cline",
  pi: "Pi",
};

/** Why a found server cannot be copied as it is, or undefined when it can. */
export function blockedReason(server: DiscoveredMcpServer): string | undefined {
  if (server.unsupportedPlaceholders.length > 0) {
    return `Uses ${server.unsupportedPlaceholders.join(", ")} in its command or address, which Octant does not copy. Add it by hand.`;
  }
  if (server.needsValues.length > 0) {
    return `Needs a value for ${server.needsValues.join(", ")}. Add it by hand and enter it there.`;
  }
  return undefined;
}

/** Every tool that knows the server, the first source first. */
export function foundIn(server: DiscoveredMcpServer): string {
  const first =
    server.origin === "project-mcp-json"
      ? server.projectName !== undefined && server.projectName.length > 0
        ? `Project .mcp.json · ${server.projectName}`
        : "Project .mcp.json"
      : originDetail(server.origin, server.scope);
  return [
    first,
    ...server.alsoFound.map((source) => originDetail(source.origin, source.scope)),
  ].join(", ");
}

function originDetail(
  origin: DiscoveredMcpServer["origin"],
  scope: DiscoveredMcpServer["scope"],
): string {
  if (origin === "project-mcp-json") return ORIGIN_LABEL[origin];
  return `${ORIGIN_LABEL[origin]}${scope === "project" ? " · in a Project" : ""}`;
}
