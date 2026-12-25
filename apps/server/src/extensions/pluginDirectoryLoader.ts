import { DEBUG_ADAPTER_PACKAGE_DOCUMENT_PATH } from "@octant/plugin-api/debug-adapter-package";
import { LANGUAGE_SERVER_PACKAGE_DOCUMENT_PATH } from "@octant/plugin-api/language-server-package";
import { fail } from "@octant/plugin-host/agent-plugins";
import {
  readPluginDirectory,
  type LoadAgentPluginDirectoryOptions,
  type ReadPluginDirectory,
} from "./agentPluginFilesystem";

export interface LoadedPluginDirectory extends ReadPluginDirectory {
  readonly format: "language-server-package" | "debug-adapter-package";
}

// These filenames still make a Code package ambiguous. Never parse their contents.
const retiredPackageDocuments = [
  "octant-provider-driver.json",
  "octant-media-tool.json",
  "octant-cloud-machine.json",
  "octant-canvas-export.json",
];

/** Only Code packages may be imported from a folder chosen by the person. */
export async function loadPluginDirectory(
  directoryPath: string,
  options: LoadAgentPluginDirectoryOptions = {},
): Promise<LoadedPluginDirectory> {
  const read = await readPluginDirectory(directoryPath, options);
  const files = new Set(
    read.entries.filter((entry) => entry.kind === "file").map((entry) => entry.path),
  );
  const languageServer = files.has(LANGUAGE_SERVER_PACKAGE_DOCUMENT_PATH);
  const debugAdapter = files.has(DEBUG_ADAPTER_PACKAGE_DOCUMENT_PATH);
  if (!languageServer && !debugAdapter) {
    fail("manifest-schema", "Choose a language server or debug adapter package folder.");
  }
  if ((languageServer && debugAdapter) || retiredPackageDocuments.some((path) => files.has(path))) {
    fail("manifest-schema", "A folder must contain only one package document.");
  }
  return { ...read, format: languageServer ? "language-server-package" : "debug-adapter-package" };
}
