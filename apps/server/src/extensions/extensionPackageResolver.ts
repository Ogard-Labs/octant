import type { ExtensionCommand } from "@octant/contracts/extension-rpc";
import { normalizeAgentPluginPackage } from "./agentPluginIngestion";
import { DebugAdapterPackageRefusedError, readDebugAdapterPackage } from "./debugAdapterPackage";
import type { ExtensionPackageResolverPort } from "./extensionApiService";
import {
  LanguageServerPackageRefusedError,
  readLanguageServerPackage,
} from "./languageServerPackage";
import type { LocalPluginFolderRegistry } from "./localPluginFolderRegistry";
import type { ResolvedExtensionPackage } from "./packageInspector";

interface ExtensionPackageResolverOptions {
  readonly localFolderRegistry?: Pick<LocalPluginFolderRegistry, "get">;
  readonly userAddedRegistry?: Pick<LocalPluginFolderRegistry, "get">;
}

/** Resolve only folders registered on this host, with the source kind they were granted. */
export class ExtensionPackageResolver implements ExtensionPackageResolverPort {
  readonly #options: ExtensionPackageResolverOptions;

  constructor(options: ExtensionPackageResolverOptions) {
    this.#options = options;
  }

  async resolve(
    command: Extract<ExtensionCommand, { readonly kind: "inspect-package" }>,
  ): Promise<ResolvedExtensionPackage> {
    const { source, expectedDigest } = command;
    if (source.kind !== "local-folder" && source.kind !== "user-added") {
      throw new Error("Package source is unsupported.");
    }
    const registry =
      source.kind === "user-added"
        ? this.#options.userAddedRegistry
        : this.#options.localFolderRegistry;
    const input = registry?.get(source.sourceRef)?.packageInput;
    if (
      input === undefined ||
      input.source.kind !== source.kind ||
      input.source.sourceRef !== source.sourceRef
    ) {
      throw new Error("Package folder is unavailable.");
    }
    const checked = { ...input, expectedDigest: expectedDigest ?? input.expectedDigest };
    if (source.kind === "user-added" && !("layout" in checked)) {
      return normalizeAgentPluginPackage(checked);
    }
    if (source.kind !== "local-folder" || !("layout" in checked)) {
      throw new Error("Package layout is unsupported.");
    }
    if (checked.layout === "debug-adapter-package") {
      const reading = readDebugAdapterPackage(checked);
      if (reading.status === "refused") throw new DebugAdapterPackageRefusedError(reading.reason);
      return reading.resolved;
    }
    const reading = readLanguageServerPackage(checked);
    if (reading.status === "refused") throw new LanguageServerPackageRefusedError(reading.reason);
    return reading.resolved;
  }
}
