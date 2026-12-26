import type { AgentPluginsDiagnostic } from "./constants";
import { fail } from "./errors";
import { type AgentPluginsManifest, validateAgentPluginsManifest } from "./manifest";
import { type AgentPluginsMcpServer, validateAgentPluginsMcpDocument } from "./mcp";
import { normalizePackageRelativePath } from "./paths";

export interface AgentPluginsPackageEntry {
  readonly path: string;
  readonly kind: "file" | "directory" | "symlink" | "hardlink" | "other";
  readonly content?: Uint8Array;
  readonly linkTarget?: string;
}

export interface LoadedUserAddedMcpPackage {
  readonly manifest: AgentPluginsManifest;
  readonly servers: ReadonlyArray<AgentPluginsMcpServer>;
  readonly diagnostics: ReadonlyArray<AgentPluginsDiagnostic>;
}

/** Read the pair of documents written by the host when a person adds an MCP server. */
export function loadUserAddedMcpPackage(
  entries: ReadonlyArray<AgentPluginsPackageEntry>,
): LoadedUserAddedMcpPackage {
  for (const entry of entries) normalizePackageRelativePath(entry.path);
  const { manifest, diagnostics } = validateAgentPluginsManifest(
    readDocument(entries, "plugin.json"),
  );
  const mcp = validateAgentPluginsMcpDocument(readDocument(entries, "mcp.json"), {
    pluginSchema: manifest.$schema,
    allowAbsoluteStdioCommand: true,
  });
  if (mcp.topLevelInvalid) fail("mcp-top-level-invalid", "mcp.json is invalid.", mcp.diagnostics);
  return { manifest, servers: mcp.servers, diagnostics: [...diagnostics, ...mcp.diagnostics] };
}

function readDocument(
  entries: ReadonlyArray<AgentPluginsPackageEntry>,
  path: "plugin.json" | "mcp.json",
): unknown {
  const entry = entries.find((candidate) => candidate.path === path);
  if (entry?.kind !== "file" || entry.content === undefined) {
    fail("manifest-missing", `${path} is required at the package root.`);
  }
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(entry.content));
  } catch {
    fail("manifest-invalid", `${path} is not valid JSON.`);
  }
}
