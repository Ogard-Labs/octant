import { DEBUG_ADAPTER_PACKAGE_DOCUMENT_PATH } from "@octant/plugin-api/debug-adapter-package";
import { LANGUAGE_SERVER_PACKAGE_DOCUMENT_PATH } from "@octant/plugin-api/language-server-package";
import {
  fail,
  looksLikeAgentPlugin,
  type AgentPluginsPackageEntry,
} from "@octant/plugin-host/agent-plugins";
import {
  readPluginDirectory,
  type LoadAgentPluginDirectoryOptions,
  type ReadPluginDirectory,
} from "./agentPluginFilesystem";

export type PluginDirectoryFormat =
  | "agent-plugins"
  | "language-server-package"
  | "debug-adapter-package";

/** Code tooling package documents; a folder holding one is read as that package alone. */
const PACKAGE_DOCUMENT_PATHS = [
  LANGUAGE_SERVER_PACKAGE_DOCUMENT_PATH,
  DEBUG_ADAPTER_PACKAGE_DOCUMENT_PATH,
] as const;

export interface LoadedPluginDirectory extends ReadPluginDirectory {
  readonly format: PluginDirectoryFormat;
  readonly notes: ReadonlyArray<string>;
}

/**
 * Detects whether a folder holds a host-generated MCP server package (`plugin.json`),
 * a language-server package (`octant-language-server.json`), or a debug-adapter
 * package (`octant-debug-adapter.json`).
 */
export function detectPluginDirectoryFormat(
  entries: ReadonlyArray<AgentPluginsPackageEntry>,
): PluginDirectoryFormat | undefined {
  if (holdsFile(entries, LANGUAGE_SERVER_PACKAGE_DOCUMENT_PATH)) return "language-server-package";
  if (holdsFile(entries, DEBUG_ADAPTER_PACKAGE_DOCUMENT_PATH)) return "debug-adapter-package";
  if (looksLikeAgentPlugin(entries)) return "agent-plugins";
  return undefined;
}

export async function loadPluginDirectory(
  directoryPath: string,
  options: LoadAgentPluginDirectoryOptions = {},
): Promise<LoadedPluginDirectory> {
  const read = await readPluginDirectory(directoryPath, options);
  const documents = PACKAGE_DOCUMENT_PATHS.filter((path) => holdsFile(read.entries, path));
  if (documents.length > 1) {
    fail(
      "manifest-schema",
      `Folder holds ${documents.join(" and ")}; a package folder holds one package document and is read as that package, not both.`,
    );
  }
  const format = detectPluginDirectoryFormat(read.entries);
  if (format === undefined) {
    fail(
      "manifest-schema",
      "Folder does not hold a supported package document (plugin.json, octant-language-server.json, or octant-debug-adapter.json).",
    );
  }
  return { ...read, format, notes: [] };
}

function holdsFile(entries: ReadonlyArray<AgentPluginsPackageEntry>, path: string): boolean {
  return entries.some((entry) => entry.path === path && entry.kind === "file");
}
