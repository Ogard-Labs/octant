import { fail, type AgentPluginsPackageEntry } from "@octant/plugin-host/agent-plugins";
import {
  readPluginDirectory,
  type LoadAgentPluginDirectoryOptions,
  type ReadPluginDirectory,
} from "./agentPluginFilesystem";

export type PluginDirectoryFormat = "agent-plugins";

export interface LoadedPluginDirectory extends ReadPluginDirectory {
  readonly format: PluginDirectoryFormat;
  readonly notes: ReadonlyArray<string>;
}

/**
 * Detects whether a folder holds a host-generated MCP server package (`plugin.json`).
 */
export function detectPluginDirectoryFormat(
  entries: ReadonlyArray<AgentPluginsPackageEntry>,
): PluginDirectoryFormat | undefined {
  if (entries.some((entry) => entry.kind === "file" && entry.path === "plugin.json")) {
    return "agent-plugins";
  }
  return undefined;
}

export async function loadPluginDirectory(
  directoryPath: string,
  options: LoadAgentPluginDirectoryOptions = {},
): Promise<LoadedPluginDirectory> {
  const read = await readPluginDirectory(directoryPath, options);
  const format = detectPluginDirectoryFormat(read.entries);
  if (format === undefined) {
    fail("manifest-schema", "Folder does not hold a supported package document (plugin.json).");
  }
  return { ...read, format, notes: [] };
}
