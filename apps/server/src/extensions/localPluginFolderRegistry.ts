import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { ExtensionSource, ExtensionSourceReference } from "@octant/contracts/extensions";
import { localPluginSourceRefForPath, readPluginDirectory } from "./agentPluginFilesystem";
import type { AgentPluginPackageInput } from "./agentPluginIngestion";
import type { LanguageServerPackageInput } from "./languageServerPackage";
import type { DebugAdapterPackageInput } from "./debugAdapterPackage";
import type { ExtensionArchiveEntry } from "./packageInspector";
import { loadPluginDirectory } from "./pluginDirectoryLoader";

/** The source kinds a folder registry may hand out: a folder the person picked, or one the host wrote for a server they added. */
export type LocalPluginFolderSourceKind = "local-folder" | "user-added";

export interface RegisteredLocalPluginFolder {
  readonly source: Extract<ExtensionSource, { readonly kind: LocalPluginFolderSourceKind }>;
  readonly absolutePath: string;
  readonly packageInput:
    | AgentPluginPackageInput
    | LanguageServerPackageInput
    | DebugAdapterPackageInput;
}

interface PersistedLocalPluginFolders {
  readonly schemaVersion: 1;
  readonly paths: ReadonlyArray<string>;
}

/**
 * Registers local Code packages or host-generated MCP folders, in separate registries.
 * When `statePath` is provided, absolute paths are persisted so inspect remains
 * available after process restart without re-importing.
 */
export class LocalPluginFolderRegistry {
  readonly #folders = new Map<string, RegisteredLocalPluginFolder>();
  readonly #appVersion: string;
  readonly #platform: NodeJS.Platform;
  readonly #statePath: string | undefined;
  readonly #sourceKind: LocalPluginFolderSourceKind;

  constructor(
    options: {
      readonly appVersion?: string;
      readonly platform?: NodeJS.Platform;
      readonly statePath?: string;
      /** The source kind every folder here is registered under; local-folder unless told otherwise. */
      readonly sourceKind?: LocalPluginFolderSourceKind;
    } = {},
  ) {
    this.#appVersion = options.appVersion ?? "1.0.0";
    this.#platform = options.platform ?? process.platform;
    this.#statePath = options.statePath;
    this.#sourceKind = options.sourceKind ?? "local-folder";
  }

  get(sourceRef: string): RegisteredLocalPluginFolder | undefined {
    return this.#folders.get(sourceRef);
  }

  async initialize(): Promise<void> {
    if (this.#statePath === undefined) return;
    let raw: string;
    try {
      raw = await readFile(this.#statePath, "utf8");
    } catch {
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return;
    }
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      (parsed as PersistedLocalPluginFolders).schemaVersion !== 1 ||
      !Array.isArray((parsed as PersistedLocalPluginFolders).paths)
    ) {
      return;
    }
    for (const path of (parsed as PersistedLocalPluginFolders).paths) {
      if (typeof path !== "string" || path.trim() === "") continue;
      try {
        await this.register(path, { persist: false });
      } catch {
        // Stale paths after restart must not block startup.
      }
    }
  }

  async register(
    absolutePath: string,
    options: { readonly persist?: boolean } = {},
  ): Promise<RegisteredLocalPluginFolder> {
    // The generated MCP layout is private to the registry used by UserAddedMcpServerStore.
    const loaded =
      this.#sourceKind === "user-added"
        ? { ...(await readPluginDirectory(absolutePath)), format: "user-added" as const }
        : await loadPluginDirectory(absolutePath);
    const sourceRef = localPluginSourceRefForPath(loaded.pluginRoot) as ExtensionSourceReference;
    const source = { kind: this.#sourceKind, sourceRef };
    const entries: ExtensionArchiveEntry[] = loaded.entries.map((entry) => ({
      path: entry.path,
      kind: entry.kind === "directory" ? "directory" : "file",
      ...(entry.content === undefined ? {} : { content: entry.content }),
      // Code packages must declare the only executable they contain.
      ...(this.#sourceKind === "local-folder" && entry.executable === true
        ? { executable: true }
        : {}),
    }));
    const base = {
      source,
      format: "directory" as const,
      archiveBytes: loaded.archiveBytes,
      entries,
      appVersion: this.#appVersion,
      platform: this.#platform,
    };
    const registered: RegisteredLocalPluginFolder = {
      source,
      absolutePath: loaded.pluginRoot,
      packageInput: loaded.format === "user-added" ? base : { ...base, layout: loaded.format },
    };
    this.#folders.set(sourceRef, registered);
    if (options.persist !== false) {
      await this.#persist();
    }
    return registered;
  }

  /** Forgets a folder; the caller removes what is on disk. */
  async unregister(sourceRef: string): Promise<void> {
    if (!this.#folders.delete(sourceRef)) return;
    await this.#persist();
  }

  async #persist(): Promise<void> {
    if (this.#statePath === undefined) return;
    const payload: PersistedLocalPluginFolders = {
      schemaVersion: 1,
      paths: [...this.#folders.values()].map((folder) => folder.absolutePath),
    };
    await mkdir(dirname(this.#statePath), { recursive: true, mode: 0o700 });
    await writeFile(this.#statePath, JSON.stringify(payload), { mode: 0o600 });
  }
}
